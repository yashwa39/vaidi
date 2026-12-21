import { COLORS } from './config';
import {
  SeededRandom,
  Vec3,
  Mat3,
  cubicBezier,
  cubicBezierDeriv,
  lerp,
  clamp,
  smoothstep,
  mat3FromUpDir,
  mat3MulVec,
  vAdd,
  vCross,
  vNorm,
} from './math';

/**
 * Packed point cloud structure for zero-GC fast software rendering.
 * Each point carries position (x,y,z), normal (nx,ny,nz), colour (r,g,b),
 * gloss, size, and optional metadata for animated construction.
 */
export interface LilyTepalData {
  // Base closed & open coordinates for smooth bloom interpolation
  count: number;
  isInner: boolean;
  angle: number;
  u: Float32Array;
  v: Float32Array;
  // Open state positions & normals (local lily frame, stem at origin, facing +Y)
  openPos: Float32Array;
  openNorm: Float32Array;
  // Closed/cupped state positions & normals
  closedPos: Float32Array;
  closedNorm: Float32Array;
  // Final painted colours & white clay/construction colour
  color: Float32Array;
  baseWhite: Float32Array;
  gloss: Float32Array;
  size: Float32Array;
  // Per-point freckle mask (0 = normal, 1 = freckle)
  freckle: Float32Array;
  // Per-point deterministic spiral flight seed
  spiralAngle: Float32Array;
  spiralRadius: Float32Array;
  spiralDelay: Float32Array;
  // Wireframe curves for construction phase (a): array of polylines in local coords
  wireOpen: Float32Array[];
  wireClosed: Float32Array[];
}

export interface StamenData {
  count: number;
  pos: Float32Array;
  norm: Float32Array;
  color: Float32Array;
  gloss: Float32Array;
  size: Float32Array;
  u: Float32Array; // 0 = base, 1 = tip (anther)
  isAnther: Uint8Array;
}

export interface LilyModel {
  id: number;
  position: Vec3; // World position of receptacle base
  rotation: Mat3; // World orientation (+Y = lily axis pointing outward)
  scale: number;
  openness: number; // Target final openness (0.65 .. 1.05)
  startTime: number; // Construction start within 7-14s window
  duration: number;
  tepalList: LilyTepalData[];
  stamens: StamenData;
  pistil: StamenData;
  // Small glowing receptacle / calyx base
  calyxPos: Float32Array;
  calyxNorm: Float32Array;
  calyxColor: Float32Array;
}

export interface StaticCloud {
  count: number;
  pos: Float32Array;
  norm: Float32Array;
  color: Float32Array;
  gloss: Float32Array;
  size: Float32Array;
  progress: Float32Array; // 0..1 growth order for smooth unfurling/wrapping
  group?: Uint8Array;
}

export interface FloatingPetal {
  origin: Vec3;
  vel: Vec3;
  spinAxis: Vec3;
  spinSpeed: number;
  phase: number;
  scale: number;
  color: [number, number, number];
  localPos: Float32Array;
  localNorm: Float32Array;
  count: number;
}

export interface SparkleParticle {
  origin: Vec3;
  driftVel: Vec3;
  target: Vec3;
  phase: number;
  delay: number;
  size: number;
  color: [number, number, number];
  isText: boolean;
}

export interface BouquetScene {
  seed: number;
  lilies: LilyModel[];
  heroLily: LilyModel; // Dedicated centered hero lily for Stage 1 & 2
  buds: StaticCloud[];
  budTransforms: { startTime: number; center: Vec3; axis: Vec3 }[];
  stems: StaticCloud;
  leaves: StaticCloud;
  ribbon: StaticCloud;
  floatingPetals: FloatingPetal[];
  sparkles: SparkleParticle[];
  tiePoint: Vec3;
}

/**
 * Evaluate a single lily tepal surface point at (u, v) for given openness (0 = closed bud, 1 = full recurved bloom).
 * Botanical design notes:
 * - u ∈ [0, 1] from receptacle base to pointed acuminate tip
 * - v ∈ [-1, 1] across tepal width (0 = central midrib ridge, ±1 = wavy margin)
 * - Outer 3 tepals: slightly narrower, longer grace
 * - Inner 3 tepals: noticeably wider, fuller ruffled margin, richer blush & freckles
 */
function evalTepalPoint(
  u: number,
  v: number,
  isInner: boolean,
  openness: number,
  phaseWave: number,
  angleAround: number
): Vec3 {
  const length = isInner ? 1.18 : 1.24;
  // Botanical lanceolate/ovate width curve: narrow clawed base, lush belly at u~0.38, pinched tip
  const maxWidth = isInner ? 0.345 : 0.255;
  const baseNarrow = Math.pow(Math.sin(clamp(u, 0, 1) * Math.PI * 0.96), 0.72);
  const tipPinch = Math.pow(1 - Math.pow(u, 2.2), 0.68);
  const widthProfile = maxWidth * (0.14 * (1 - u) + 1.12 * baseNarrow * tipPinch);
  const innerBias = isInner ? 0.0 : -0.02;

  // Radial & axial centerline of the tepal as a function of openness
  // Closed: tight upright flute cupping around stamens
  // Open: deep trumpet cup (u<0.32), sweeping outward flare, sensual backward recurve (u>0.68)
  const flareAngleBase = lerp(0.14, isInner ? 0.74 : 0.88, openness);
  const flareAngleTip = lerp(0.06, isInner ? 2.18 : 2.38, openness);
  // Smooth bend curve along the tepal
  const bendU = Math.pow(u, lerp(1.3, 1.48, openness));
  const localSlope = lerp(flareAngleBase, flareAngleTip, bendU);

  // Integrate approximate centerline (more accurate arc shape)
  const cupRadius = 0.065 + (isInner ? 0.012 : 0.026) * (1 - 0.35 * openness);
  const rBase = cupRadius + (isInner ? 0.0 : 0.018);

  // Closed shape stays tall & narrow; open shape flares wide and curls back strongly
  const openR =
    rBase +
    length *
      (0.16 * u +
        0.74 * Math.pow(u, 1.22) * Math.sin(lerp(0.28, 1.18, u)) * (0.28 + 0.72 * openness));
  const recurveR =
    openness * length * 0.14 * Math.pow(Math.max(0, u - 0.68) / 0.32, 2.0) * -1.0;
  const rCenter = openR + recurveR + innerBias * (1 - u);

  // Height along flower +Y axis
  const openY =
    length *
    (u * lerp(0.99, 0.72, openness) -
      openness * 0.44 * Math.pow(Math.max(0, u - 0.44) / 0.56, 2.05) -
      openness * 0.16 * Math.pow(Math.max(0, u - 0.72) / 0.28, 1.9));
  const yCenter = openY;

  // Tangent normal in radial-vertical plane so cross-section curves stay perpendicular to blade
  const nr = Math.cos(localSlope * 0.72);
  const ny = -Math.sin(localSlope * 0.72);

  const absV = Math.abs(v);
  // Cupped concave cross-section near the throat, gradually flattening/arching outward toward tip
  const cupDepth = lerp(0.115, 0.032, smoothstep(0.1, 0.75, u)) * (isInner ? 1.12 : 0.96);
  const crossCup = cupDepth * (v * v) * (1 - 0.5 * u);
  // Reverse gentle dome arch near outer tip so the blade feels plush & natural
  const tipArch = -0.028 * (v * v) * smoothstep(0.45, 0.95, u) * openness;

  // Distinct raised central midrib ridge running down the tepal spine (on inner side subtly grooved, outer slightly raised)
  const midrib = 0.024 * Math.exp(-Math.pow(v / 0.11, 2)) * (1 - 0.55 * u);
  // Delicate longitudinal botanical veins
  const veins = 0.0042 * Math.cos(v * Math.PI * 5.0) * (1 - u * 0.45) * Math.sin(u * Math.PI);

  // Graceful wavy/ruffled edges along margins (stronger on inner wider tepals)
  const waveAmp = (isInner ? 0.036 : 0.021) * Math.pow(absV, 1.85) * Math.sin(u * Math.PI) * (0.35 + 0.65 * openness);
  const wavyMargin = waveAmp * Math.sin(u * 13.5 + phaseWave + (v > 0 ? 0.4 : -0.3));

  const offsetOut = crossCup + tipArch - midrib + veins + wavyMargin;
  // Slightly pinch the very tip downward/back
  const tipCurl = -0.045 * openness * Math.pow(Math.max(0, u - 0.86) / 0.14, 1.8);

  const radial = rCenter + nr * offsetOut;
  const height = yCenter + ny * offsetOut + tipCurl;
  const lateral = v * widthProfile;

  // Rotate around flower +Y axis by tepal angle
  const ca = Math.cos(angleAround);
  const sa = Math.sin(angleAround);
  return [
    radial * ca - lateral * sa,
    height,
    radial * sa + lateral * ca,
  ];
}

