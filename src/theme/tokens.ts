// Actual LADIP editorial health-tech theme (matched to sameeksha/src/app.py)
// Calibrated for calm readability and comfortable middle-aged use.
export const colors = {
  // Pure calm white canvas + soft muted panels
  canvas: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceSubtle: '#F8FAFC',
  surfaceMuted: '#F1F5F9',
  border: '#E2E8F0',
  borderStrong: '#CBD5E1',

  // Deep charcoal ink (WCAG AA/AAA verified)
  ink: '#111827',
  inkSecondary: '#475569',
  // Strictly on #FFFFFF surfaces (4.76:1)
  inkMutedOnWhite: '#64748B',

  // Primary CTA (LADIP --cta-bg pill buttons)
  cta: '#111827',
  ctaPressed: '#1F2937',
  // Back-compat alias kept for subtle active borders/links
  teal: '#111827',
  tealPressed: '#1F2937',
  tealSoft: '#F8FAFC',

  // LADIP Brand Blue & Pastels
  brandBlue: '#4A7BB7',
  brandBlueInk: '#2D5A91',
  brandSlate: '#7C93B2',
  pastelBlue: '#EAF2FA',
  pastelBlueBorder: '#D4E4F4',
  pastelSand: '#F5F2EB',
  pastelSandBorder: '#E6E0D3',
  pastelLavender: '#F0EDF8',
  pastelLavenderBorder: '#DDD6F0',
  accentLavender: '#D4A5E5',
  pastelMint: '#EAF5F0',
  pastelMintBorder: '#CDE6DA',

  // Semantics (soft editorial surfaces + clear contrast)
  dangerBg: '#FEF2F2',
  dangerInk: '#B91C1C',
  dangerAccent: '#DC2626',
  dangerBorder: '#FECACA',

  warningBg: '#FFFBEB',
  warningInk: '#8A6700',
  warningAccent: '#E8C840',
  warningBorder: '#F6E39C',

  safeBg: '#EAF5F0',
  safeInk: '#1B7A3D',
  safeBorder: '#CDE6DA',

  topicalBg: '#EAF2FA',
  topicalInk: '#2D5A91',
  topicalBorder: '#D4E4F4',

  unassessedBg: '#F5F2EB',
  unassessedInk: '#334155',
  unassessedBorder: '#94A3B8',

  disabledBg: '#E2E8F0',
  disabledInk: '#64748B',

  scrim: 'rgba(17, 24, 39, 0.42)',
  cameraScrim: 'rgba(17, 24, 39, 0.65)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 18,
  xl: 24,
  '2xl': 32,
  '3xl': 48,
} as const;

export const radii = {
  card: 24,
  panel: 20,
  control: 16,
  pill: 9999,
} as const;

export const fonts = {
  // Display / headings / big calm numbers (LADIP Outfit)
  displayRegular: 'Outfit_400Regular',
  displayMedium: 'Outfit_500Medium',
  displaySemibold: 'Outfit_600SemiBold',
  displayBold: 'Outfit_700Bold',
  // Warm everyday readable UI copy (LADIP Plus Jakarta Sans)
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  // Sparingly for doses/labs inside doctor details
  monoMedium: 'JetBrainsMono_500Medium',
  monoSemibold: 'JetBrainsMono_600SemiBold',
} as const;

export const layout = {
  minTouch: 48,
  primaryCtaHeight: 54,
  careLinkCtaHeight: 56,
  tabBarHeight: 64,
  headerMinHeight: 56,
} as const;

export const softShadow = {
  shadowColor: '#111827',
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.04,
  shadowRadius: 18,
  elevation: 1,
} as const;
