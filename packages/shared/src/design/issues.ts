import { INK, WHITE } from './tokens.ts';

/** Issue ids, in the order of data/issues.yaml `sort`. They must equal the ids in that file. */
export const ISSUE_IDS = [
  'rent-housing',
  'utility-bills',
  'data-centers-ai',
  'climate',
  'corporate-subsidies',
  'property-taxes',
  'wages-workers',
  'policing-justice',
  'healthcare',
  'medicare-for-all',
  'schools',
  'water-land',
  'transit',
  'voting-access',
  'money-in-politics',
  'nominations',
  'public-money',
  'defund-israel',
  'foreign-wars',
] as const;
export type IssueId = (typeof ISSUE_IDS)[number];
export type IssueTone = 'bright' | 'mid' | 'deep';
export type IssueColor = {
  pigment: string;
  tone: IssueTone;
  light: string; // issues.color_light
  dark: string; // issues.color_dark
  tintLight: string; // the ground of the issue's tile in the light theme
  tintDark: string; // the ground of the issue's tile in the dark theme
  /** Retired with the solid tile; C-IssueTile and the canvas kicker still read it until they draw the tint tile. */
  on: string;
};

/**
 * Token shape: issue[id].light, issue[id].dark, issue[id].tintLight, issue[id].tintDark. A tile is
 * the tint with the glyph in the issue's color.
 */
export const issue: Readonly<Record<IssueId, IssueColor>> = {
  'rent-housing': {
    pigment: 'rose',
    tone: 'bright',
    light: '#C35693',
    dark: '#ED7CB9',
    tintLight: '#FFE3F0',
    tintDark: '#3E1F2F',
    on: INK,
  },
  'utility-bills': {
    pigment: 'sky',
    tone: 'bright',
    light: '#0A89A7',
    dark: '#45AECE',
    tintLight: '#CDF0FC',
    tintDark: '#002E3A',
    on: INK,
  },
  'data-centers-ai': {
    pigment: 'violet',
    tone: 'bright',
    light: '#7970D6',
    dark: '#9C95FE',
    tintLight: '#E8E8FE',
    tintDark: '#272544',
    on: INK,
  },
  climate: {
    pigment: 'green',
    tone: 'bright',
    light: '#2C9038',
    dark: '#56B65D',
    tintLight: '#D8F0D8',
    tintDark: '#142E16',
    on: INK,
  },
  'corporate-subsidies': {
    pigment: 'berry',
    tone: 'mid',
    light: '#9E418D',
    dark: '#CA69B7',
    tintLight: '#FEE2F6',
    tintDark: '#3B2035',
    on: WHITE,
  },
  'property-taxes': {
    pigment: 'iris',
    tone: 'deep',
    light: '#50389D',
    dark: '#7966CE',
    tintLight: '#E9E8FF',
    tintDark: '#292544',
    on: WHITE,
  },
  'wages-workers': {
    pigment: 'indigo',
    tone: 'mid',
    light: '#4D5CBF',
    dark: '#7084EC',
    tintLight: '#E4E9FE',
    tintDark: '#212745',
    on: WHITE,
  },
  'policing-justice': {
    pigment: 'navy',
    tone: 'deep',
    light: '#00479F',
    dark: '#3674D0',
    tintLight: '#DDEAFF',
    tintDark: '#172944',
    on: WHITE,
  },
  healthcare: {
    pigment: 'teal',
    tone: 'bright',
    light: '#118E76',
    dark: '#41B499',
    tintLight: '#CEF2E7',
    tintDark: '#003026',
    on: INK,
  },
  'medicare-for-all': {
    pigment: 'magenta',
    tone: 'bright',
    light: '#A860BE',
    dark: '#CF85E6',
    tintLight: '#F7E3FD',
    tintDark: '#36213C',
    on: INK,
  },
  schools: {
    pigment: 'blue',
    tone: 'bright',
    light: '#1D80D5',
    dark: '#4BA6FE',
    tintLight: '#D9ECFF',
    tintDark: '#122A43',
    on: INK,
  },
  'water-land': {
    pigment: 'azure',
    tone: 'mid',
    light: '#006AA2',
    dark: '#3D92CD',
    tintLight: '#D6EDFE',
    tintDark: '#0B2B41',
    on: WHITE,
  },
  transit: {
    pigment: 'cyan',
    tone: 'mid',
    light: '#007174',
    dark: '#3E989B',
    tintLight: '#CAF1F2',
    tintDark: '#002F30',
    on: WHITE,
  },
  'voting-access': {
    pigment: 'raspberry',
    tone: 'deep',
    light: '#891D5C',
    dark: '#BC4E89',
    tintLight: '#FFE2EF',
    tintDark: '#3F1E2E',
    on: WHITE,
  },
  'money-in-politics': {
    pigment: 'orchid',
    tone: 'mid',
    light: '#7D4EB2',
    dark: '#A476DD',
    tintLight: '#EFE6FF',
    tintDark: '#2F2340',
    on: WHITE,
  },
  nominations: {
    pigment: 'jade',
    tone: 'mid',
    light: '#007539',
    dark: '#3E9D5F',
    tintLight: '#D6F1DB',
    tintDark: '#0E2F19',
    on: WHITE,
  },
  'public-money': {
    pigment: 'forest',
    tone: 'deep',
    light: '#095730',
    dark: '#3F8259',
    tintLight: '#D4F0DD',
    tintDark: '#0C301B',
    on: WHITE,
  },
  'defund-israel': {
    pigment: 'plum',
    tone: 'deep',
    light: '#732B85',
    dark: '#A259B5',
    tintLight: '#F8E3FD',
    tintDark: '#37213C',
    on: WHITE,
  },
  'foreign-wars': {
    pigment: 'ocean',
    tone: 'deep',
    light: '#015072',
    dark: '#377DA2',
    tintLight: '#D2EDFE',
    tintDark: '#042C40',
    on: WHITE,
  },
};