function evalTepalNormal(
  u: number,
  v: number,
  isInner: boolean,
  openness: number,
  phaseWave: number,
  angleAround: number
): Vec3 {
  const eps = 0.012;
  const u0 = clamp(u - eps, 0.001, 0.999);
  const u1 = clamp(u + eps, 0.001, 0.999);
  const v0 = clamp(v - eps, -0.999, 0.999);
  const v1 = clamp(v + eps, -0.999, 0.999);

  const pu0 = evalTepalPoint(u0, v, isInner, openness, phaseWave, angleAround);
  const pu1 = evalTepalPoint(u1, v, isInner, openness, phaseWave, angleAround);
  const pv0 = evalTepalPoint(u, v0, isInner, openness, phaseWave, angleAround);
  const pv1 = evalTepalPoint(u, v1, isInner, openness, phaseWave, angleAround);

  const du: Vec3 = [pu1[0] - pu0[0], pu1[1] - pu0[1], pu1[2] - pu0[2]];
  const dv: Vec3 = [pv1[0] - pv0[0], pv1[1] - pv0[1], pv1[2] - pv0[2]];
  // Outward/inward normal oriented consistently
  return vNorm(vCross(dv, du));
}

function buildWirePolyline(
  isInner: boolean,
  openness: number,
  phaseWave: number,
  angleAround: number,
  vFixed: number,
  samples: number
): Float32Array {
  const out = new Float32Array(samples * 3);
  for (let i = 0; i < samples; i++) {
    const u = i / (samples - 1);
    const p = evalTepalPoint(u, vFixed, isInner, openness, phaseWave, angleAround);
    out[i * 3] = p[0];
    out[i * 3 + 1] = p[1];
    out[i * 3 + 2] = p[2];
  }
  return out;
}

/**
 * Construct a complete botanical lily in local space (receptacle at origin, facing +Y).
 */
