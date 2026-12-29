import { createI18n, ISSUE_IDS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { CANVAS } from './canvas.ts';
import { fitWrapped, layoutText } from './layout-text.ts';
import { camelKey } from './model/keys.ts';
import type { FontFace } from './primitives/types.ts';
import { canDraw } from './text/fold.ts';

// CARD-tests: the catalog strings a canvas draws keep to their budgets and can be drawn in their
// faces, and none drawn as a capital label carries the product's name.

type Namespace = 'common' | 'cards';
/** Every value of the two catalogs a canvas reads, by `<namespace>:<dotted key>`. */
type Catalog = ReadonlyMap<string, string>;

/** The catalog values of `bundles`, walked to dotted keys. */
function walk(bundles: Readonly<Record<Namespace, unknown>>): Catalog {
  const values = new Map<string, string>();
  const visit = (prefix: string, node: unknown): void => {
    if (typeof node === 'string') {
      values.set(prefix, node);
      return;
    }
    if (typeof node !== 'object' || node === null) {
      throw new Error(`${prefix} is neither a string nor a group`);
    }
    for (const [key, child] of Object.entries(node)) {
      visit(prefix.endsWith(':') ? `${prefix}${key}` : `${prefix}.${key}`, child);
    }
  };
  for (const [namespace, bundle] of Object.entries(bundles)) {
    visit(`${namespace}:`, bundle);
  }
  return values;
}

function catalogBundles(): Record<Namespace, unknown> {
  const i18n = createI18n();
  return {
    common: i18n.getResourceBundle('en', 'common'),
    cards: i18n.getResourceBundle('en', 'cards'),
  };
}

/** A row of a table: keys named exactly, or every key under a prefix ending in `.` or a partial key ending in `*`. */
type KeySet = readonly string[];

function matches(key: string, pattern: string): boolean {
  return pattern.endsWith('*') ? key.startsWith(pattern.slice(0, -1)) : key === pattern;
}

/** The keys of the catalog a row names; a row that names a key or a prefix the catalog lacks is a problem. */
function keysOf(catalog: Catalog, keys: KeySet, problems: string[]): string[] {
  const found: string[] = [];
  for (const pattern of keys) {
    const hits = [...catalog.keys()].filter((key) => matches(key, pattern));
    if (hits.length === 0) {
      problems.push(`${pattern} names no key of the catalog`);
    }
    found.push(...hits);
  }
  return found;
}

/** The length of a string in code points. */
function lengthOf(text: string): number {
  return Array.from(text).length;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z]+)\s*(?:,[^}]*)?\}\}/g;

/** The value with each placeholder replaced by the longest value a canvas gives it. */
function interpolate(
  key: string,
  value: string,
  values: Readonly<Record<string, string>>,
  problems: string[],
): string {
  return value.replace(PLACEHOLDER, (_whole, name: string) => {
    const given = values[name];
    if (given === undefined) {
      problems.push(`${key} has a placeholder {{${name}}} with no longest value`);
      return '';
    }
    return given;
  });
}

/** The longest values a canvas interpolates into a budgeted string. */
const SOURCE_DATE = 'Sep 30, 2026';
const SHORT_DATE = 'Wed, Sep 30';
const LONGEST = { hours: '37.5', count: '30' } as const;

type BudgetRow = {
  keys: KeySet;
  budget: number;
  values: Readonly<Record<string, string>>;
};

