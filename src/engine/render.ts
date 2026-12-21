import { COLORS, StageId, TIMELINE } from './config';
import { BouquetScene, LilyModel, StaticCloud } from './geometry';
import {
  Mat3,
  Vec3,
  clamp,
  lerp,
  mat3Mul,
  mat3RotX,
  mat3RotY,
  smootherstep,
  smoothstep,
} from './math';

export interface InteractiveBurst {
  origin: Vec3;
  vel: Vec3;
  bornAt: number;
  life: number;
  color: [number, number, number];
  size: number;
  phase: number;
}

export interface RenderOptions {
  enableBloom: boolean;
  enableDotTexture: boolean;
  orbitYaw: number;
  orbitPitch: number;
  stage: StageId;
  time: number;
  continuousTime: number;
  pointerX: number;
  pointerY: number;
  zoom: number;
  swayImpulse: number;
  bursts: InteractiveBurst[];
  bloomStrength?: number;
}

/**
 * Pure-math point-cloud software renderer.
 * No Three.js, no WebGL 3D engine — direct perspective projection,
 * Float32Array z-buffer, ambient/diffuse/specular + rim light,
 * additive wireframe glow, separable box-blur bloom, and fine dotted screen mask.
 */
export class SoftwarePointRenderer {
  readonly width: number;
  readonly height: number;
  private readonly pixelCount: number;
  private readonly zbuf: Float32Array;
  private readonly rgb: Float32Array;
  private readonly glow: Float32Array;
  private readonly bloomA: Float32Array;
  private readonly bloomB: Float32Array;
  private readonly bw: number;
  private readonly bh: number;
  private readonly offscreen: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private readonly imageData: ImageData;

  // Frame state
  private camDist = 6.9;
  private camOffsetY = 0.05;
  private fovScale = 1.0;
  private sceneRot: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  private sceneScale = 1.0;
  private sceneShiftY = 0.0;
  private lightDir: Vec3 = [0.42, 0.65, 0.63];
  private rimDir: Vec3 = [-0.55, 0.45, -0.70];
  private sweepWarmth = 0.0;

  constructor(width = 360, height = 448) {
    this.width = width;
    this.height = height;
    this.pixelCount = width * height;
    this.zbuf = new Float32Array(this.pixelCount);
    this.rgb = new Float32Array(this.pixelCount * 3);
    this.glow = new Float32Array(this.pixelCount * 3);

    // Quarter-res bloom buffers (fast multi-pass soft bloom)
    this.bw = Math.max(1, Math.floor(width / 2));
    this.bh = Math.max(1, Math.floor(height / 2));
    this.bloomA = new Float32Array(this.bw * this.bh * 3);
    this.bloomB = new Float32Array(this.bw * this.bh * 3);

    this.offscreen = document.createElement('canvas');
    this.offscreen.width = width;
    this.offscreen.height = height;
    const ctx = this.offscreen.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.offCtx = ctx;
    this.imageData = ctx.createImageData(width, height);
  }

  private clear(): void {
    this.zbuf.fill(1e9);
    // Subtle dark obsidian backdrop gradient (zero flat lifeless mud)
    const { rgb, glow, width, height } = this;
    glow.fill(0);
    for (let y = 0; y < height; y++) {
      const ny = y / height;
      const radial = Math.max(0, 1 - ny * 0.72);
      const r = COLORS.BG.r + radial * 0.012;
      const g = COLORS.BG.g + radial * 0.008;
      const b = COLORS.BG.b + radial * 0.016;
      const row = y * width * 3;
      for (let x = 0; x < width; x++) {
        const i = row + x * 3;
        rgb[i] = r;
        rgb[i + 1] = g;
        rgb[i + 2] = b;
      }
    }
  }

  /** Project world point into screen space, returning false if behind camera */
  private project(wx: number, wy: number, wz: number): [number, number, number] | null {
    // Apply scene scale & shift
    const sx = wx * this.sceneScale;
    const sy = wy * this.sceneScale + this.sceneShiftY;
    const sz = wz * this.sceneScale;

    // Rotate by camera/scene orientation
    const m = this.sceneRot;
    const rx = m[0] * sx + m[1] * sy + m[2] * sz;
    const ry = m[3] * sx + m[4] * sy + m[5] * sz;
    const rz = m[6] * sx + m[7] * sy + m[8] * sz;

    const cz = this.camDist - rz;
    if (cz <= 0.45) return null;

    const invZ = this.fovScale / cz;
    const px = this.width * 0.5 + rx * invZ;
    const py = this.height * 0.5 - (ry - this.camOffsetY) * invZ;
    return [px, py, cz];
  }