export function buildLily(
  rng: SeededRandom,
  id: number,
  position: Vec3,
  rotation: Mat3,
  scale: number,
  openness: number,
  startTime: number,
  duration: number,
  nu: number,
  nv: number,
  blushStrength = 1.0
): LilyModel {
  const tepalList: LilyTepalData[] = [];
  const baseTwist = rng.range(0, Math.PI * 2);

  for (let t = 0; t < 6; t++) {
    const isInner = t % 2 === 1;
    const angle = baseTwist + (t * Math.PI) / 3 + rng.range(-0.045, 0.045);
    const phaseWave = rng.range(0, Math.PI * 2);
    const tepalOpen = clamp(openness + rng.range(-0.06, 0.06), 0.55, 1.08);
    const count = nu * nv;

    const uArr = new Float32Array(count);
    const vArr = new Float32Array(count);
    const openPos = new Float32Array(count * 3);
    const openNorm = new Float32Array(count * 3);
    const closedPos = new Float32Array(count * 3);
    const closedNorm = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const baseWhite = new Float32Array(count * 3);
    const gloss = new Float32Array(count);
    const size = new Float32Array(count);
    const freckle = new Float32Array(count);
    const spiralAngle = new Float32Array(count);
    const spiralRadius = new Float32Array(count);
    const spiralDelay = new Float32Array(count);

    // Pre-generate organic freckle papillae centers for this tepal
    const freckleCount = isInner ? 44 : 30;
    const fx = new Float32Array(freckleCount);
    const fy = new Float32Array(freckleCount);
    const fr = new Float32Array(freckleCount);
    for (let f = 0; f < freckleCount; f++) {
      fx[f] = rng.range(0.14, 0.62);
      // Cluster near the midrib with soft bell spread
      const spread = (rng.next() + rng.next() - 1.0) * 0.72;
      fy[f] = spread;
      fr[f] = rng.range(0.022, 0.042);
    }

    let idx = 0;
    for (let iu = 0; iu < nu; iu++) {
      // Slightly denser near margins & throat for crisp silhouette
      const uRaw = iu / (nu - 1);
      const u = Math.pow(uRaw, 0.94);

      for (let iv = 0; iv < nv; iv++) {
        const vLin = (iv / (nv - 1)) * 2 - 1;
        // Slight edge density clustering
        const v = Math.sign(vLin) * Math.pow(Math.abs(vLin), 0.92);
        const absV = Math.abs(v);

        const po = evalTepalPoint(u, v, isInner, tepalOpen, phaseWave, angle);
        const no = evalTepalNormal(u, v, isInner, tepalOpen, phaseWave, angle);
        const pc = evalTepalPoint(u, v, isInner, 0.12, phaseWave, angle);
        const nc = evalTepalNormal(u, v, isInner, 0.12, phaseWave, angle);

        uArr[idx] = u;
        vArr[idx] = v;

        const j3 = idx * 3;
        openPos[j3] = po[0];
        openPos[j3 + 1] = po[1];
        openPos[j3 + 2] = po[2];

        openNorm[j3] = no[0];
        openNorm[j3 + 1] = no[1];
        openNorm[j3 + 2] = no[2];

        closedPos[j3] = pc[0];
        closedPos[j3 + 1] = pc[1];
        closedPos[j3 + 2] = pc[2];

        closedNorm[j3] = nc[0];
        closedNorm[j3 + 1] = nc[1];
        closedNorm[j3 + 2] = nc[2];

        // Botanical colour layering:
        // 1) Pure luminous white body
        let r: number = COLORS.PETAL_WHITE.r;
        let g: number = COLORS.PETAL_WHITE.g;
        let b: number = COLORS.PETAL_WHITE.b;

        // 2) Soft blush pink wash along midrib vein, upper margins & tip
        const midribGlow = Math.exp(-Math.pow(v / 0.36, 2)) * smoothstep(0.14, 0.45, u) * (1 - 0.18 * u);
        const edgeBlush = smoothstep(0.45, 0.98, absV) * smoothstep(0.18, 0.6, u) * 0.52;
        const tipBlush = smoothstep(0.55, 0.99, u) * 0.46;
        const blushMask = clamp((midribGlow * (isInner ? 0.85 : 0.65) + edgeBlush + tipBlush) * blushStrength, 0, 1);

        r = lerp(r, COLORS.PETAL_BLUSH.r, blushMask * 0.72);
        g = lerp(g, COLORS.PETAL_BLUSH.g, blushMask * 0.78);
        b = lerp(b, COLORS.PETAL_BLUSH.b, blushMask * 0.65);

        // Richer rose vein spine
        const spineRose = Math.exp(-Math.pow(v / 0.11, 2)) * smoothstep(0.18, 0.55, u) * (1 - 0.25 * u) * blushStrength;
        r = lerp(r, COLORS.PETAL_MIDRIB_ROSE.r, spineRose * 0.48);
        g = lerp(g, COLORS.PETAL_MIDRIB_ROSE.g, spineRose * 0.52);
        b = lerp(b, COLORS.PETAL_MIDRIB_ROSE.b, spineRose * 0.42);

        // 3) Crisp bright white edge trim near very rim (classic Oriental lily signature look!)
        const rimWhite = smoothstep(0.84, 1.0, absV) * (1 - 0.35 * u);
        r = lerp(r, 1.0, rimWhite * 0.65);
        g = lerp(g, 0.98, rimWhite * 0.65);
        b = lerp(b, 0.97, rimWhite * 0.65);

        // 4) Luminous yellow-green throat star fading smoothly outward
        const throatStar = smoothstep(0.32, 0.0, u + absV * 0.14);
        const innerThroat = smoothstep(0.16, 0.0, u + absV * 0.06);
        r = lerp(r, COLORS.THROAT.r, throatStar * 0.82);
        g = lerp(g, COLORS.THROAT.g, throatStar * 0.88);
        b = lerp(b, COLORS.THROAT.b, throatStar * 0.85);
        r = lerp(r, COLORS.THROAT_INNER.r, innerThroat * 0.45);
        g = lerp(g, COLORS.THROAT_INNER.g, innerThroat * 0.45);
        b = lerp(b, COLORS.THROAT_INNER.b, innerThroat * 0.45);

        // Subtle longitudinal vein sheen
        const veinShade = Math.cos(v * Math.PI * 5.0) * 0.025 * (1 - u * 0.3);
        r = clamp(r + veinShade, 0, 1);
        g = clamp(g + veinShade, 0, 1);
        b = clamp(b + veinShade, 0, 1);

        // 5) Dark burgundy freckles/papillae clustered in inner half
        let fMask = 0;
        if (u > 0.11 && u < 0.67 && absV < 0.82) {
          for (let f = 0; f < freckleCount; f++) {
            const du = (u - fx[f]) * 1.15;
            const dv = (v - fy[f]) * 0.58;
            const d2 = du * du + dv * dv;
            const r2 = fr[f] * fr[f];
            if (d2 < r2) {
              const strength = 1 - d2 / r2;
              if (strength > fMask) fMask = strength;
            }
          }
        }
        const fBlend = smoothstep(0.1, 0.65, fMask);
        if (fBlend > 0.01) {
          r = lerp(r, COLORS.FRECKLE.r, fBlend * 0.92);
          g = lerp(g, COLORS.FRECKLE.g, fBlend * 0.94);
          b = lerp(b, COLORS.FRECKLE.b, fBlend * 0.92);
          // Slightly bump raised papilla along normal
          openPos[j3] += no[0] * fBlend * 0.006;
          openPos[j3 + 1] += no[1] * fBlend * 0.006;
          openPos[j3 + 2] += no[2] * fBlend * 0.006;
        }

        color[j3] = r;
        color[j3 + 1] = g;
        color[j3 + 2] = b;

        // Luminous silky ivory used before colour washes out from throat
        baseWhite[j3] = 0.95;
        baseWhite[j3 + 1] = 0.93;
        baseWhite[j3 + 2] = 0.91;

        // Satin waxy lily gloss (higher on inner face & edges)
        gloss[idx] = lerp(0.32, 0.62, smoothstep(0.2, 0.9, u)) * (fBlend > 0.4 ? 0.35 : 1.0);
        // Slightly larger points near center for solid plush petal fill
        size[idx] = absV > 0.88 ? 1.15 : 1.55;
        freckle[idx] = fBlend;

        spiralAngle[idx] = angle + (u - 0.5) * 1.4 + v * 2.1 + rng.range(-0.3, 0.3);
        spiralRadius[idx] = rng.range(0.55, 1.35);
        spiralDelay[idx] = clamp(u * 0.68 + absV * 0.16 + rng.range(0, 0.16), 0, 1);

        idx++;
      }
    }

    // Wireframe curves (base→tip): margins, midrib, and two inner guide ribs
    const vRibs = [-1.0, -0.52, 0.0, 0.52, 1.0];
    const wireOpen = vRibs.map((vf) => buildWirePolyline(isInner, tepalOpen, phaseWave, angle, vf, 34));
    const wireClosed = vRibs.map((vf) => buildWirePolyline(isInner, 0.12, phaseWave, angle, vf, 34));

    tepalList.push({
      count,
      isInner,
      angle,
      u: uArr,
      v: vArr,
      openPos,
      openNorm,
      closedPos,
      closedNorm,
      color,
      baseWhite,
      gloss,
      size,
      freckle,
      spiralAngle,
      spiralRadius,
      spiralDelay,
      wireOpen,
      wireClosed,
    });
  }

  // Build 6 curved stamens (filaments + rust-orange bilobed anthers)
  const stamenSegs = 22;
  const stamenRings = 4;
  const antherPts = 54;
  const totalStamenPts = 6 * (stamenSegs * stamenRings + antherPts);
  const sPos = new Float32Array(totalStamenPts * 3);
  const sNorm = new Float32Array(totalStamenPts * 3);
  const sColor = new Float32Array(totalStamenPts * 3);
  const sGloss = new Float32Array(totalStamenPts);
  const sSize = new Float32Array(totalStamenPts);
  const sU = new Float32Array(totalStamenPts);
  const sIsAnther = new Uint8Array(totalStamenPts);

  let sIdx = 0;
  for (let i = 0; i < 6; i++) {
    const ang = baseTwist + Math.PI / 6 + (i * Math.PI) / 3 + rng.range(-0.05, 0.05);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const len = rng.range(0.68, 0.78);
    const outReach = rng.range(0.32, 0.42);
    const p0: Vec3 = [ca * 0.032, 0.05, sa * 0.032];
    const p1: Vec3 = [ca * (outReach * 0.28), len * 0.42, sa * (outReach * 0.28)];
    const p2: Vec3 = [ca * (outReach * 0.76), len * 0.72, sa * (outReach * 0.76)];
    const p3: Vec3 = [ca * outReach, len * 0.96, sa * outReach];

    for (let iu = 0; iu < stamenSegs; iu++) {
      const u = iu / (stamenSegs - 1);
      const center = cubicBezier(p0, p1, p2, p3, u);
      const tangent = vNorm(cubicBezierDeriv(p0, p1, p2, p3, u));
      const side = vNorm(vCross(tangent, [0, 1, 0]));
      const upRef = vNorm(vCross(side, tangent));
      const rad = lerp(0.017, 0.010, u);

      const cr = lerp(COLORS.FILAMENT_BASE.r, COLORS.FILAMENT_TIP.r, smoothstep(0.0, 0.75, u));
      const cg = lerp(COLORS.FILAMENT_BASE.g, COLORS.FILAMENT_TIP.g, smoothstep(0.0, 0.75, u));
      const cb = lerp(COLORS.FILAMENT_BASE.b, COLORS.FILAMENT_TIP.b, smoothstep(0.0, 0.75, u));

      for (let ir = 0; ir < stamenRings; ir++) {
        const theta = (ir / stamenRings) * Math.PI * 2;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        const nx = side[0] * ct + upRef[0] * st;
        const ny = side[1] * ct + upRef[1] * st;
        const nz = side[2] * ct + upRef[2] * st;

        const j = sIdx * 3;
        sPos[j] = center[0] + nx * rad;
        sPos[j + 1] = center[1] + ny * rad;
        sPos[j + 2] = center[2] + nz * rad;
        sNorm[j] = nx;
        sNorm[j + 1] = ny;
        sNorm[j + 2] = nz;
        sColor[j] = cr;
        sColor[j + 1] = cg;
        sColor[j + 2] = cb;
        sGloss[sIdx] = 0.25;
        sSize[sIdx] = 1.25;
        sU[sIdx] = u * 0.85;
        sIsAnther[sIdx] = 0;
        sIdx++;
      }
    }

    // Plump versatile rust-orange anther perched transversely at filament tip
    const tip = p3;
    const tangentAxis = vNorm([-sa, rng.range(-0.3, 0.3), ca]);
    const ortho1 = vNorm([ca, 0.35, sa]);
    const ortho2 = vNorm(vCross(tangentAxis, ortho1));
    const aLen = 0.14;
    const aRad = 0.029;

    for (let ip = 0; ip < antherPts; ip++) {
      const s = rng.range(-1, 1);
      const phi = rng.range(0, Math.PI * 2);
      // Tapered bilobed capsule shape (slight pinch along middle groove)
      const cap = Math.sqrt(Math.max(0.05, 1 - s * s * 0.88));
      const lobe = 1.0 + 0.24 * Math.abs(Math.sin(phi));
      const rx = aRad * cap * lobe;
      const nx = ortho1[0] * Math.cos(phi) + ortho2[0] * Math.sin(phi);
      const ny = ortho1[1] * Math.cos(phi) + ortho2[1] * Math.sin(phi);
      const nz = ortho1[2] * Math.cos(phi) + ortho2[2] * Math.sin(phi);

      const j = sIdx * 3;
      sPos[j] = tip[0] + tangentAxis[0] * s * aLen + nx * rx;
      sPos[j + 1] = tip[1] + tangentAxis[1] * s * aLen + ny * rx;
      sPos[j + 2] = tip[2] + tangentAxis[2] * s * aLen + nz * rx;
      sNorm[j] = nx;
      sNorm[j + 1] = ny;
      sNorm[j + 2] = nz;

      // Rich dusty orange pollen edges over deep rust-orange core
      const pollen = rng.range(0, 1);
      sColor[j] = lerp(COLORS.ANTHER_BASE.r, COLORS.ANTHER_HIGHLIGHT.r, pollen);
      sColor[j + 1] = lerp(COLORS.ANTHER_BASE.g, COLORS.ANTHER_HIGHLIGHT.g, pollen);
      sColor[j + 2] = lerp(COLORS.ANTHER_BASE.b, COLORS.ANTHER_HIGHLIGHT.b, pollen);
      sGloss[sIdx] = 0.08;
      sSize[sIdx] = 1.5;
      sU[sIdx] = 1.0;
      sIsAnther[sIdx] = 1;
      sIdx++;
    }
  }

  // Central pistil (slightly taller style + three-lobed stigma)
  const pSegs = 26;
  const pRings = 5;
  const stigmaPts = 68;
  const totalPistilPts = pSegs * pRings + stigmaPts;
  const pPos = new Float32Array(totalPistilPts * 3);
  const pNorm = new Float32Array(totalPistilPts * 3);
  const pColor = new Float32Array(totalPistilPts * 3);
  const pGloss = new Float32Array(totalPistilPts);
  const pSize = new Float32Array(totalPistilPts);
  const pU = new Float32Array(totalPistilPts);
  const pIsAnther = new Uint8Array(totalPistilPts);

  let pIdx = 0;
  const driftAng = rng.range(0, Math.PI * 2);
  const p0: Vec3 = [0, 0.04, 0];
  const p1: Vec3 = [Math.cos(driftAng) * 0.02, 0.34, Math.sin(driftAng) * 0.02];
  const p2: Vec3 = [Math.cos(driftAng) * 0.07, 0.62, Math.sin(driftAng) * 0.07];
  const p3: Vec3 = [Math.cos(driftAng) * 0.12, 0.86, Math.sin(driftAng) * 0.12];

  for (let iu = 0; iu < pSegs; iu++) {
    const u = iu / (pSegs - 1);
    const center = cubicBezier(p0, p1, p2, p3, u);
    const rad = lerp(0.024, 0.017, u);
    const cr = lerp(COLORS.PISTIL_BASE.r, 0.90, smoothstep(0.2, 0.95, u));
    const cg = lerp(COLORS.PISTIL_BASE.g, 0.92, smoothstep(0.2, 0.95, u));
    const cb = lerp(COLORS.PISTIL_BASE.b, 0.72, smoothstep(0.2, 0.95, u));
    for (let ir = 0; ir < pRings; ir++) {
      const th = (ir / pRings) * Math.PI * 2;
      const nx = Math.cos(th);
      const nz = Math.sin(th);
      const j = pIdx * 3;
      pPos[j] = center[0] + nx * rad;
      pPos[j + 1] = center[1];
      pPos[j + 2] = center[2] + nz * rad;
      pNorm[j] = nx;
      pNorm[j + 1] = 0.2;
      pNorm[j + 2] = nz;
      pColor[j] = cr;
      pColor[j + 1] = cg;
      pColor[j + 2] = cb;
      pGloss[pIdx] = 0.3;
      pSize[pIdx] = 1.3;
      pU[pIdx] = u * 0.85;
      pIsAnther[pIdx] = 0;
      pIdx++;
    }
  }
  for (let ip = 0; ip < stigmaPts; ip++) {
    const lobeIdx = ip % 3;
    const lobeAng = (lobeIdx * Math.PI * 2) / 3 + driftAng;
    const lx = Math.cos(lobeAng) * 0.032;
    const lz = Math.sin(lobeAng) * 0.032;
    const rx = rng.range(-0.022, 0.022);
    const ry = rng.range(-0.015, 0.026);
    const rz = rng.range(-0.022, 0.022);
    const j = pIdx * 3;
    pPos[j] = p3[0] + lx + rx;
    pPos[j + 1] = p3[1] + 0.02 + ry;
    pPos[j + 2] = p3[2] + lz + rz;
    const n = vNorm([lx + rx, 0.65 + ry, lz + rz]);
    pNorm[j] = n[0];
    pNorm[j + 1] = n[1];
    pNorm[j + 2] = n[2];
    pColor[j] = lerp(COLORS.STIGMA.r, 0.94, rng.range(0, 0.4));
    pColor[j + 1] = lerp(COLORS.STIGMA.g, 0.72, rng.range(0, 0.4));
    pColor[j + 2] = lerp(COLORS.STIGMA.b, 0.64, rng.range(0, 0.4));
    pGloss[pIdx] = 0.2;
    pSize[pIdx] = 1.45;
    pU[pIdx] = 1.0;
    pIsAnther[pIdx] = 1;
    pIdx++;
  }

  // Receptacle / green calyx base connecting stem to flower
  const calyxCount = 48;
  const cPos = new Float32Array(calyxCount * 3);
  const cNorm = new Float32Array(calyxCount * 3);
  const cColor = new Float32Array(calyxCount * 3);
  for (let i = 0; i < calyxCount; i++) {
    const u = i / calyxCount;
    const th = (i * 2.39996) % (Math.PI * 2);
    const rad = lerp(0.036, 0.095, u);
    const y = lerp(-0.14, 0.06, u);
    const nx = Math.cos(th);
    const nz = Math.sin(th);
    const j = i * 3;
    cPos[j] = nx * rad;
    cPos[j + 1] = y;
    cPos[j + 2] = nz * rad;
    cNorm[j] = nx * 0.85;
    cNorm[j + 1] = -0.35;
    cNorm[j + 2] = nz * 0.85;
    cColor[j] = lerp(COLORS.STEM_LIGHT.r, COLORS.THROAT_INNER.r, u);
    cColor[j + 1] = lerp(COLORS.STEM_LIGHT.g, COLORS.THROAT_INNER.g, u);
    cColor[j + 2] = lerp(COLORS.STEM_LIGHT.b, COLORS.THROAT_INNER.b, u);
  }

  return {
    id,
    position,
    rotation,
    scale,
    openness,
    startTime,
    duration,
    tepalList,
    stamens: {
      count: totalStamenPts,
      pos: sPos,
      norm: sNorm,
      color: sColor,
      gloss: sGloss,
      size: sSize,
      u: sU,
      isAnther: sIsAnther,
    },
    pistil: {
      count: totalPistilPts,
      pos: pPos,
      norm: pNorm,
      color: pColor,
      gloss: pGloss,
      size: pSize,
      u: pU,
      isAnther: pIsAnther,
    },
    calyxPos: cPos,
    calyxNorm: cNorm,
    calyxColor: cColor,
  };
}