const BUDGETS: readonly BudgetRow[] = [
  {
    keys: [
      'common:issueShort.*',
      'cards:kicker.levelLocal',
      'cards:kicker.levelCounty',
      'cards:kicker.levelState',
      'cards:kicker.levelFederal',
      'cards:kicker.levelSpecial',
    ],
    budget: 30,
    values: {},
  },
  {
    keys: [
      'cards:fact.pay',
      'cards:fact.payLeast',
      'cards:fact.votesToWin',
      'cards:fact.filing',
      'cards:fact.filingCloses',
      'cards:fact.closesToday',
      'cards:fact.filingOpens',
      'cards:fact.nextElection',
      'cards:fact.filledAt',
      'cards:fact.office',
    ],
    budget: 17,
    values: {},
  },
  { keys: ['cards:fact.daysToFile_one', 'cards:fact.daysToFile_other'], budget: 16, values: {} },
  {
    keys: [
      'common:notKnownYet',
      'cards:fact.filingClosed',
      'cards:fact.noneSet',
      'cards:fact.caucus',
      'cards:fact.partyMeeting',
      'cards:fact.retired',
      'cards:results.noVoteHeld',
    ],
    budget: 18,
    values: {},
  },
  // With the publisher empty, a publisher of at least two characters always fits.
  {
    keys: ['cards:source.*'],
    budget: 39,
    values: { publisher: '', date: SOURCE_DATE, year: '2026' },
  },
  { keys: ['common:about', 'cards:figure.payUpTo'], budget: 6, values: {} },
  {
    keys: ['cards:run.caption*', 'cards:figure.electoralVotes'],
    budget: 40,
    values: { ...LONGEST, date: SHORT_DATE },
  },
  { keys: ['cards:fact.closes'], budget: 20, values: { date: SHORT_DATE } },
  { keys: ['cards:fact.closesYear'], budget: 20, values: { date: 'Sep 30, 2027' } },
  { keys: ['cards:sharedKicker.*'], budget: 30, values: {} },
  // With the publisher empty, a publisher of at least two characters always fits.
  {
    keys: [
      'cards:sharedCard.source',
      'cards:sharedCard.sourceNoDay',
      'cards:sharedCard.sourceChecked',
    ],
    budget: 39,
    values: { publisher: '', date: SOURCE_DATE },
  },
  // The headline cards: their kicker labels, fact labels, the tag beside a filer and the label on the viewer's shape.
  {
    keys: [
      'cards:kicker.paidOffices',
      'cards:kicker.yourDistricts',
      'cards:kicker.newFiling',
      'cards:kicker.nationwide',
    ],
    budget: 30,
    values: {},
  },
  {
    keys: ['cards:fact.filedSoFar_one', 'cards:fact.filedSoFar_other', 'cards:fact.seatsUp'],
    budget: 17,
    values: {},
  },
  { keys: ['cards:filing.tag*'], budget: 12, values: {} },
  // The posters' and the Deadline's kicker labels, their fact labels, and the status sticker with
  // the longest year and count it is drawn with.
  {
    keys: ['cards:kicker.filingDeadline', 'cards:kicker.filingOpen', 'cards:kicker.results'],
    budget: 30,
    values: {},
  },
  {
    keys: [
      'cards:fact.payYear',
      'cards:fact.payMonth',
      'cards:fact.payMeeting',
      'cards:fact.payDay',
      'cards:fact.signatures',
      'cards:fact.filingFee',
      'cards:fact.turnout',
      'cards:fact.candidates_one',
      'cards:fact.candidates_other',
    ],
    budget: 17,
    values: {},
  },
  { keys: ['cards:sticker.*'], budget: 18, values: { year: '2026', count: '9,999' } },
];

/** One sentence per catalog string over its budget after interpolation. */
function budgetProblems(catalog: Catalog): string[] {
  const problems: string[] = [];
  for (const row of BUDGETS) {
    for (const key of keysOf(catalog, row.keys, problems)) {
      const text = interpolate(key, catalog.get(key) ?? '', row.values, problems);
      const length = lengthOf(text);
      if (length > row.budget) {
        problems.push(
          `${key} "${text}" is ${String(length)} characters, over its budget of ${String(row.budget)}`,
        );
      }
    }
  }
  return problems;
}

type FaceRow = { keys: KeySet; faces: readonly FontFace[]; upper: boolean };

/** The first row: the strings drawn as capital labels. */
const CAPITAL_LABELS: FaceRow = {
  keys: [
    'common:issueShort.*',
    'cards:kicker.*',
    'cards:sharedKicker.*',
    'cards:fact.pay',
    'cards:fact.payLeast',
    'cards:fact.votesToWin',
    'cards:fact.daysToFile_one',
    'cards:fact.daysToFile_other',
    'cards:fact.filing',
    'cards:fact.filingCloses',
    'cards:fact.closesToday',
    'cards:fact.filingOpens',
    'cards:fact.nextElection',
    'cards:fact.filledAt',
    'cards:fact.office',
    'cards:sticker.openSeat',
    'cards:sticker.likelyOpenSeat',
    'cards:sticker.uncontested',
    'cards:sticker.wonBy_one',
    'cards:sticker.wonBy_other',
    'cards:sticker.decidedBy_one',
    'cards:sticker.decidedBy_other',
    'cards:filing.tagFiled',
    'cards:filing.tagQualified',
    'cards:filing.tagOnBallot',
    'cards:filing.tagAdvanced',
    'cards:filing.tagWon',
    'cards:filing.tagLost',
  ],
  faces: ['label'],
  upper: true,
};