/** Type guard for an id that came from the API: the server may know an issue this build does not. */
export function isIssueId(id: string): id is IssueId {
  return (ISSUE_IDS as readonly string[]).includes(id); // includes() of the literal tuple takes only its own members
}

/** Share of the issue color in each of the five district steps, mixed in OKLab from mapLand. */
export const MAP_RAMP_STOPS = [0.22, 0.4, 0.6, 0.8, 1] as const;
/** Share of `text` in the neutral ramp ("My issues"). */
export const MAP_NEUTRAL_STOPS = [0.12, 0.24, 0.38, 0.54, 0.7] as const;

type Ramp = readonly [string, string, string, string, string];
type RampPair = { light: Ramp; dark: Ramp };

/** The 200 district fill values: map.ramp[issue][0..4] per theme, and the neutral ramp. */
export const mapRamp: Readonly<Record<IssueId | 'neutral', RampPair>> = {
  'rent-housing': {
    light: ['#EED4E4', '#E6B7D1', '#DC98BC', '#D078A7', '#C35693'],
    dark: ['#372542', '#5D385B', '#8A4E79', '#BB6599', '#ED7CB9'],
  },
  'utility-bills': {
    light: ['#CADFE9', '#A6CBDA', '#7DB5C9', '#519FB8', '#0A89A7'],
    dark: ['#192D45', '#244862', '#2F6985', '#3A8BA9', '#45AECE'],
  },
  'data-centers-ai': {
    light: ['#D8D9F5', '#C1C1EF', '#A8A6E8', '#908BDF', '#7970D6'],
    dark: ['#27284E', '#403F73', '#5D5B9F', '#7C77CD', '#9C95FE'],
  },
  climate: {
    light: ['#CCE1D1', '#AACEAE', '#84BA87', '#5CA561', '#2C9038'],
    dark: ['#1A3034', '#274D3F', '#366E4A', '#459154', '#56B65D'],
  },
  'corporate-subsidies': {
    light: ['#E5CFE3', '#D6AECF', '#C48AB9', '#B266A3', '#9E418D'],
    dark: ['#312241', '#51315A', '#774378', '#A05697', '#CA69B7'],
  },
  'property-taxes': {
    light: ['#CDCCE9', '#AEAAD9', '#8C84C6', '#6C5FB2', '#50389D'],
    dark: ['#212045', '#342F62', '#4A4184', '#6153A9', '#7966CE'],
  },
  'wages-workers': {
    light: ['#CDD5F1', '#ADB9E6', '#8B9ADA', '#6B7CCD', '#4D5CBF'],
    dark: ['#1F254A', '#30396D', '#455195', '#5A6AC0', '#7084EC'],
  },
  'policing-justice': {
    light: ['#C1D0E9', '#96B0DA', '#688EC7', '#3B6BB3', '#00479F'],
    dark: ['#162345', '#1E3463', '#264886', '#2E5EAA', '#3674D0'],
  },
  healthcare: {
    light: ['#CBE0DD', '#A7CDC4', '#7FB8A9', '#53A38F', '#118E76'],
    dark: ['#182F3C', '#224B51', '#2C6C68', '#378F80', '#41B499'],
  },
  'medicare-for-all': {
    light: ['#E5D6EF', '#D8BBE4', '#C89DD8', '#B87FCB', '#A860BE'],
    dark: ['#312649', '#523A6B', '#7A5292', '#A36BBB', '#CF85E6'],
  },
  schools: {
    light: ['#CADDF5', '#A6C8EF', '#7EB1E7', '#5499DE', '#1D80D5'],
    dark: ['#1A2C4E', '#264573', '#32649F', '#3F84CD', '#4BA6FE'],
  },
  'water-land': {
    light: ['#C6D7E9', '#9FBED9', '#74A2C7', '#4786B5', '#006AA2'],
    dark: ['#182845', '#213F62', '#2A5984', '#3475A8', '#3D92CD'],
  },
  transit: {
    light: ['#C6D9DD', '#A0C0C3', '#75A5A8', '#488B8E', '#007174'],
    dark: ['#172A3C', '#204151', '#2A5D69', '#347A81', '#3E989B'],
  },
  'voting-access': {
    light: ['#E2C7D7', '#CFA1B9', '#BA7799', '#A24D7A', '#891D5C'],
    dark: ['#2F1D39', '#4D294A', '#70355F', '#954273', '#BC4E89'],
  },
  'money-in-politics': {
    light: ['#DAD1ED', '#C4B3E0', '#AB92D2', '#9470C2', '#7D4EB2'],
    dark: ['#292348', '#433567', '#624A8D', '#825FB4', '#A476DD'],
  },
  nominations: {
    light: ['#C6DACF', '#A0C2AB', '#75A884', '#488F5E', '#007539'],
    dark: ['#162B33', '#1F443E', '#29604A', '#337E55', '#3E9D5F'],
  },
  'public-money': {
    light: ['#C3D2CC', '#9AB5A5', '#6E957C', '#417555', '#095730'],
    dark: ['#162631', '#1F3A3B', '#295145', '#34694F', '#3F8259'],
  },
  'defund-israel': {
    light: ['#D9C9E2', '#C2A5CD', '#A87DB5', '#8D559D', '#732B85'],
    dark: ['#2A1E40', '#432B59', '#613A77', '#814995', '#A259B5'],
  },
  'foreign-wars': {
    light: ['#C2D0DD', '#99B1C4', '#6C90A8', '#3F708D', '#015072'],
    dark: ['#16243D', '#1E3753', '#264E6C', '#2F6587', '#377DA2'],
  },
  neutral: {
    light: ['#D6D8E2', '#B8BBC8', '#9599AB', '#6F748A', '#4B506B'],
    dark: ['#22263B', '#3A3E53', '#585C70', '#7D8193', '#A4A7B7'],
  },
};