/** Build a closed fluted lily bud along a direction */
function buildBud(
  rng: SeededRandom,
  base: Vec3,
  dir: Vec3,
  scale: number
): StaticCloud {
  const rot = mat3FromUpDir(dir, rng.range(0, Math.PI * 2));
  const nu = 22;
  const nt = 30;
  const count = nu * nt;
  const pos = new Float32Array(count * 3);
  const norm = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const gloss = new Float32Array(count);
  const size = new Float32Array(count);
  const progress = new Float32Array(count);

  let idx = 0;
  const budLen = 0.88 * scale;
  for (let iu = 0; iu < nu; iu++) {
    const u = iu / (nu - 1);
    // Elongated teardrop bud with pointed tip
    const baseR = 0.19 * scale * Math.pow(Math.sin(Math.pow(u, 0.82) * Math.PI), 0.78);
    for (let it = 0; it < nt; it++) {
      const th = (it / nt) * Math.PI * 2;
      // 3 distinct fluted petal ridges
      const flute = 1.0 + 0.11 * Math.cos(th * 6 + u * 0.65);
      const r = Math.max(0.008, baseR * flute);
      const lp: Vec3 = [Math.cos(th) * r, u * budLen, Math.sin(th) * r];
      const ln = vNorm([Math.cos(th), (0.5 - u) * 0.9, Math.sin(th)]);

      const wp = vAdd(base, mat3MulVec(rot, lp));
      const wn = mat3MulVec(rot, ln);

      const j = idx * 3;
      pos[j] = wp[0];
      pos[j + 1] = wp[1];
      pos[j + 2] = wp[2];
      norm[j] = wn[0];
      norm[j + 1] = wn[1];
      norm[j + 2] = wn[2];

      // Lime-green base rising to creamy-ivory & soft blush pink tip
      const blush = smoothstep(0.32, 0.95, u);
      const tipPink = smoothstep(0.65, 1.0, u);
      let cr = lerp(0.55, 0.96, blush);
      let cg = lerp(0.75, 0.90, blush);
      let cb = lerp(0.34, 0.87, blush);
      cr = lerp(cr, COLORS.PETAL_BLUSH.r, tipPink * 0.65);
      cg = lerp(cg, COLORS.PETAL_BLUSH.g, tipPink * 0.72);
      cb = lerp(cb, COLORS.PETAL_BLUSH.b, tipPink * 0.62);

      color[j] = cr;
      color[j + 1] = cg;
      color[j + 2] = cb;
      gloss[idx] = 0.42;
      size[idx] = 1.45;
      progress[idx] = u;
      idx++;
    }
  }

  return { count, pos, norm, color, gloss, size, progress };
}

