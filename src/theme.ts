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
};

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
