/** The five levels of government, in the order every control, key and list shows them: largest area first, then special, which cuts across the others. */
export const LEVEL_IDS = ['federal', 'state', 'county', 'local', 'special'] as const;
export type LevelId = (typeof LEVEL_IDS)[number];

export type LevelColor = {
  pigment: string;
  light: string; // the district line, the place label, the pin's disc, the glyph of a level mark
  dark: string;
  fillLight: string; // the fill of a district of the chosen level
  fillDark: string;
  fillStrongLight: string; // the fill of the hovered and of the selected district
  fillStrongDark: string;
  tintLight: string; // the tile behind the glyph of a level mark
  tintDark: string;
};

/**
 * Token shape: level[id].light, .dark, .fillLight, .fillDark, .fillStrongLight, .fillStrongDark,
 * .tintLight, .tintDark. A level color means that level of government and nothing else; it comes
 * with the level's word or glyph, and on the map with the level's line style.
 */
export const level: Readonly<Record<LevelId, LevelColor>> = {
  federal: {
    pigment: 'violet',
    light: '#7857C1',
    dark: '#996FDA',
    fillLight: '#D8CFF7',
    fillDark: '#3F3159',
    fillStrongLight: '#C4B8F0',
    fillStrongDark: '#5A467C',
    tintLight: '#EBE6FF',
    tintDark: '#2F2341',
  },
  state: {
    pigment: 'ocean blue',
    light: '#00568B',
    dark: '#60A7D6',
    fillLight: '#B7D9F7',
    fillDark: '#0A3C58',
    fillStrongLight: '#93C4EF',
    fillStrongDark: '#0F547B',
    tintLight: '#D8EDFF',
    tintDark: '#082C40',
  },
  county: {
    pigment: 'forest green',
    light: '#014E1B',
    dark: '#4F9B54',
    fillLight: '#BBDDBF',
    fillDark: '#1C401E',
    fillStrongLight: '#9ACB9F',
    fillStrongDark: '#2A5B2D',
    tintLight: '#D8F1DA',
    tintDark: '#142E16',
  },
  local: {
    pigment: 'berry',
    light: '#7E0E5B',
    dark: '#CB6D9C',
    fillLight: '#F3C9DF',
    fillDark: '#562A40',
    fillStrongLight: '#E8AECE',
    fillStrongDark: '#783D5A',
    tintLight: '#FFE2F1',
    tintDark: '#3F1F2F',
  },
  special: {
    pigment: 'teal',
    light: '#0D7D7D',
    dark: '#16CFD8',
    fillLight: '#A9DEDE',
    fillDark: '#004043',
    fillStrongLight: '#7BCCCC',
    fillStrongDark: '#055A5E',
    tintLight: '#CBF2F1',
    tintDark: '#002F31',
  },
};

/** Type guard for a level that came from the API or a tile. */
export function isLevelId(id: string): id is LevelId {
  return (LEVEL_IDS as readonly string[]).includes(id); // includes() of the literal tuple takes only its own members
}

export type LevelLine = {
  /** Pixels on the map. */
  width: number;
  /** Dash and gap lengths in pixels; empty for a solid line. */
  dash: readonly number[];
  cap: 'butt' | 'round';
};

/**
 * The line of each level on the map. The five differ in dash, not only in width, so two levels'
 * lines are told apart in one color.
 */
export const levelLine: Readonly<Record<LevelId, LevelLine>> = {
  federal: { width: 2.5, dash: [], cap: 'butt' },
  state: { width: 2, dash: [10, 4], cap: 'butt' },
  county: { width: 1.5, dash: [5, 3], cap: 'butt' },
  local: { width: 1.5, dash: [0.1, 3.4], cap: 'round' },
  special: { width: 1.5, dash: [8, 3, 0.1, 3], cap: 'round' },
};