/** Merge an array of StaticClouds into a single contiguous typed-array cloud */
function mergeClouds(clouds: StaticCloud[]): StaticCloud {
  let total = 0;
  for (const c of clouds) total += c.count;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const color = new Float32Array(total * 3);
  const gloss = new Float32Array(total);
  const size = new Float32Array(total);
  const progress = new Float32Array(total);
  let off = 0;
  for (const c of clouds) {
    pos.set(c.pos, off * 3);
    norm.set(c.norm, off * 3);
    color.set(c.color, off * 3);
    gloss.set(c.gloss, off);
    size.set(c.size, off);
    progress.set(c.progress, off);
    off += c.count;
  }
  return { count: total, pos, norm, color, gloss, size, progress };
}

/** Build a curved tubular stem from p0 through waist p1/p2 to flower receptacle p3 */
function buildStem(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  radius: number,
  segs = 56,
  rings = 7
): StaticCloud {
  const count = segs * rings;
  const pos = new Float32Array(count * 3);
  const norm = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const gloss = new Float32Array(count);
  const size = new Float32Array(count);
  const progress = new Float32Array(count);

  let idx = 0;
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const c = cubicBezier(p0, p1, p2, p3, t);
    const tang = vNorm(cubicBezierDeriv(p0, p1, p2, p3, t));
    const ref: Vec3 = Math.abs(tang[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
    const side = vNorm(vCross(tang, ref));
    const ortho = vNorm(vCross(side, tang));
    const r = radius * lerp(1.08, 0.86, t);

    for (let j = 0; j < rings; j++) {
      const th = (j / rings) * Math.PI * 2;
      const nx = side[0] * Math.cos(th) + ortho[0] * Math.sin(th);
      const ny = side[1] * Math.cos(th) + ortho[1] * Math.sin(th);
      const nz = side[2] * Math.cos(th) + ortho[2] * Math.sin(th);
      const k = idx * 3;
      pos[k] = c[0] + nx * r;
      pos[k + 1] = c[1] + ny * r;
      pos[k + 2] = c[2] + nz * r;
      norm[k] = nx;
      norm[k + 1] = ny;
      norm[k + 2] = nz;
      const shade = 0.5 + 0.5 * Math.sin(th + t * 4);
      color[k] = lerp(COLORS.STEM_DARK.r, COLORS.STEM_LIGHT.r, t * 0.65 + shade * 0.25);
      color[k + 1] = lerp(COLORS.STEM_DARK.g, COLORS.STEM_LIGHT.g, t * 0.65 + shade * 0.25);
      color[k + 2] = lerp(COLORS.STEM_DARK.b, COLORS.STEM_LIGHT.b, t * 0.65 + shade * 0.25);
      gloss[idx] = 0.34;
      size[idx] = 1.45;
      progress[idx] = t;
      idx++;
    }
  }
  return { count, pos, norm, color, gloss, size, progress };
}

/** Build a long curving lance-shaped lily leaf arching gracefully from a stem node */
function buildLeaf(
  origin: Vec3,
  dirAzimuth: number,
  tiltUp: number,
  length: number,
  maxWidth: number,
  archDrop: number,
  twist: number,
  birthProgress: number
): StaticCloud {
  const nu = 26;
  const nv = 9;
  const count = nu * nv;
  const pos = new Float32Array(count * 3);
  const norm = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const gloss = new Float32Array(count);
  const size = new Float32Array(count);
  const progress = new Float32Array(count);

  const ca = Math.cos(dirAzimuth);
  const sa = Math.sin(dirAzimuth);

  let idx = 0;
  for (let iu = 0; iu < nu; iu++) {
    const u = iu / (nu - 1);
    const width = maxWidth * Math.sin(Math.pow(u, 0.72) * Math.PI);
    const fwd = u * length * Math.cos(tiltUp - u * archDrop * 0.5);
    const up = u * length * Math.sin(tiltUp) - archDrop * length * u * u * 0.58;
    const tw = twist * u;
    const ctw = Math.cos(tw);
    const stw = Math.sin(tw);

    for (let iv = 0; iv < nv; iv++) {
      const v = (iv / (nv - 1)) * 2 - 1;
      const lat = v * width;
      // Classic gentle V-fold crease along leaf midrib
      const crease = 0.042 * Math.abs(v) * (1 - u * 0.45);
      const localLat = lat * ctw - crease * stw;
      const localUp = crease * ctw + lat * stw;

      const x = origin[0] + fwd * ca - localLat * sa;
      const y = origin[1] + up + localUp;
      const z = origin[2] + fwd * sa + localLat * ca;

      const nx0 = -v * 0.45;
      const ny0 = 0.9;
      const nz0 = 0.35 * u;
      const wn = vNorm([
        nx0 * (-sa) + nz0 * ca,
        ny0,
        nx0 * ca + nz0 * sa,
      ]);

      const k = idx * 3;
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
      norm[k] = wn[0];
      norm[k + 1] = wn[1];
      norm[k + 2] = wn[2];

      const shade = smoothstep(0, 0.8, u) * 0.55 + Math.abs(v) * 0.25;
      color[k] = lerp(COLORS.LEAF_DARK.r, COLORS.LEAF_LIGHT.r, shade);
      color[k + 1] = lerp(COLORS.LEAF_DARK.g, COLORS.LEAF_LIGHT.g, shade);
      color[k + 2] = lerp(COLORS.LEAF_DARK.b, COLORS.LEAF_LIGHT.b, shade);
      gloss[idx] = 0.56;
      size[idx] = 1.4;
      progress[idx] = clamp(birthProgress + u * 0.36, 0, 1);
      idx++;
    }
  }
  return { count, pos, norm, color, gloss, size, progress };
}

/**
 * Build the sculpted golden satin bow:
 * 1) Wrapped waist collar around the gathered stems
 * 2) Two plump folded satin loops (left & right)
 * 3) Front knot cushion
 * 4) Two gracefully curving S-shaped ribbon tails
 */
function buildGoldenBow(tiePoint: Vec3): StaticCloud {
  const clouds: StaticCloud[] = [];
  const goldColor = (u: number, v: number, sheenBoost = 0): [number, number, number] => {
    const edge = smoothstep(0.65, 1.0, Math.abs(v));
    const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 3.0 + v * 0.8);
    const t = clamp(wave * 0.65 + (1 - edge) * 0.25 + sheenBoost, 0, 1);
    return [
      lerp(COLORS.GOLD_DEEP.r, COLORS.GOLD_SHINE.r, t * 0.88),
      lerp(COLORS.GOLD_DEEP.g, COLORS.GOLD_SHINE.g, t * 0.85),
      lerp(COLORS.GOLD_DEEP.b, COLORS.GOLD_SHINE.b, t * 0.72),
    ];
  };

  // 1) Waist collar wrapping around stems (progress 0.0 -> 0.34)
  {
    const nu = 76;
    const nv = 12;
    const count = nu * nv;
    const pos = new Float32Array(count * 3);
    const norm = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const gloss = new Float32Array(count);
    const size = new Float32Array(count);
    const progress = new Float32Array(count);
    let idx = 0;
    for (let iu = 0; iu < nu; iu++) {
      const u = iu / (nu - 1);
      // 1.5 wraps smoothly spiraling around waist
      const th = -Math.PI * 0.4 + u * Math.PI * 2.2;
      const rad = 0.35 + 0.02 * Math.sin(th * 2);
      const yOff = (u - 0.5) * 0.07;
      for (let iv = 0; iv < nv; iv++) {
        const v = (iv / (nv - 1)) * 2 - 1;
        const r = rad + 0.015 * Math.cos(v * Math.PI * 0.5);
        const y = tiePoint[1] + yOff + v * 0.14;
        const x = tiePoint[0] + Math.sin(th) * r;
        const z = tiePoint[2] + Math.cos(th) * r;
        const k = idx * 3;
        pos[k] = x;
        pos[k + 1] = y;
        pos[k + 2] = z;
        const n = vNorm([Math.sin(th), v * 0.18, Math.cos(th)]);
        norm[k] = n[0];
        norm[k + 1] = n[1];
        norm[k + 2] = n[2];
        const col = goldColor(u, v, 0.1);
        color[k] = col[0];
        color[k + 1] = col[1];
        color[k + 2] = col[2];
        gloss[idx] = 0.88;
        size[idx] = 1.45;
        progress[idx] = u * 0.35;
        idx++;
      }
    }
    clouds.push({ count, pos, norm, color, gloss, size, progress });
  }

  // 2) Two plump folded satin bow loops (progress 0.35 -> 0.72)
  for (const side of [-1, 1]) {
    const nu = 54;
    const nv = 12;
    const count = nu * nv;
    const pos = new Float32Array(count * 3);
    const norm = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const gloss = new Float32Array(count);
    const size = new Float32Array(count);
    const progress = new Float32Array(count);
    let idx = 0;

    for (let iu = 0; iu < nu; iu++) {
      const u = iu / (nu - 1);
      const t = u * Math.PI * 2;
      // Full teardrop satin loop profile extending left/right in front of knot
      const reach = 0.78;
      const sx = side * (0.08 + reach * Math.pow(Math.sin(t * 0.5), 0.78));
      const sy = 0.24 * Math.sin(t) + 0.08 * Math.sin(t * 0.5);
      const sz = 0.38 + 0.19 * Math.sin(t * 0.5) - 0.09 * Math.cos(t);
      const ribbonW = 0.135 * (0.45 + 0.55 * Math.sin(t * 0.5));

      for (let iv = 0; iv < nv; iv++) {
        const v = (iv / (nv - 1)) * 2 - 1;
        const x = tiePoint[0] + sx;
        const y = tiePoint[1] + sy + v * ribbonW;
        const z = tiePoint[2] + sz + 0.045 * Math.cos(v * Math.PI * 0.5);
        const k = idx * 3;
        pos[k] = x;
        pos[k + 1] = y;
        pos[k + 2] = z;
        const n = vNorm([side * 0.45 * Math.cos(t * 0.5), v * 0.42 + 0.3 * Math.sin(t), 0.85]);
        norm[k] = n[0];
        norm[k + 1] = n[1];
        norm[k + 2] = n[2];
        const col = goldColor(u * 1.4, v, 0.22);
        color[k] = col[0];
        color[k + 1] = col[1];
        color[k + 2] = col[2];
        gloss[idx] = 0.92;
        size[idx] = 1.4;
        progress[idx] = 0.35 + u * 0.37;
        idx++;
      }
    }
    clouds.push({ count, pos, norm, color, gloss, size, progress });
  }

  // 3) Plump front knot cushion (progress 0.62 -> 0.78)
  {
    const nu = 16;
    const nv = 12;
    const count = nu * nv;
    const pos = new Float32Array(count * 3);
    const norm = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const gloss = new Float32Array(count);
    const size = new Float32Array(count);
    const progress = new Float32Array(count);
    let idx = 0;
    for (let iu = 0; iu < nu; iu++) {
      const u = iu / (nu - 1);
      const a = (u * 2 - 1) * 1.3;
      for (let iv = 0; iv < nv; iv++) {
        const v = (iv / (nv - 1)) * 2 - 1;
        const x = tiePoint[0] + Math.sin(a) * 0.14;
        const y = tiePoint[1] + v * 0.145;
        const z = tiePoint[2] + 0.36 + Math.cos(a) * 0.12 + 0.03 * Math.cos(v * Math.PI * 0.5);
        const k = idx * 3;
        pos[k] = x;
        pos[k + 1] = y;
        pos[k + 2] = z;
        const n = vNorm([Math.sin(a) * 0.7, v * 0.35, Math.cos(a)]);
        norm[k] = n[0];
        norm[k + 1] = n[1];
        norm[k + 2] = n[2];
        const col = goldColor(u, v, 0.25);
        color[k] = col[0];
        color[k + 1] = col[1];
        color[k + 2] = col[2];
        gloss[idx] = 0.95;
        size[idx] = 1.5;
        progress[idx] = 0.60 + u * 0.18;
        idx++;
      }
    }
    clouds.push({ count, pos, norm, color, gloss, size, progress });
  }

  // 4) Two gracefully rippling S-curved satin tails with V-notched ends (progress 0.70 -> 1.0)
  for (const side of [-1, 1]) {
    const nu = 44;
    const nv = 10;
    const count = nu * nv;
    const pos = new Float32Array(count * 3);
    const norm = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const gloss = new Float32Array(count);
    const size = new Float32Array(count);
    const progress = new Float32Array(count);
    let idx = 0;
    const tailLen = side === -1 ? 1.45 : 1.32;
    for (let iu = 0; iu < nu; iu++) {
      const u = iu / (nu - 1);
      const sx = side * (0.09 + 0.52 * u + 0.16 * Math.sin(u * Math.PI * 1.9));
      const sy = -0.05 - tailLen * u;
      const sz = 0.39 + 0.12 * Math.sin(u * Math.PI * 1.7 + (side > 0 ? 0.5 : 0));
      const w = lerp(0.115, 0.145, u);
      for (let iv = 0; iv < nv; iv++) {
        const v = (iv / (nv - 1)) * 2 - 1;
        // Subtle ribbon swallowtail notch at tip
        const notchCut = u > 0.88 && Math.abs(v) < (u - 0.88) * 7.5 ? 0.08 * (u - 0.88) * 8 : 0;
        const x = tiePoint[0] + sx + v * w * 0.9;
        const y = tiePoint[1] + sy + notchCut;
        const z = tiePoint[2] + sz + v * 0.035;
        const k = idx * 3;
        pos[k] = x;
        pos[k + 1] = y;
        pos[k + 2] = z;
        const n = vNorm([side * 0.25 + 0.15 * Math.cos(u * 5), 0.15, 0.92]);
        norm[k] = n[0];
        norm[k + 1] = n[1];
        norm[k + 2] = n[2];
        const col = goldColor(u, v, 0.12);
        color[k] = col[0];
        color[k + 1] = col[1];
        color[k + 2] = col[2];
        gloss[idx] = 0.9;
        size[idx] = 1.4;
        progress[idx] = 0.70 + u * 0.30;
        idx++;
      }
    }
    clouds.push({ count, pos, norm, color, gloss, size, progress });
  }

  return mergeClouds(clouds);
}