const FACES: readonly FaceRow[] = [
  CAPITAL_LABELS,
  // A shared thing's sentence, which a link preview may draw as well as say.
  { keys: ['cards:share.*'], faces: ['regular'], upper: false },
  // A shared thing's card: its large words, and the lines in both text faces.
  { keys: ['cards:sharedCard.*'], faces: ['title', 'medium', 'regular'], upper: false },
  {
    keys: [
      'cards:source.*',
      'cards:scope.districts',
      'cards:scope.state',
      'cards:scope.nation',
      'cards:location.paragraph',
      'cards:confirm.paragraph',
      'cards:caution.shared',
    ],
    faces: ['regular'],
    upper: false,
  },
  // The statements of the headline cards and the sentences of the title pages.
  {
    keys: [
      'cards:spotlight.*',
      'cards:spotlightNear.*',
      'cards:paid.*',
      'cards:story.*',
      'cards:filing.statement',
      'cards:location.statement',
      'cards:confirm.statement',
      'cards:storyStates_one',
      'cards:storyStates_other',
    ],
    faces: ['title'],
    upper: false,
  },
  {
    keys: [
      'cards:run.*',
      'cards:place.*',
      'cards:officeType.*',
      'cards:thumb.*',
      'cards:fact.filingClosed',
      'cards:fact.noneSet',
      'cards:fact.caucus',
      'cards:fact.partyMeeting',
      'cards:fact.retired',
      'cards:results.noVoteHeld',
      'cards:ended.*',
      'common:about',
      'common:notKnownYet',
      'cards:fact.payYear',
      'cards:fact.payMonth',
      'cards:fact.payMeeting',
      'cards:fact.payDay',
      'cards:fact.turnout',
      'cards:fact.candidates_one',
      'cards:fact.candidates_other',
      'cards:fact.signatures',
      'cards:fact.filingFee',
      'cards:fact.filedSoFar_one',
      'cards:fact.filedSoFar_other',
      'cards:fact.seatsUp',
      'cards:sleeper.secondUncontested',
      'cards:sleeper.secondUncontestedRace',
      'cards:sleeper.secondNoneListed',
      'cards:sleeper.secondClose',
      'cards:results.unofficial',
      'cards:deadline.daysLeft_one',
      'cards:deadline.daysLeft_other',
      'cards:deadline.daysToClose_one',
      'cards:deadline.daysToClose_other',
      'cards:deadline.opensOn',
      'cards:deadline.closesOnAt',
      'cards:deadline.closesOn',
      'cards:deadline.closesOnNoHour',
      'cards:deadline.lastDayToFile',
      'cards:deadline.lastDay',
      'cards:figure.electoralVotes',
      'cards:figure.payUpTo',
    ],
    faces: ['medium'],
    upper: false,
  },
  { keys: ['cards:holder.*'], faces: ['medium', 'regular'], upper: false },
  {
    keys: [
      'cards:preview.committee',
      'cards:preview.filedFor',
      'cards:preview.won',
      'cards:preview.holds',
      'cards:preview.held',
      'cards:preview.publicRecords',
    ],
    faces: ['regular'],
    upper: false,
  },
  {
    keys: ['cards:preview.termEnded', 'cards:preview.ended', 'cards:preview.governmentEnded'],
    faces: ['regular'],
    upper: false,
  },
  { keys: ['cards:preview.notConfirmed'], faces: ['medium'], upper: false },
  { keys: ['cards:preview.defaultTitle'], faces: ['title'], upper: false },
  { keys: ['cards:deadline.today'], faces: ['bold'], upper: false },
  {
    keys: [
      'cards:election.*',
      'cards:fact.closes',
      'cards:fact.closesYear',
      'cards:fact.hourNotKnown',
      'cards:results.electionOn',
      'cards:deadline.placeElection',
    ],
    faces: ['regular'],
    upper: false,
  },
  {
    keys: [
      'cards:figure.moneyCompact',
      'cards:sleeper.wonBy_one',
      'cards:sleeper.wonBy_other',
      'cards:sleeper.decidedBy_one',
      'cards:sleeper.decidedBy_other',
      'cards:results.noOpponent',
      'cards:results.uncontested',
      'cards:results.noneListed',
      'cards:results.wonBy_one',
      'cards:results.wonBy_other',
      'cards:results.decidedBy_one',
      'cards:results.decidedBy_other',
      'cards:results.in',
      'cards:figure.percent',
    ],
    faces: ['bold'],
    upper: false,
  },
];

