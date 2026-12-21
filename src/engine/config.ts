export interface PaletteColor {
  r: number;
  g: number;
  b: number;
}

export interface Config {
  name: string;
  message: string;
  signature: string;
  seed: number;
}

export const DEFAULT_CONFIG: Config = {
  name: '',
  message: 'happy birthday',
  signature: 'vadubada<3',
  seed: 7,
};

export const TIMELINE = {
  DURATION: 24.0,
  STEMS_START: 0.0,
  STEMS_END: 3.0,
  RIBBON_START: 3.0,
  RIBBON_END: 5.0,
  BUDS_START: 5.0,
  BUDS_END: 7.0,
  LILIES_START: 7.0,
  LILIES_END: 14.0,
  TURN_START: 14.0,
  TURN_END: 17.0,
  PETALS_START: 17.0,
  PETALS_END: 19.0,
  TEXT_START: 19.0,
  TEXT_END: 22.0,
  HOLD_START: 22.0,
  HOLD_END: 24.0,
} as const;

export const COLORS = {
  BG: { r: 0.015, g: 0.015, b: 0.022 },
  THROAT: { r: 0.72, g: 0.84, b: 0.34 },
  THROAT_INNER: { r: 0.56, g: 0.72, b: 0.25 },
  PETAL_WHITE: { r: 0.99, g: 0.97, b: 0.95 },
  PETAL_BLUSH: { r: 0.94, g: 0.58, b: 0.69 },
  PETAL_EDGE_PINK: { r: 0.98, g: 0.78, b: 0.85 },
  PETAL_MIDRIB_ROSE: { r: 0.86, g: 0.39, b: 0.55 },
  FRECKLE: { r: 0.39, g: 0.09, b: 0.19 },
  FRECKLE_SOFT: { r: 0.58, g: 0.18, b: 0.29 },
  FILAMENT_BASE: { r: 0.78, g: 0.86, b: 0.55 },
  FILAMENT_TIP: { r: 0.96, g: 0.87, b: 0.85 },
  ANTHER_BASE: { r: 0.74, g: 0.28, b: 0.09 },
  ANTHER_HIGHLIGHT: { r: 0.92, g: 0.48, b: 0.16 },
  PISTIL_BASE: { r: 0.68, g: 0.78, b: 0.40 },
  STIGMA: { r: 0.85, g: 0.70, b: 0.56 },
  STEM_DARK: { r: 0.16, g: 0.33, b: 0.17 },
  STEM_LIGHT: { r: 0.33, g: 0.54, b: 0.28 },
  LEAF_DARK: { r: 0.12, g: 0.28, b: 0.15 },
  LEAF_LIGHT: { r: 0.31, g: 0.53, b: 0.29 },
  GOLD_DEEP: { r: 0.58, g: 0.39, b: 0.11 },
  GOLD_MID: { r: 0.91, g: 0.71, b: 0.29 },
  GOLD_SHINE: { r: 1.0, g: 0.92, b: 0.68 },
  WIRE_GLOW: { r: 0.99, g: 0.78, b: 0.86 },
  WIRE_GOLD: { r: 0.96, g: 0.80, b: 0.46 },
  SPARKLE_GOLD: { r: 1.0, g: 0.84, b: 0.48 },
  SPARKLE_WARM: { r: 1.0, g: 0.95, b: 0.84 },
} as const;

export const RENDER_SETTINGS = {
  // Logical internal buffer (upsampled smoothly to the crisp canvas)
  WIDTH: 360,
  HEIGHT: 448,
  FOV_DEG: 36,
  DOT_SPACING: 3,
} as const;

export type StageId =
  | 'single_lily'
  | 'lily_build'
  | 'bouquet'
  | 'particles_text'
  | 'full_film';

export interface StageDefinition {
  id: StageId;
  index: string;
  label: string;
  shortLabel: string;
  description: string;
  defaultTime: number;
  duration: number;
}

export const STAGES: StageDefinition[] = [
  {
    id: 'single_lily',
    index: '01',
    label: 'One Static Lily',
    shortLabel: 'Single Lily',
    description: 'Inspect the mathematical hero lily — drag to orbit',
    defaultTime: 15.0,
    duration: 24.0,
  },
  {
    id: 'lily_build',
    index: '02',
    label: 'Lily Construction',
    shortLabel: 'Lily Build',
    description: 'Wireframe, spiral point flight, colour wash, stamens & bloom',
    defaultTime: 0.0,
    duration: 7.5,
  },
  {
    id: 'bouquet',
    index: '03',
    label: 'Full Bouquet',
    shortLabel: 'Bouquet',
    description: 'Stems, leaves, golden satin ribbon bow, 7 lilies & 2 buds',
    defaultTime: 0.0,
    duration: 17.0,
  },
  {
    id: 'particles_text',
    index: '04',
    label: 'Particles & Text',
    shortLabel: 'Text & Sparkles',
    description: 'Loose petals lift off and sparkles gather into your message',
    defaultTime: 16.5,
    duration: 24.0,
  },
  {
    id: 'full_film',
    index: '05',
    label: 'Full Film & Code',
    shortLabel: 'Full Film',
    description: 'Complete 24s animation with signature and live synced code',
    defaultTime: 0.0,
    duration: 24.0,
  },
];

export const AUDIO_SRC =
  '/assets/aistudio/beabadoobee_-_the_perfect_pair__Official_Audio__592e99ba.mp3';