/** Build a small detached floating petal used in the 17-19s lift-off phase */
function buildFloatingPetal(rng: SeededRandom, origin: Vec3): FloatingPetal {
  const nu = 10;
  const nv = 6;
  const count = nu * nv;
  const localPos = new Float32Array(count * 3);
  const localNorm = new Float32Array(count * 3);
  const isPink = rng.next() > 0.35;
  const color: [number, number, number] = isPink
    ? [lerp(0.92, 0.99, rng.next()), lerp(0.62, 0.86, rng.next()), lerp(0.72, 0.9, rng.next())]
    : [0.99, 0.96, 0.92];

  let idx = 0;
  for (let iu = 0; iu < nu; iu++) {
    const u = iu / (nu - 1);
    const w = 0.13 * Math.sin(u * Math.PI);
    for (let iv = 0; iv < nv; iv++) {
      const v = (iv / (nv - 1)) * 2 - 1;
      const k = idx * 3;
      localPos[k] = v * w;
      localPos[k + 1] = (u - 0.5) * 0.36;
      localPos[k + 2] = 0.045 * (v * v) + 0.05 * Math.sin(u * Math.PI);
      const n = vNorm([-v * 0.35, 0.1, 1]);
      localNorm[k] = n[0];
      localNorm[k + 1] = n[1];
      localNorm[k + 2] = n[2];
      idx++;
    }
  }
  return {
    origin,
    vel: [rng.range(-0.35, 0.35), rng.range(0.45, 0.95), rng.range(-0.22, 0.28)],
    spinAxis: vNorm([rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]),
    spinSpeed: rng.range(0.9, 2.4),
    phase: rng.range(0, Math.PI * 2),
    scale: rng.range(0.55, 1.05),
    color,
    localPos,
    localNorm,
    count,
  };
}