/**
 * The `cards` keys no canvas draws: alt text, the card header, the title page's button, the line
 * over a repost, the deal line and the native deadline labels.
 */
const NOT_DRAWN: KeySet = [
  'cards:alt.*',
  'cards:header.*',
  'cards:action.*',
  'cards:repost.*',
  'cards:deal.*',
  'cards:payMinimum.*',
  'cards:deadline.unknown',
  'cards:deadline.opensIn_one',
  'cards:deadline.opensIn_other',
  'cards:deadline.closesToday',
  'cards:deadline.closesTodayAt',
  'cards:deadline.closesIn_one',
  'cards:deadline.closesIn_other',
  'cards:deadline.closed',
];

/**
 * The `cards` keys no canvas draws that join the catalog with their first caller: the title of the
 * suggested follows, a native module. The prefix may still name no key.
 */
const NOT_DRAWN_WHEN_ADDED: KeySet = ['cards:suggestions.*'];

/** One sentence per catalog string a canvas cannot draw in its face, and per `cards` key in no row. */
function drawableProblems(catalog: Catalog): string[] {
  const problems: string[] = [];
  const placed = new Set<string>(keysOf(catalog, NOT_DRAWN, problems));
  for (const key of catalog.keys()) {
    if (NOT_DRAWN_WHEN_ADDED.some((pattern) => matches(key, pattern))) {
      placed.add(key);
    }
  }
  for (const row of FACES) {
    for (const key of keysOf(catalog, row.keys, problems)) {
      placed.add(key);
      const bare = (catalog.get(key) ?? '').replace(/\{\{[^}]*\}\}/g, '');
      const text = row.upper ? bare.toLocaleUpperCase('en-US') : bare;
      for (const face of row.faces) {
        if (!canDraw(text, face)) {
          problems.push(`${key} "${text}" cannot be drawn in the ${face} face`);
        }
      }
    }
  }
  for (const key of catalog.keys()) {
    if (key.startsWith('cards:') && !placed.has(key)) {
      problems.push(`${key} is in no row of the drawable table`);
    }
  }
  return problems;
}

