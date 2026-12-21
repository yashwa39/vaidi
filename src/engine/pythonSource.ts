import { Config } from './config';

export interface CodeLine {
  num: number;
  text: string;
  section: 'config' | 'stems' | 'ribbon' | 'buds' | 'lily' | 'turn' | 'petals' | 'text' | 'hold';
}

export function buildPythonLines(cfg: Config): CodeLine[] {
  const nameTrim = cfg.name.trim();
  const nameEsc = nameTrim.replace(/"/g, '\\"');
  const msgEsc = cfg.message.replace(/"/g, '\\"') || 'happy birthday';
  const sigEsc = cfg.signature.replace(/"/g, '\\"') || 'vadubada<3';

  const raw: { text: string; section: CodeLine['section'] }[] = [
    { text: '# config.py — botanical bouquet constants', section: 'config' },
    { text: `MESSAGE = "${msgEsc}"`, section: 'config' },
    ...(nameTrim ? [{ text: `NAME = "${nameEsc}"`, section: 'config' as const }] : []),
    { text: `SIGNATURE = "${sigEsc}"`, section: 'config' },
    { text: `SEED = ${cfg.seed}`, section: 'config' },
    { text: 'SIZE, FPS, DURATION = (1080, 1920), 30, 24.0', section: 'config' },
    { text: '', section: 'stems' },
    { text: '# geometry.py — stems & lance leaves (0–3s)', section: 'stems' },
    { text: 'def build_stem(p0, p1, p2, p3, radius=0.044):', section: 'stems' },
    { text: '    t = np.linspace(0.0, 1.0, 56)', section: 'stems' },
    { text: '    curve = cubic_bezier(p0, p1, p2, p3, t)', section: 'stems' },
    { text: '    return extrude_tube(curve, radius * (1.08 - 0.22 * t))', section: 'stems' },
    { text: '', section: 'stems' },
    { text: 'def build_leaf(origin, azimuth, length, arch):', section: 'stems' },
    { text: '    w = max_w * np.sin(np.power(u, 0.72) * np.pi)', section: 'stems' },
    { text: '    crease = 0.042 * np.abs(v) * (1.0 - 0.45 * u)', section: 'stems' },
    { text: '    return shade_waxy(x, y - arch * u**2, z, gloss=0.56)', section: 'stems' },
    { text: '', section: 'ribbon' },
    { text: '# geometry.py — golden satin bow (3–5s)', section: 'ribbon' },
    { text: 'def build_golden_bow(tie_point):', section: 'ribbon' },
    { text: '    collar = wrap_helix(tie_point, turns=1.1, r=0.35)', section: 'ribbon' },
    { text: '    loops = [satin_loop(side, reach=0.78) for side in (-1, 1)]', section: 'ribbon' },
    { text: '    knot = cushion_knot(tie_point, gloss=0.95)', section: 'ribbon' },
    { text: '    tails = [swallowtail(s, wave=1.9) for s in (-1, 1)]', section: 'ribbon' },
    { text: '    return merge_clouds(collar, *loops, knot, *tails)', section: 'ribbon' },
    { text: '', section: 'buds' },
    { text: '# geometry.py — fluted lily buds (5–7s)', section: 'buds' },
    { text: 'def build_lily_bud(base, axis, scale):', section: 'buds' },
    { text: '    r = 0.19 * scale * np.sin(u**0.82 * np.pi)**0.78', section: 'buds' },
    { text: '    flute = 1.0 + 0.11 * np.cos(6 * theta + 0.65 * u)', section: 'buds' },
    { text: '    color = lerp(THROAT_GREEN, PETAL_BLUSH, smoothstep(0.3, 0.95, u))', section: 'buds' },
    { text: '    return cloud(r * flute, color, gloss=0.42)', section: 'buds' },
    { text: '', section: 'lily' },
    { text: '# geometry.py — 7 oriental lilies (7–14s)', section: 'lily' },
    { text: 'def eval_tepal(u, v, is_inner, openness):', section: 'lily' },
    { text: '    w = (0.345 if is_inner else 0.255) * profile(u)', section: 'lily' },
    { text: '    cup = lerp(0.115, 0.032, smoothstep(0.1, 0.75, u)) * v**2', section: 'lily' },
    { text: '    midrib = 0.024 * np.exp(-(v / 0.11)**2) * (1 - 0.55 * u)', section: 'lily' },
    { text: '    wave = amp * abs(v)**1.85 * np.sin(13.5 * u + phase)', section: 'lily' },
    { text: '    recurve = -0.44 * openness * max(0, u - 0.44)**2.05', section: 'lily' },
    { text: '    return rotate_y(radial, height + recurve, v * w)', section: 'lily' },
    { text: '', section: 'lily' },
    { text: 'def paint_tepal(u, v, rng):', section: 'lily' },
    { text: '    col = lerp(WHITE, BLUSH, midrib_mask + edge_blush)', section: 'lily' },
    { text: '    col = lerp(col, THROAT_YELLOW_GREEN, throat_star(u, v))', section: 'lily' },
    { text: '    col = add_freckles(col, FRECKLE_DARK, u < 0.65)', section: 'lily' },
    { text: '    return col, build_stamens(6, ANTHER_RUST), pistil()', section: 'lily' },
    { text: '', section: 'turn' },
    { text: '# render.py — camera orbit & warm light sweep (14–17s)', section: 'turn' },
    { text: 'yaw = np.sin(smoothstep(14, 17, t) * 2 * np.pi) * 0.34', section: 'turn' },
    { text: 'light = normalize(np.sin(sweep) * 0.78, 0.56, np.cos(sweep))', section: 'turn' },
    { text: 'spec = np.maximum(0, dot(N, H)) ** (14 + gloss * 48)', section: 'turn' },
    { text: 'frame = soft_bloom(zbuffer_render(cloud, yaw, light))', section: 'turn' },
    { text: '', section: 'petals' },
    { text: '# animation.py — petals & gold sparkles (17–19s)', section: 'petals' },
    { text: 'for petal in loose_petals:', section: 'petals' },
    { text: '    petal.pos += petal.vel * dt + curl_drift(t, petal.phase)', section: 'petals' },
    { text: '    petal.rot = spin(petal.axis, dt * petal.speed)', section: 'petals' },
    { text: 'sparkles = emit_gold_dust(bouquet, count=1510, seed=SEED)', section: 'petals' },
    { text: '', section: 'text' },
    { text: '# text.py — gather sparkles into wish (19–22s)', section: 'text' },
    { text: 'targets = sample_glyphs(MESSAGE, NAME, font="Cormorant")', section: 'text' },
    { text: 'bouquet.scale = lerp(1.0, 0.72, smootherstep(19, 21.3, t))', section: 'text' },
    { text: 'g = smootherstep(delay, delay + 0.65, gather_t)', section: 'text' },
    { text: 'pos = spiral_lerp(sparkle.origin, targets, g)', section: 'text' },
    { text: '', section: 'hold' },
    { text: '# main.py — shimmer, hold & fade (22–24s)', section: 'hold' },
    { text: 'shimmer = 0.85 + 0.25 * np.sin(6.5 * t + targets.x * 3.0)', section: 'hold' },
    { text: 'export_mp4("lily_birthday.mp4", frames, fps=FPS)', section: 'hold' },
  ];

  return raw.map((item, i) => ({
    num: i + 1,
    text: item.text,
    section: item.section,
  }));
}

export function buildDownloadablePythonScript(cfg: Config): string {
  const lines = buildPythonLines(cfg);
  return (
    `"""\nLily Birthday Bouquet — Generated Configuration\nNAME = "${cfg.name}"\nMESSAGE = "${cfg.message}"\nSIGNATURE = "${cfg.signature}"\nSEED = ${cfg.seed}\n"""\n\n` +
    lines.map((l) => l.text).join('\n') +
    '\n'
  );
}