/**
 * Sample 3D particle target coordinates forming `message` and `name` using an offscreen Canvas2D mask.
 * Pure procedural typography — no external image assets!
 */
export function sampleTextTargets(
  message: string,
  name: string,
  maxPoints: number,
  seed: number
): Vec3[] {
  const rng = new SeededRandom(seed + 911);
  if (typeof document === 'undefined') {
    return [];
  }
  const cw = 680;
  const ch = 260;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cw, ch);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const msg = message.trim() || 'happy birthday';
  const nm = name.trim();

  // Fit font size dynamically so text stays crisp, bold & readable on phone
  if (!nm) {
    const msgFontSize = Math.min(96, Math.floor(600 / Math.max(8, msg.length * 0.50)));
    ctx.font = `italic 600 ${msgFontSize}px "Cormorant Garamond", Georgia, serif`;
    ctx.fillText(msg, cw / 2, ch * 0.52);
  } else {
    const msgFontSize = Math.min(82, Math.floor(540 / Math.max(8, msg.length * 0.56)));
    const nameFontSize = Math.min(110, Math.floor(540 / Math.max(5, nm.length * 0.58)));

    ctx.font = `italic 500 ${msgFontSize}px "Cormorant Garamond", Georgia, serif`;
    ctx.fillText(msg, cw / 2, ch * 0.31);

    ctx.font = `600 ${nameFontSize}px "Cormorant Garamond", Georgia, serif`;
    ctx.fillText(nm, cw / 2, ch * 0.72);
  }

  const img = ctx.getImageData(0, 0, cw, ch).data;
  const candidates: Vec3[] = [];
  const step = nm ? 3 : 2;
  for (let y = 0; y < ch; y += step) {
    for (let x = 0; x < cw; x += step) {
      const a = img[(y * cw + x) * 4];
      if (a > 110) {
        // World coords centered high above scaled-down bouquet
        const wx = ((x - cw / 2) / cw) * 4.55;
        const wy = 2.08 + ((ch / 2 - y) / ch) * 1.72;
        const wz = rng.range(-0.06, 0.06);
        candidates.push([wx, wy, wz]);
      }
    }
  }

  // Deterministic shuffle & cap to maxPoints for crisp legibility + fast rendering
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }
  return candidates.slice(0, maxPoints);
}

/**
 * Assemble the complete deterministic bouquet scene for a given SEED, MESSAGE, and NAME.
 */