  /** Plot a shaded z-buffered point splat */
  private splatPoint(
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    ny: number,
    nz: number,
    cr: number,
    cg: number,
    cb: number,
    gloss: number,
    radiusPx: number,
    emissive = 0.0
  ): void {
    const sx = wx * this.sceneScale;
    const sy = wy * this.sceneScale + this.sceneShiftY;
    const sz = wz * this.sceneScale;

    const m = this.sceneRot;
    const rx = m[0] * sx + m[1] * sy + m[2] * sz;
    const ry = m[3] * sx + m[4] * sy + m[5] * sz;
    const rz = m[6] * sx + m[7] * sy + m[8] * sz;

    const cz = this.camDist - rz;
    if (cz <= 0.45) return;

    const invZ = this.fovScale / cz;
    const px = this.width * 0.5 + rx * invZ;
    const py = this.height * 0.5 - (ry - this.camOffsetY) * invZ;
    if (px < -3 || px >= this.width + 3 || py < -3 || py >= this.height + 3) return;

    // Rotate normal into view space
    let rnx = m[0] * nx + m[1] * ny + m[2] * nz;
    let rny = m[3] * nx + m[4] * ny + m[5] * nz;
    let rnz = m[6] * nx + m[7] * ny + m[8] * nz;
    // Two-sided petal lighting: flip normal toward camera (+Z in view space)
    if (rnz < 0) {
      rnx = -rnx;
      rny = -rny;
      rnz = -rnz;
    }

    // Lighting: ambient + diffuse + Blinn-Phong specular + subtle rim + warm sweep
    const lx = this.lightDir[0];
    const ly = this.lightDir[1];
    const lz = this.lightDir[2];
    const ndotl = Math.max(0, rnx * lx + rny * ly + rnz * lz);

    // Half vector (view dir is +Z)
    const hx = lx;
    const hy = ly;
    const hz = lz + 1.0;
    const hLen = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    const ndoth = Math.max(0, (rnx * hx + rny * hy + rnz * hz) / hLen);
    const specPow = 14 + gloss * 48;
    const spec = Math.pow(ndoth, specPow) * (0.14 + gloss * 0.68);

    // Cool/soft rim light from back
    const rimDot = Math.max(0, rnx * this.rimDir[0] + rny * this.rimDir[1] + rnz * this.rimDir[2]);
    const fresnel = Math.pow(1 - clamp(rnz, 0, 1), 2.2);
    const rim = (rimDot * 0.28 + fresnel * 0.26);

    const warmR = 1.0 + this.sweepWarmth * 0.22;
    const warmG = 1.0 + this.sweepWarmth * 0.12;
    const warmB = 1.0 - this.sweepWarmth * 0.04;

    const shade = 0.30 + ndotl * 0.72;
    const fr = Math.min(1.6, cr * shade * warmR + spec * 0.92 * warmR + rim * 0.28 * cr + emissive * cr);
    const fg = Math.min(1.6, cg * shade * warmG + spec * 0.88 * warmG + rim * 0.25 * cg + emissive * cg);
    const fb = Math.min(1.6, cb * shade * warmB + spec * 0.84 * warmB + rim * 0.32 * cb + emissive * cb);

    const ix0 = Math.round(px);
    const iy0 = Math.round(py);
    const r = radiusPx > 1.4 ? 1 : 0;

    const { width, height, zbuf, rgb, glow } = this;
    const bias = 0.0;
    for (let dy = -r; dy <= r; dy++) {
      const yy = iy0 + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = ix0 + dx;
        if (xx < 0 || xx >= width) continue;
        // Soft round corner trim on 3x3 splat
        if (r === 1 && dx !== 0 && dy !== 0 && radiusPx < 1.85) continue;
        const idx = yy * width + xx;
        if (cz + bias < zbuf[idx]) {
          zbuf[idx] = cz;
          const j = idx * 3;
          rgb[j] = fr;
          rgb[j + 1] = fg;
          rgb[j + 2] = fb;
          if (emissive > 0.25 || spec > 0.38) {
            glow[j] = Math.max(glow[j], fr * (0.28 + emissive * 0.55));
            glow[j + 1] = Math.max(glow[j + 1], fg * (0.28 + emissive * 0.55));
            glow[j + 2] = Math.max(glow[j + 2], fb * (0.28 + emissive * 0.55));
          }
        }
      }
    }
  }

  /** Additive glowing particle (no z-buffer overwrite, soft halo) */
  private addGlowPoint(
    wx: number,
    wy: number,
    wz: number,
    r: number,
    g: number,
    b: number,
    intensity: number,
    radiusPx = 1
  ): void {
    const p = this.project(wx, wy, wz);
    if (!p) return;
    const ix = Math.round(p[0]);
    const iy = Math.round(p[1]);
    const cz = p[2];
    const { width, height, rgb, glow, zbuf } = this;

    // Slight occlusion against solid petals, never full disappear
    const rr = radiusPx >= 1.7 ? 2 : 1;
    for (let dy = -rr; dy <= rr; dy++) {
      const yy = iy + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -rr; dx <= rr; dx++) {
        const xx = ix + dx;
        if (xx < 0 || xx >= width) continue;
        const d2 = dx * dx + dy * dy;
        const fall = Math.exp(-d2 / (rr === 2 ? 1.8 : 0.95));
        if (fall < 0.08) continue;
        const idx = yy * width + xx;
        const occ = cz < zbuf[idx] + 0.16 ? 1.0 : 0.22;
        const w = intensity * fall * occ;
        const j = idx * 3;
        rgb[j] = Math.min(2.0, rgb[j] + r * w);
        rgb[j + 1] = Math.min(2.0, rgb[j + 1] + g * w);
        rgb[j + 2] = Math.min(2.0, rgb[j + 2] + b * w);
        glow[j] = Math.min(2.0, glow[j] + r * w * 0.72);
        glow[j + 1] = Math.min(2.0, glow[j + 1] + g * w * 0.72);
        glow[j + 2] = Math.min(2.0, glow[j + 2] + b * w * 0.72);
      }
    }
  }

  /** Draw additive glowing 3D wireframe segment */
  private drawWireSegment(
    a: Vec3,
    b: Vec3,
    r: number,
    g: number,
    bCol: number,
    intensity: number
  ): void {
    const pa = this.project(a[0], a[1], a[2]);
    const pb = this.project(b[0], b[1], b[2]);
    if (!pa || !pb) return;
    const dx = pb[0] - pa[0];
    const dy = pb[1] - pa[1];
    const steps = Math.max(1, Math.min(48, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)))));
    const { width, height, rgb, glow } = this;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const ix = Math.round(pa[0] + dx * t);
      const iy = Math.round(pa[1] + dy * t);
      if (ix < 0 || ix >= width || iy < 0 || iy >= height) continue;
      const idx = (iy * width + ix) * 3;
      rgb[idx] = Math.min(1.8, rgb[idx] + r * intensity);
      rgb[idx + 1] = Math.min(1.8, rgb[idx + 1] + g * intensity);
      rgb[idx + 2] = Math.min(1.8, rgb[idx + 2] + bCol * intensity);
      glow[idx] = Math.min(1.8, glow[idx] + r * intensity * 0.85);
      glow[idx + 1] = Math.min(1.8, glow[idx + 1] + g * intensity * 0.85);
      glow[idx + 2] = Math.min(1.8, glow[idx + 2] + bCol * intensity * 0.85);
    }
  }

  private renderStaticCloud(
    cloud: StaticCloud,
    revealProgress: number,
    fadeWindow = 0.08,
    glossScale = 1.0,
    emissiveBoost = 0.0,
    scaleFromPoint?: Vec3,
    scaleAmount = 1.0
  ): void {
    const { count, pos, norm, color, gloss, size, progress } = cloud;
    for (let i = 0; i < count; i++) {
      const pProg = progress[i];
      if (revealProgress < pProg - fadeWindow) continue;
      const alpha = fadeWindow > 0 ? smoothstep(pProg - fadeWindow, pProg + 0.02, revealProgress) : 1.0;
      const j = i * 3;
      let wx = pos[j];
      let wy = pos[j + 1];
      let wz = pos[j + 2];
      if (scaleFromPoint && scaleAmount < 0.999) {
        wx = scaleFromPoint[0] + (wx - scaleFromPoint[0]) * scaleAmount;
        wy = scaleFromPoint[1] + (wy - scaleFromPoint[1]) * scaleAmount;
        wz = scaleFromPoint[2] + (wz - scaleFromPoint[2]) * scaleAmount;
      }
      const glowPulse = (1 - alpha) * 0.85 + emissiveBoost;
      this.splatPoint(
        wx,
        wy,
        wz,
        norm[j],
        norm[j + 1],
        norm[j + 2],
        color[j] * lerp(0.65, 1.0, alpha),
        color[j + 1] * lerp(0.65, 1.0, alpha),
        color[j + 2] * lerp(0.65, 1.0, alpha),
        gloss[i] * glossScale,
        size[i] * lerp(0.85, 1.0, alpha),
        glowPulse
      );
    }
  }

  /**
   * Render a lily through its 5 overlapping construction phases:
   * a) 0.00 - 0.30 : thin glowing wireframe draws base to tip
   * b) 0.14 - 0.58 : points fly in along spiral paths and fill the surface
   * c) 0.36 - 0.72 : colour washes outward from throat, freckles pop in
   * d) 0.52 - 0.84 : filaments extend, rust-orange anthers appear, pistil rises
   * e) 0.44 - 1.00 : tepals open and curl back gracefully
   */
  private renderLily(lily: LilyModel, localT: number, breathOffset = 0): void {
    const p = clamp(localT / lily.duration, 0, 1);
    if (p <= 0.002) return;

    const wireDraw = smootherstep(0.0, 0.28, p);
    const wireFade = 1.0 - smoothstep(0.32, 0.62, p);
    const pointFly = clamp((p - 0.10) / 0.46, 0, 1);
    const colorWash = smoothstep(0.34, 0.72, p);
    const frecklePop = smoothstep(0.46, 0.78, p);
    const stamenGrow = smootherstep(0.48, 0.82, p);
    const antherFade = smoothstep(0.68, 0.90, p);
    const bloomOpen = clamp(smootherstep(0.36, 1.0, p) + (p > 0.95 ? breathOffset : 0), 0, 1.06);

    const rot = lily.rotation;
    const sc = lily.scale;
    const ox = lily.position[0];
    const oy = lily.position[1];
    const oz = lily.position[2];

    const toWorld = (lx: number, ly: number, lz: number): Vec3 => [
      ox + (rot[0] * lx + rot[1] * ly + rot[2] * lz) * sc,
      oy + (rot[3] * lx + rot[4] * ly + rot[5] * lz) * sc,
      oz + (rot[6] * lx + rot[7] * ly + rot[8] * lz) * sc,
    ];

    const toWorldN = (nx: number, ny: number, nz: number): Vec3 => [
      rot[0] * nx + rot[1] * ny + rot[2] * nz,
      rot[3] * nx + rot[4] * ny + rot[5] * nz,
      rot[6] * nx + rot[7] * ny + rot[8] * nz,
    ];

    // Calyx receptacle grows first
    const calyxScale = smoothstep(0.0, 0.22, p);
    if (calyxScale > 0.02) {
      const n = lily.calyxColor.length / 3;
      for (let i = 0; i < n; i++) {
        const j = i * 3;
        const wp = toWorld(
          lily.calyxPos[j] * calyxScale,
          lily.calyxPos[j + 1] * calyxScale,
          lily.calyxPos[j + 2] * calyxScale
        );
        const wn = toWorldN(lily.calyxNorm[j], lily.calyxNorm[j + 1], lily.calyxNorm[j + 2]);
        this.splatPoint(
          wp[0], wp[1], wp[2],
          wn[0], wn[1], wn[2],
          lily.calyxColor[j], lily.calyxColor[j + 1], lily.calyxColor[j + 2],
          0.32, 1.35, 0.05
        );
      }
    }

    // Tepals
    for (let t = 0; t < lily.tepalList.length; t++) {
      const tep = lily.tepalList[t];
      const tepDelay = (t % 2) * 0.05 + Math.floor(t / 2) * 0.02;
      const tFly = clamp((pointFly - tepDelay * 0.5) / 0.85, 0, 1);

      // (a) Glowing wireframe curves drawing from base to tip
      if (wireFade > 0.02 && wireDraw > 0.01) {
        const curvesO = tep.wireOpen;
        const curvesC = tep.wireClosed;
        const wInt = wireFade * (tep.isInner ? 0.72 : 0.62);
        for (let c = 0; c < curvesO.length; c++) {
          const co = curvesO[c];
          const cc = curvesC[c];
          const nPts = co.length / 3;
          const maxSeg = Math.floor((nPts - 1) * wireDraw);
          for (let s = 0; s < maxSeg; s++) {
            const j0 = s * 3;
            const j1 = (s + 1) * 3;
            const a = toWorld(
              lerp(cc[j0], co[j0], bloomOpen),
              lerp(cc[j0 + 1], co[j0 + 1], bloomOpen),
              lerp(cc[j0 + 2], co[j0 + 2], bloomOpen)
            );
            const b = toWorld(
              lerp(cc[j1], co[j1], bloomOpen),
              lerp(cc[j1 + 1], co[j1 + 1], bloomOpen),
              lerp(cc[j1 + 2], co[j1 + 2], bloomOpen)
            );
            this.drawWireSegment(
              a, b,
              COLORS.WIRE_GLOW.r, COLORS.WIRE_GLOW.g, COLORS.WIRE_GLOW.b,
              c === 2 ? wInt * 1.15 : wInt
            );
          }
        }
      }

      // (b) Points flying along spiral paths & settling, (c) colour wash & freckles, (e) open/recurve
      if (tFly > 0.005) {
        const {
          count, u, openPos, openNorm, closedPos, closedNorm,
          color, baseWhite, gloss, size, freckle, spiralAngle, spiralRadius, spiralDelay,
        } = tep;

        for (let i = 0; i < count; i++) {
          const localP = clamp((tFly - spiralDelay[i] * 0.42) / 0.58, 0, 1);
          if (localP <= 0.01) continue;
          const settle = smootherstep(0, 1, localP);
          const j = i * 3;

          // Interpolated tepal surface point between closed bud and open recurved bloom
          let lx = lerp(closedPos[j], openPos[j], bloomOpen);
          let ly = lerp(closedPos[j + 1], openPos[j + 1], bloomOpen);
          let lz = lerp(closedPos[j + 2], openPos[j + 2], bloomOpen);

          // Spiral arrival flight offset before settling
          const rem = 1.0 - settle;
          let glowEmissive = 0.0;
          if (rem > 0.002) {
            const ang = spiralAngle[i] + rem * 3.8;
            const rad = spiralRadius[i] * rem * 0.95;
            lx += Math.cos(ang) * rad;
            lz += Math.sin(ang) * rad;
            ly += rem * 0.42;
            glowEmissive = rem * 0.95;
          }

          const nx = lerp(closedNorm[j], openNorm[j], bloomOpen);
          const ny = lerp(closedNorm[j + 1], openNorm[j + 1], bloomOpen);
          const nz = lerp(closedNorm[j + 2], openNorm[j + 2], bloomOpen);

          const wp = toWorld(lx, ly, lz);
          const wn = toWorldN(nx, ny, nz);

          // Colour wash radiating outward from yellow-green throat
          const washFront = colorWash * 1.35 - u[i];
          const wAmt = smoothstep(-0.08, 0.25, washFront);

          let cr = lerp(baseWhite[j], color[j], wAmt);
          let cg = lerp(baseWhite[j + 1], color[j + 1], wAmt);
          let cb = lerp(baseWhite[j + 2], color[j + 2], wAmt);

          // Keep freckles subtly hidden until frecklePop completes
          const f = freckle[i];
          if (f > 0.05 && frecklePop < 0.99) {
            cr = lerp(0.95, cr, frecklePop);
            cg = lerp(0.86, cg, frecklePop);
            cb = lerp(0.87, cb, frecklePop);
          }

          // Subtle luminous blush flash as points arrive
          if (rem > 0.08) {
            cr = lerp(cr, COLORS.WIRE_GOLD.r, rem * 0.45);
            cg = lerp(cg, COLORS.WIRE_GOLD.g, rem * 0.45);
            cb = lerp(cb, COLORS.WIRE_GOLD.b, rem * 0.45);
          }

          this.splatPoint(
            wp[0], wp[1], wp[2],
            wn[0], wn[1], wn[2],
            cr, cg, cb,
            gloss[i],
            size[i] * (rem > 0.1 ? 0.92 : 1.0),
            glowEmissive
          );
        }
      }
    }

    // (d) Filaments, rust-orange anthers & central pistil
    if (stamenGrow > 0.01) {
      const renderOrgans = (org: LilyModel['stamens']) => {
        for (let i = 0; i < org.count; i++) {
          const u = org.u[i];
          const isAn = org.isAnther[i] === 1;
          if (isAn && antherFade <= 0.02) continue;
          if (!isAn && u > stamenGrow) continue;
          const j = i * 3;
          const wp = toWorld(org.pos[j], org.pos[j + 1], org.pos[j + 2]);
          const wn = toWorldN(org.norm[j], org.norm[j + 1], org.norm[j + 2]);
          const em = isAn ? (1 - antherFade) * 0.65 + 0.08 : 0.06;
          this.splatPoint(
            wp[0], wp[1], wp[2],
            wn[0], wn[1], wn[2],
            org.color[j], org.color[j + 1], org.color[j + 2],
            org.gloss[i],
            org.size[i] * (isAn ? lerp(0.5, 1.0, antherFade) : 1.0),
            em
          );
        }
      };
      renderOrgans(lily.stamens);
      renderOrgans(lily.pistil);
    }
  }

  /** Apply soft multi-pass separable box blur bloom */
  private applyBloom(strength: number): void {
    const { width, height, bw, bh, glow, bloomA, bloomB, rgb } = this;
    // Downsample glow -> bloomA
    for (let y = 0; y < bh; y++) {
      const sy = y * 2;
      for (let x = 0; x < bw; x++) {
        const sx = x * 2;
        const i0 = (sy * width + sx) * 3;
        const i1 = i0 + 3;
        const i2 = i0 + width * 3;
        const i3 = i2 + 3;
        const di = (y * bw + x) * 3;
        bloomA[di] = (glow[i0] + glow[i1] + glow[i2] + glow[i3]) * 0.25;
        bloomA[di + 1] = (glow[i0 + 1] + glow[i1 + 1] + glow[i2 + 1] + glow[i3 + 1]) * 0.25;
        bloomA[di + 2] = (glow[i0 + 2] + glow[i1 + 2] + glow[i2 + 2] + glow[i3 + 2]) * 0.25;
      }
    }

    // Two separable blur passes (radius 3)
    const rad = 3;
    for (let pass = 0; pass < 2; pass++) {
      const src = pass === 0 ? bloomA : bloomA;
      // Horizontal src -> bloomB
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          let rr = 0, gg = 0, bb = 0, cnt = 0;
          for (let dx = -rad; dx <= rad; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= bw) continue;
            const i = (y * bw + xx) * 3;
            rr += src[i];
            gg += src[i + 1];
            bb += src[i + 2];
            cnt++;
          }
          const di = (y * bw + x) * 3;
          bloomB[di] = rr / cnt;
          bloomB[di + 1] = gg / cnt;
          bloomB[di + 2] = bb / cnt;
        }
      }
      // Vertical bloomB -> bloomA
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          let rr = 0, gg = 0, bb = 0, cnt = 0;
          for (let dy = -rad; dy <= rad; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= bh) continue;
            const i = (yy * bw + x) * 3;
            rr += bloomB[i];
            gg += bloomB[i + 1];
            bb += bloomB[i + 2];
            cnt++;
          }
          const di = (y * bw + x) * 3;
          bloomA[di] = rr / cnt;
          bloomA[di + 1] = gg / cnt;
          bloomA[di + 2] = bb / cnt;
        }
      }
    }

    // Bilinear-ish upsample back into RGB framebuffer
    for (let y = 0; y < height; y++) {
      const by = Math.min(bh - 1, y >> 1);
      for (let x = 0; x < width; x++) {
        const bx = Math.min(bw - 1, x >> 1);
        const bi = (by * bw + bx) * 3;
        const di = (y * width + x) * 3;
        rgb[di] += bloomA[bi] * strength;
        rgb[di + 1] += bloomA[bi + 1] * strength;
        rgb[di + 2] += bloomA[bi + 2] * strength;
      }
    }
  }

  /** Render the current scene frame into target Canvas2D context */
  render(
    ctx: CanvasRenderingContext2D,
    targetW: number,
    targetH: number,
    scene: BouquetScene,
    opts: RenderOptions
  ): void {
    this.clear();

    const {
      stage,
      time,
      continuousTime,
      orbitYaw,
      orbitPitch,
      enableBloom,
      enableDotTexture,
      pointerX,
      pointerY,
      zoom,
      swayImpulse,
      bursts,
    } = opts;
    this.fovScale = this.height * 1.18 * clamp(zoom, 0.68, 1.7);

    // Stage-specific camera framing & animation driver
    if (stage === 'single_lily' || stage === 'lily_build') {
      const lilyT = stage === 'single_lily' ? 7.0 : clamp(time, 0, 7.0);
      this.camDist = 4.65;
      this.camOffsetY = 0.25;
      this.sceneScale = 1.0;
      this.sceneShiftY = Math.sin(continuousTime * 0.9) * 0.045;
      const autoSpin =
        stage === 'single_lily'
          ? Math.sin(continuousTime * 0.42) * 0.36 + pointerX * 0.22
          : smoothstep(0.0, 7.0, time) * 0.35 - 0.15 + pointerX * 0.18;
      this.sceneRot = mat3Mul(
        mat3RotX(orbitPitch + pointerY * 0.14 + Math.cos(continuousTime * 0.7) * 0.04),
        mat3RotY(orbitYaw + autoSpin + swayImpulse * 0.18)
      );
      this.sweepWarmth = 0.20 + 0.18 * Math.sin(continuousTime * 0.85);
      const lAng = 0.5 + pointerX * 0.95 + Math.sin(continuousTime * 0.55) * 0.45;
      this.lightDir = [
        Math.sin(lAng) * 0.78,
        clamp(0.56 - pointerY * 0.35, 0.15, 0.92),
        Math.cos(lAng) * 0.64,
      ];

      const breath = Math.sin(continuousTime * 1.15) * 0.042;
      this.renderLily(scene.heroLily, lilyT, breath);
    } else {
      // Bouquet timeline stages (3, 4, 5)
      const t = clamp(time, 0, TIMELINE.DURATION);

      // Continuous living sway & gentle floating bob (keeps breathing smoothly forever!)
      const turnProgress = smoothstep(TIMELINE.TURN_START, TIMELINE.TURN_END, t);
      const gentleTurn =
        Math.sin(turnProgress * Math.PI * 2) * 0.28 +
        Math.sin(continuousTime * 0.48) * 0.18 +
        pointerX * 0.24 +
        swayImpulse * 0.22;
      const gentlePitch =
        orbitPitch +
        Math.sin(continuousTime * 0.62) * 0.045 +
        pointerY * 0.14 +
        Math.abs(swayImpulse) * 0.04;
      const floatBob = Math.sin(continuousTime * 0.88) * 0.06;

      // Smooth warm light sweep + orbiting interactive golden spotlight following pointer
      const sweepPhase = clamp((t - TIMELINE.TURN_START) / (TIMELINE.TURN_END - TIMELINE.TURN_START), 0, 1);
      this.sweepWarmth =
        Math.sin(sweepPhase * Math.PI) * 0.75 +
        0.22 +
        0.16 * Math.sin(continuousTime * 0.9);
      const lAng = lerp(0.5, -0.5, sweepPhase) + Math.sin(continuousTime * 0.45) * 0.45 + pointerX * 0.88;
      this.lightDir = [
        Math.sin(lAng) * 0.80,
        clamp(0.56 - pointerY * 0.35, 0.18, 0.94),
        Math.cos(lAng) * 0.64,
      ];

      // Bouquet smoothly scales down & shifts slightly downward at 19-22s to make room for happy birthday
      const makeRoom = smootherstep(TIMELINE.TEXT_START - 0.3, TIMELINE.TEXT_END - 0.7, t);
      this.camDist = 7.75;
      this.camOffsetY = 0.34;
      this.sceneScale = lerp(1.0, 0.72, makeRoom) * (1.0 + Math.sin(continuousTime * 1.05) * 0.012);
      this.sceneShiftY = lerp(0.05, -0.58, makeRoom) + floatBob;
      this.sceneRot = mat3Mul(mat3RotX(gentlePitch), mat3RotY(orbitYaw + gentleTurn));

      // 0-3 s: stems grow upward from the base, leaves unfurl
      const stemProg = smootherstep(TIMELINE.STEMS_START, TIMELINE.STEMS_END - 0.2, t);
      const leafProg = smootherstep(TIMELINE.STEMS_START + 0.6, TIMELINE.STEMS_END + 0.3, t);
      if (stemProg > 0.01) {
        this.renderStaticCloud(scene.stems, stemProg, 0.12, 1.0, 0.04);
      }
      if (leafProg > 0.01) {
        this.renderStaticCloud(scene.leaves, leafProg, 0.16, 1.05, 0.02);
      }

      // 3-5 s: golden satin ribbon wraps around the stems and ties into a bow
      const ribbonProg = smootherstep(TIMELINE.RIBBON_START, TIMELINE.RIBBON_END, t);
      if (ribbonProg > 0.01) {
        this.renderStaticCloud(scene.ribbon, ribbonProg, 0.10, 1.25, 0.08 + this.sweepWarmth * 0.16);
      }

      // 5-7 s: buds swell at the stem tips
      for (let b = 0; b < scene.buds.length; b++) {
        const tr = scene.budTransforms[b];
        const budProg = smootherstep(tr.startTime, tr.startTime + 1.4, t);
        if (budProg > 0.01) {
          this.renderStaticCloud(
            scene.buds[b],
            1.0,
            0.0,
            1.0,
            (1 - budProg) * 0.3,
            tr.center,
            lerp(0.18, 1.0, budProg)
          );
        }
      }

      // 7-14 s: 7 lilies construct one by one, overlapping, then breathe gently continuously
      for (let i = 0; i < scene.lilies.length; i++) {
        const lily = scene.lilies[i];
        const localT = t - lily.startTime;
        if (localT > 0) {
          const breath = Math.sin(continuousTime * 1.1 + i * 0.9) * 0.042;
          this.renderLily(lily, localT, breath);
        }
      }

      // Continuous drifting loose blush/white petals once bouquet has bloomed (cycles smoothly forever!)
      if (t >= TIMELINE.LILIES_END - 1.5) {
        const petalFadeIn = smoothstep(TIMELINE.LILIES_END - 1.5, TIMELINE.LILIES_END + 1.0, t);
        const cycleDur = 6.5;
        for (let pi = 0; pi < scene.floatingPetals.length; pi++) {
          const petal = scene.floatingPetals[pi];
          const phaseT = ((continuousTime * 0.85 + pi * 0.42 + petal.phase) % cycleDur);
          const lifeU = phaseT / cycleDur;
          // Smooth fade in at launch and fade out high above
          const alpha = petalFadeIn * smoothstep(0.0, 0.14, lifeU) * (1.0 - smoothstep(0.76, 1.0, lifeU));
          if (alpha <= 0.02) continue;

          const driftX =
            petal.origin[0] +
            petal.vel[0] * phaseT * 1.2 +
            Math.sin(phaseT * 1.5 + petal.phase) * 0.42 +
            pointerX * 0.18;
          const driftY = petal.origin[1] + petal.vel[1] * phaseT * 0.72;
          const driftZ =
            petal.origin[2] +
            petal.vel[2] * phaseT +
            Math.cos(phaseT * 1.2 + petal.phase) * 0.28;
          const ang = phaseT * petal.spinSpeed + petal.phase;
          const rotP = mat3Mul(mat3RotY(ang), mat3RotX(ang * 0.65));

          for (let k = 0; k < petal.count; k++) {
            const j = k * 3;
            const lx = petal.localPos[j] * petal.scale;
            const ly = petal.localPos[j + 1] * petal.scale;
            const lz = petal.localPos[j + 2] * petal.scale;
            const wx = driftX + rotP[0] * lx + rotP[1] * ly + rotP[2] * lz;
            const wy = driftY + rotP[3] * lx + rotP[4] * ly + rotP[5] * lz;
            const wz = driftZ + rotP[6] * lx + rotP[7] * ly + rotP[8] * lz;
            const nx = rotP[0] * petal.localNorm[j] + rotP[1] * petal.localNorm[j + 1] + rotP[2] * petal.localNorm[j + 2];
            const ny = rotP[3] * petal.localNorm[j] + rotP[4] * petal.localNorm[j + 1] + rotP[5] * petal.localNorm[j + 2];
            const nz = rotP[6] * petal.localNorm[j] + rotP[7] * petal.localNorm[j + 1] + rotP[8] * petal.localNorm[j + 2];
            this.splatPoint(
              wx, wy, wz, nx, ny, nz,
              petal.color[0] * alpha, petal.color[1] * alpha, petal.color[2] * alpha,
              0.42, 1.35, 0.14
            );
          }
        }
      }

      // Gold sparkles lift off, gather into "happy birthday", and shimmer continuously forever
      if (t >= TIMELINE.LILIES_END - 1.5) {
        const sparkleOn = smoothstep(TIMELINE.LILIES_END - 1.5, TIMELINE.PETALS_START, t);
        const gatherRaw = clamp((t - TIMELINE.TEXT_START) / (TIMELINE.TEXT_END - TIMELINE.TEXT_START), 0, 1);

        const savedScale = this.sceneScale;
        const savedShiftY = this.sceneShiftY;
        const savedRot = this.sceneRot;

        for (let i = 0; i < scene.sparkles.length; i++) {
          const sp = scene.sparkles[i];
          const twinkle = 0.72 + 0.28 * Math.sin(continuousTime * 4.2 + sp.phase);

          if (sp.isText && stage !== 'bouquet') {
            const g = smootherstep(sp.delay * 0.45, Math.min(1, sp.delay * 0.45 + 0.65), gatherRaw);
            const sx =
              sp.origin[0] +
              Math.sin(continuousTime * 0.9 + sp.phase) * 0.35 +
              sp.driftVel[0] * 0.8;
            const sy =
              sp.origin[1] +
              ((continuousTime * 0.38 + sp.phase) % 2.4);
            const sz = sp.origin[2] + Math.cos(continuousTime * 0.8 + sp.phase) * 0.25;

            if (g < 0.01) {
              this.sceneScale = savedScale;
              this.sceneShiftY = savedShiftY;
              this.sceneRot = savedRot;
              this.addGlowPoint(sx, sy, sz, sp.color[0], sp.color[1], sp.color[2], 0.72 * sparkleOn * twinkle, sp.size * 0.9);
            } else {
              // Spiral arc smoothly toward upright text coordinate
              const sw = Math.sin(g * Math.PI) * 0.35;
              const tx = lerp(sx, sp.target[0], g) + Math.cos(sp.phase + g * 4) * sw;
              // Gentle floating shimmer wave across "happy birthday" letters
              const textBob = Math.sin(continuousTime * 1.45 + sp.target[0] * 1.2) * 0.032 * g;
              const ty = lerp(sy, sp.target[1], g) + Math.sin(sp.phase + g * 3) * sw * 0.5 + textBob;
              const tz = lerp(sz, sp.target[2], g);

              // Render text in crisp front-facing frame once gathered
              this.sceneScale = lerp(savedScale, 1.0, g);
              this.sceneShiftY = lerp(savedShiftY, 0.0, g);
              this.sceneRot = g > 0.55 ? mat3RotY(pointerX * 0.06) : savedRot;
              const waveGlow = 0.88 + 0.32 * Math.sin(continuousTime * 3.8 - sp.target[0] * 2.2);
              this.addGlowPoint(
                tx, ty, tz,
                lerp(sp.color[0], 1.0, g * 0.45),
                lerp(sp.color[1], 0.94, g * 0.45),
                lerp(sp.color[2], 0.78, g * 0.45),
                (0.92 + g * 0.38) * waveGlow * sparkleOn,
                lerp(sp.size, 1.48, g)
              );
            }
          } else {
            this.sceneScale = savedScale;
            this.sceneShiftY = savedShiftY;
            this.sceneRot = savedRot;
            const cycle = ((continuousTime * 0.45 + sp.phase) % 4.5);
            const u = cycle / 4.5;
            const fade = smoothstep(0, 0.15, u) * (1 - smoothstep(0.75, 1.0, u));
            const ax = sp.origin[0] + Math.sin(continuousTime * 0.7 + sp.phase) * 0.42;
            const ay = sp.origin[1] + (u - 0.3) * 2.8;
            const az = sp.origin[2] + Math.cos(continuousTime * 0.65 + sp.phase) * 0.32;
            this.addGlowPoint(ax, ay, az, sp.color[0], sp.color[1], sp.color[2], 0.58 * sparkleOn * twinkle * fade, 1.05);
          }
        }

        this.sceneScale = savedScale;
        this.sceneShiftY = savedShiftY;
        this.sceneRot = savedRot;
      }
    }

    // Interactive click/tap sparkle burst particles in world space
    if (bursts.length > 0) {
      const savedScale = this.sceneScale;
      const savedShiftY = this.sceneShiftY;
      const savedRot = this.sceneRot;
      this.sceneScale = 1.0;
      this.sceneShiftY = 0.0;
      this.sceneRot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      for (const b of bursts) {
        const age = continuousTime - b.bornAt;
        if (age < 0 || age > b.life) continue;
        const u = age / b.life;
        const fade = (1 - u) * (1 - u);
        const bx = b.origin[0] + b.vel[0] * age * (1 - u * 0.35) + Math.sin(age * 4 + b.phase) * 0.06;
        const by = b.origin[1] + b.vel[1] * age * 0.85 - 0.32 * age * age;
        const bz = b.origin[2] + b.vel[2] * age;
        this.addGlowPoint(bx, by, bz, b.color[0], b.color[1], b.color[2], 1.15 * fade, b.size * (1 - u * 0.4));
      }
      this.sceneScale = savedScale;
      this.sceneShiftY = savedShiftY;
      this.sceneRot = savedRot;
    }

    if (enableBloom) {
      this.applyBloom(opts.bloomStrength ?? 0.62);
    }

    // Tone-map linear RGB framebuffer into RGBA ImageData + optional fine dotted screen texture
    const data = this.imageData.data;
    const { rgb, width, height } = this;
    for (let y = 0; y < height; y++) {
      const rowDot = enableDotTexture ? (y % 3 === 2 ? 0.86 : 1.0) : 1.0;
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const j = idx * 3;
        const d = idx * 4;
        const dot = enableDotTexture ? rowDot * (x % 3 === 2 ? 0.91 : 1.0) : 1.0;

        // Subtle ACES-like gentle shoulder curve so white lilies stay velvety & never clip harshly
        const r = rgb[j] * dot;
        const g = rgb[j + 1] * dot;
        const b = rgb[j + 2] * dot;

        data[d] = Math.min(255, Math.round(Math.pow(r / (1 + r * 0.28), 0.92) * 255));
        data[d + 1] = Math.min(255, Math.round(Math.pow(g / (1 + g * 0.28), 0.92) * 255));
        data[d + 2] = Math.min(255, Math.round(Math.pow(b / (1 + b * 0.28), 0.92) * 255));
        data[d + 3] = 255;
      }
    }

    this.offCtx.putImageData(this.imageData, 0, 0);

    // Upsample smoothly into the display canvas (bilinear matrix interpolation)
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.offscreen, 0, 0, targetW, targetH);
  }
}
