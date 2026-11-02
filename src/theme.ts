export const colors = {
  bg: '#F6F3EE',
  card: '#FFFFFF',
  ink: '#1B2A38',
  muted: '#667384',
  line: '#E5DFD5',
  bridge: '#1F6F78',
  bridgeDeep: '#134A51',
  bridgeSoft: '#E3F0F0',
  sunrise: '#EE9B4A',
  sunriseSoft: '#FDF0E2',
  sage: '#5E9E6E',
  sageSoft: '#E6F2E8',
  coral: '#D2574A',
  coralSoft: '#FBE7E4',
  plum: '#7A5C99',
  plumSoft: '#EFE9F5',
  // Text-only deep variants (AA, 4.5:1, on white, on their tint and on coralSoft). Fills, bars and icons keep the
  // colors above; white text on a fill uses these as the fill (the crisis lines, a cheered win, the sync banner).
  sunriseDeep: '#8A5A2B',
  sageDeep: '#406B4B',
  coralDeep: '#A4443A',
  plumDeep: '#634A7D',
};

/** The color to write text in for one of the brand colors: its deep variant where it has one (else the color). */
export function textColor(color: string): string {
  if (color === colors.sunrise) return colors.sunriseDeep;
  if (color === colors.sage) return colors.sageDeep;
  if (color === colors.coral) return colors.coralDeep;
  if (color === colors.plum) return colors.plumDeep;
  return MEMBER_DEEP[color.toUpperCase()] ?? color;
}

/** The member palette's own colors (below) that need a deeper shade for text (AA on their tint and on coralSoft). */
const MEMBER_DEEP: Record<string, string> = { '#A0725A': '#805B48', '#3E6FB0': '#37629B' };

/** FamilyBridge's own brand colors, restored when no white label applies. */
const DEFAULT_BRAND = { bridge: colors.bridge, bridgeDeep: colors.bridgeDeep, bridgeSoft: colors.bridgeSoft };

/**
 * Swap the brand colors (white label). Screens read `colors` while rendering, so the caller
 * remounts the tree after changing it (see BrandProvider).
 */
export function applyBrandColors(p: { primary: string; primaryDeep: string; primarySoft: string } | null) {
  colors.bridge = p ? p.primary : DEFAULT_BRAND.bridge;
  colors.bridgeDeep = p ? p.primaryDeep : DEFAULT_BRAND.bridgeDeep;
  colors.bridgeSoft = p ? p.primarySoft : DEFAULT_BRAND.bridgeSoft;
}

export const memberPalette = ['#1F6F78', '#EE9B4A', '#7A5C99', '#5E9E6E', '#D2574A', '#3E6FB0', '#A0725A'];

export const radius = { sm: 8, md: 14, lg: 20, pill: 999 };
export const space = (n: number) => n * 4;

export const type = {
  display: { fontSize: 28, fontWeight: '800' as const, color: colors.ink, letterSpacing: -0.5 },
  h1: { fontSize: 22, fontWeight: '800' as const, color: colors.ink, letterSpacing: -0.3 },
  h2: { fontSize: 17, fontWeight: '700' as const, color: colors.ink },
  body: { fontSize: 15, color: colors.ink, lineHeight: 21 },
  small: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  label: { fontSize: 12, fontWeight: '700' as const, color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase' as const },
};