export function buildBouquetScene(
  seed: number,
  message: string,
  name: string
): BouquetScene {
  const rng = new SeededRandom(seed);
  const tiePoint: Vec3 = [0, -0.78, 0];

  // Dedicated hero single lily for Steps 1 & 2 (extra lush resolution!)
  const heroRot = mat3FromUpDir([0.08, 0.76, 0.64], 0.16);
  const heroLily = buildLily(
    new SeededRandom(seed + 101),
    99,
    [0, -0.15, 0],
    heroRot,
    1.78,
    0.92,
    0.0,
    7.0,
    38,
    23,
    1.05
  );

  // Bouquet composition: 7 open lilies in a balanced lush dome facing slightly toward the viewer
  const lilySpecs: { pos: Vec3; dir: Vec3; scale: number; open: number; blush: number; start: number }[] = [
    // Center crown hero lily
    { pos: [0.02, 1.38, 0.34], dir: [0.04, 0.62, 0.78], scale: 0.94, open: 0.95, blush: 1.05, start: 7.0 },
    // Upper left & right flankers
    { pos: [-1.02, 1.06, 0.16], dir: [-0.52, 0.48, 0.70], scale: 0.86, open: 0.88, blush: 0.92, start: 7.75 },
    { pos: [1.04, 1.02, 0.14], dir: [0.54, 0.46, 0.70], scale: 0.85, open: 0.90, blush: 1.1, start: 8.45 },
    // Mid-lower front triad
    { pos: [-0.58, 0.38, 0.62], dir: [-0.28, 0.28, 0.92], scale: 0.88, open: 0.94, blush: 0.85, start: 9.15 },
    { pos: [0.60, 0.42, 0.64], dir: [0.30, 0.28, 0.91], scale: 0.84, open: 0.86, blush: 1.0, start: 9.85 },
    // Outer upper back-fill lilies adding rich depth
    { pos: [-0.56, 1.78, -0.36], dir: [-0.30, 0.84, 0.44], scale: 0.80, open: 0.82, blush: 0.75, start: 10.55 },
    { pos: [0.62, 1.74, -0.38], dir: [0.34, 0.82, 0.45], scale: 0.82, open: 0.85, blush: 0.95, start: 11.2 },
  ];

  const lilies: LilyModel[] = [];
  const stemClouds: StaticCloud[] = [];

  for (let i = 0; i < lilySpecs.length; i++) {
    const sp = lilySpecs[i];
    const jitterPos: Vec3 = [
      sp.pos[0] + rng.range(-0.07, 0.07),
      sp.pos[1] + rng.range(-0.06, 0.06),
      sp.pos[2] + rng.range(-0.05, 0.05),
    ];
    const jitterDir = vNorm([
      sp.dir[0] + rng.range(-0.06, 0.06),
      sp.dir[1] + rng.range(-0.05, 0.05),
      sp.dir[2] + rng.range(-0.05, 0.05),
    ]);
    const rot = mat3FromUpDir(jitterDir, rng.range(-0.35, 0.35));
    lilies.push(
      buildLily(
        rng,
        i,
        jitterPos,
        rot,
        sp.scale * rng.range(0.95, 1.05),
        sp.open,
        sp.start,
        2.7,
        24,
        16,
        sp.blush
      )
    );

    // Stem fanning downward through the golden ribbon tie point
    const spreadX = -jitterPos[0] * 0.42;
    const spreadZ = -jitterPos[2] * 0.32;
    const base: Vec3 = [
      tiePoint[0] + spreadX + rng.range(-0.06, 0.06),
      -2.32 + rng.range(-0.1, 0.1),
      tiePoint[2] + spreadZ + rng.range(-0.06, 0.06),
    ];
    const p1: Vec3 = [
      tiePoint[0] + spreadX * 0.2 + rng.range(-0.06, 0.06),
      tiePoint[1] - 0.15,
      tiePoint[2] + spreadZ * 0.18,
    ];
    const p2: Vec3 = [
      jitterPos[0] * 0.46,
      lerp(tiePoint[1], jitterPos[1], 0.56),
      jitterPos[2] * 0.42,
    ];
    stemClouds.push(buildStem(base, p1, p2, jitterPos, 0.044));
  }

  // 2 tall graceful lily buds rising elegantly from the bouquet crown
  const budSpecs: { pos: Vec3; dir: Vec3; scale: number; start: number }[] = [
    { pos: [-0.08, 2.02, -0.05], dir: [-0.14, 0.96, 0.22], scale: 0.92, start: 5.0 },
    { pos: [1.32, 1.54, -0.14], dir: [0.58, 0.78, 0.22], scale: 0.84, start: 5.55 },
  ];
  const buds: StaticCloud[] = [];
  const budTransforms: { startTime: number; center: Vec3; axis: Vec3 }[] = [];
  for (const bs of budSpecs) {
    const bud = buildBud(rng, bs.pos, bs.dir, bs.scale);
    buds.push(bud);
    budTransforms.push({ startTime: bs.start, center: bs.pos, axis: bs.dir });
    const spreadX = -bs.pos[0] * 0.34;
    const base: Vec3 = [spreadX, -2.35, rng.range(-0.1, 0.1)];
    const p1: Vec3 = [spreadX * 0.2, tiePoint[1] - 0.1, 0];
    const p2: Vec3 = [bs.pos[0] * 0.42, lerp(tiePoint[1], bs.pos[1], 0.6), bs.pos[2] * 0.4];
    stemClouds.push(buildStem(base, p1, p2, bs.pos, 0.036));
  }

  // Lush radiating lance-shaped leaves framing the bouquet
  const leafClouds: StaticCloud[] = [];
  const leafCount = 13;
  for (let i = 0; i < leafCount; i++) {
    const az = (i / leafCount) * Math.PI * 2 + rng.range(-0.22, 0.22);
    const tier = i % 3;
    const originY = tier === 0 ? -0.45 : tier === 1 ? -0.18 : 0.12;
    const origin: Vec3 = [Math.cos(az) * 0.22, originY, Math.sin(az) * 0.22];
    const length = rng.range(1.32, 1.92);
    const width = rng.range(0.16, 0.24);
    const tilt = lerp(0.55, 1.05, tier / 2) + rng.range(-0.14, 0.14);
    const arch = rng.range(0.55, 0.95);
    leafClouds.push(buildLeaf(origin, az, tilt, length, width, arch, rng.range(-0.4, 0.4), rng.range(0.28, 0.64)));
  }

  const ribbon = buildGoldenBow(tiePoint);

  // Floating loose petals lifting gently off during 17-19s
  const floatingPetals: FloatingPetal[] = [];
  for (let i = 0; i < 20; i++) {
    const src = lilies[i % lilies.length].position;
    floatingPetals.push(
      buildFloatingPetal(rng, [
        src[0] + rng.range(-0.55, 0.55),
        src[1] + rng.range(-0.15, 0.45),
        src[2] + rng.range(-0.35, 0.4),
      ])
    );
  }

  // Sparkle particles: text-target sparkles + ambient golden shimmer sparkles
  const textTargets = sampleTextTargets(message, name, 1350, seed);
  const sparkles: SparkleParticle[] = [];
  for (let i = 0; i < textTargets.length; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const rad = rng.range(0.45, 1.85);
    const orig: Vec3 = [
      Math.cos(ang) * rad,
      rng.range(-0.3, 1.85),
      Math.sin(ang) * rad * 0.6,
    ];
    sparkles.push({
      origin: orig,
      driftVel: [rng.range(-0.18, 0.18), rng.range(0.28, 0.72), rng.range(-0.15, 0.15)],
      target: textTargets[i],
      phase: rng.range(0, Math.PI * 2),
      delay: rng.range(0, 0.68),
      size: rng.range(1.2, 2.0),
      color: rng.next() > 0.35
        ? [COLORS.SPARKLE_GOLD.r, COLORS.SPARKLE_GOLD.g, COLORS.SPARKLE_GOLD.b]
        : [COLORS.SPARKLE_WARM.r, COLORS.SPARKLE_WARM.g, COLORS.SPARKLE_WARM.b],
      isText: true,
    });
  }

  // Extra ambient gold shimmer dust drifting softly around bouquet
  for (let i = 0; i < 160; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const rad = rng.range(0.7, 2.55);
    sparkles.push({
      origin: [Math.cos(ang) * rad, rng.range(-1.8, 2.4), Math.sin(ang) * rad * 0.7],
      driftVel: [rng.range(-0.08, 0.08), rng.range(0.18, 0.45), rng.range(-0.08, 0.08)],
      target: [Math.cos(ang) * rad * 1.1, rng.range(-1.2, 3.3), Math.sin(ang) * rad * 0.6],
      phase: rng.range(0, Math.PI * 2),
      delay: rng.range(0, 0.9),
      size: rng.range(0.95, 1.5),
      color: [COLORS.SPARKLE_GOLD.r, COLORS.SPARKLE_GOLD.g, COLORS.SPARKLE_GOLD.b],
      isText: false,
    });
  }

  return {
    seed,
    lilies,
    heroLily,
    buds,
    budTransforms,
    stems: mergeClouds(stemClouds),
    leaves: mergeClouds(leafClouds),
    ribbon,
    floatingPetals,
    sparkles,
    tiePoint,
  };
}