/** One sentence per capital label that carries the product's name. */
function capitalNameProblems(catalog: Catalog): string[] {
  const problems: string[] = [];
  for (const key of keysOf(catalog, CAPITAL_LABELS.keys, problems)) {
    if (/\{\{\s*appName\b/.test(catalog.get(key) ?? '')) {
      problems.push(`${key} is drawn in capitals and holds {{appName}}`);
    }
  }
  return problems;
}

type WrapRow = {
  keys: KeySet;
  values: Readonly<Record<string, string>>;
  /** Whether the text, interpolated, is set without a cut. */
  fits: (text: string) => boolean;
};

/** The statements and sentences a canvas wraps, each with the longest values it takes and its setting. */
const WRAPS: readonly WrapRow[] = [
  // A poster's statement, with a five-digit margin.
  {
    keys: [
      'cards:sleeper.wonBy_one',
      'cards:sleeper.wonBy_other',
      'cards:sleeper.decidedBy_one',
      'cards:sleeper.decidedBy_other',
      'cards:results.noOpponent',
      'cards:results.uncontested',
      'cards:results.noneListed',
      'cards:results.wonBy_one',
      'cards:results.wonBy_other',
      'cards:results.decidedBy_one',
      'cards:results.decidedBy_other',
      'cards:results.in',
    ],
    values: { count: '99,999' },
    fits: (text) => !fitWrapped(text, 'bold', CANVAS.type.statement, CANVAS.measure).cut,
  },
  // A title page's sentence under its figure.
  {
    keys: ['cards:spotlight.*', 'cards:spotlightNear.*', 'cards:paid.*'],
    values: {},
    fits: (text) => !fitWrapped(text, 'title', CANVAS.type.titlePage, CANVAS.measure).cut,
  },
  // A story's statement, with every state.
  {
    keys: ['cards:story.*'],
    values: { states: '51 states' },
    fits: (text) => !fitWrapped(text, 'title', CANVAS.type.headlineStory, CANVAS.measure).cut,
  },
  // The two prompts' statements.
  {
    keys: ['cards:location.statement', 'cards:confirm.statement'],
    values: {},
    fits: (text) => !fitWrapped(text, 'title', CANVAS.type.headline, CANVAS.measure).cut,
  },
  // The two prompts' paragraphs: four lines of their column, or, as the headline template sets a
  // longer one, four lines of the measure.
  {
    keys: ['cards:location.paragraph', 'cards:confirm.paragraph'],
    values: {},
    fits: (text) =>
      [480, CANVAS.measure].some(
        (width) =>
          !layoutText(text, { face: 'regular', size: CANVAS.type.paragraph }, width, 4).cut,
      ),
  },
];

/** One sentence per wrapped string that its setting cuts. */
function wrapProblems(catalog: Catalog): string[] {
  const problems: string[] = [];
  for (const row of WRAPS) {
    for (const key of keysOf(catalog, row.keys, problems)) {
      const text = interpolate(key, catalog.get(key) ?? '', row.values, problems);
      if (!row.fits(text)) {
        problems.push(`${key} "${text}" is cut where it is set`);
      }
    }
  }
  return problems;
}

describe('catalog', () => {
  const catalog = walk(catalogBundles());

  it('catalog strings fit', () => {
    expect(budgetProblems(catalog)).toEqual([]);
  });

  it('catalog strings wrap without a cut', () => {
    const count = (prefix: string): number =>
      [...catalog.keys()].filter((key) => key.startsWith(prefix)).length;
    expect(count('cards:spotlight.') + count('cards:spotlightNear.')).toBe(38);
    expect(count('cards:paid.')).toBe(3);
    // One story sentence per office type: 42 when the cards were planned, more as types are added.
    expect(count('cards:story.')).toBe(count('cards:officeType.'));
    expect(count('cards:story.')).toBeGreaterThanOrEqual(42);
    expect(wrapProblems(catalog)).toEqual([]);
    // The check sees a cut: a sentence far longer than four lines of the column is one.
    expect(
      layoutText('word '.repeat(80), { face: 'regular', size: CANVAS.type.paragraph }, 480, 4).cut,
    ).toBe(true);
  });

  it('catalog strings are drawable', () => {
    expect(drawableProblems(catalog)).toEqual([]);
  });

  it('the name is never in capitals', () => {
    expect(capitalNameProblems(catalog)).toEqual([]);
  });

  it('story and spotlight families are complete', () => {
    const suffixes = (prefix: string): string[] =>
      [...catalog.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .sort();
    // One story sentence per office type the catalog names.
    const officeTypes = suffixes('cards:officeType.');
    expect(officeTypes.length).toBeGreaterThanOrEqual(42);
    expect(suffixes('cards:story.')).toEqual(officeTypes);
    for (const key of officeTypes) {
      expect(catalog.get(`cards:story.${key}`), key).toMatch(
        /^\S.* are on the ballot in \{\{states\}\} this year\.$/,
      );
    }
    // One sentence per issue, and the same sentence for the viewer's own districts.
    const issues = ISSUE_IDS.map(camelKey).sort();
    expect(issues).toHaveLength(19);
    expect(suffixes('cards:spotlight.')).toEqual(issues);
    expect(suffixes('cards:spotlightNear.')).toEqual(issues);
    for (const key of issues) {
      const sentence = catalog.get(`cards:spotlight.${key}`) ?? '';
      expect(sentence.startsWith('offices that '), key).toBe(true);
      expect(catalog.get(`cards:spotlightNear.${key}`), key).toBe(
        sentence.replace('offices that ', 'offices near you that '),
      );
    }
  });
});
