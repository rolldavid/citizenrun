// Texts of the contact_points file as its rules read them (B-contact_points, D-1125): plain words, the
// words of a unit's own name, and the words that make a contact somebody's own or a campaign's.

const list = (words: string): readonly string[] => words.trim().split(/\s+/);

/** A text in one plain form: compatibility forms and accents gone, lower case. */
export function plainText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[‐‑‒–—−]/g, '-')
    .toLowerCase();
}

const PLAIN_CHARACTERS = /^[\t\n\r\u0020-\u007e\u00a0‘’“”‐‑‒–—•·…§©®™°]*$/;

/**
 * True for a text in Latin letters and ordinary marks. Another script, a drawn sign, a letter in a
 * circle and an invisible character can all hide a word from the checks.
 */
export function isPlainLatin(text: string): boolean {
  return PLAIN_CHARACTERS.test(text.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

/** The words of a text without its marks: letters and digits alone. */
export function wordsOf(text: string): string[] {
  return plainText(text)
    .replace(/'s\b/g, '')
    .replace(/'/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
}

/** The states and territories by postal code, in lower case. */
export const STATE_NAMES: Readonly<Record<string, string>> = {
  AL: 'alabama',
  AK: 'alaska',
  AS: 'american samoa',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'district of columbia',
  FL: 'florida',
  GA: 'georgia',
  GU: 'guam',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'new hampshire',
  NJ: 'new jersey',
  NM: 'new mexico',
  NY: 'new york',
  NC: 'north carolina',
  ND: 'north dakota',
  MP: 'northern mariana islands',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  PR: 'puerto rico',
  RI: 'rhode island',
  SC: 'south carolina',
  SD: 'south dakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VI: 'virgin islands',
  VA: 'virginia',
  WA: 'washington',
  WV: 'west virginia',
  WI: 'wisconsin',
  WY: 'wyoming',
};

const KINDS = `city town village borough township twp county parish municipality plantation`;
const KIND_WORDS = new Set(list(`${KINDS} charter state commonwealth the of`));
const TYPE_WORDS = new Set(
  list(`${KINDS} charter cdp government authority commission board district districts dist no number
    fire protection rescue ambulance hospital health library park parks recreation cemetery water sewer
    sanitary sanitation wastewater irrigation drainage levee flood control reclamation conservation soil
    and utility utilities public power light school schools elementary high unified union independent
    consolidated community central area local joint isd usd cusd mosquito abatement road highway
    improvement service special metropolitan municipal regional transit airport port college system`),
);
const isNumber = (word: string): boolean =>
  /^(?:\d{1,4}(?:st|nd|rd|th|[a-z])?|i{1,3}|iv|vi{0,3}|ix|x)$/.test(word);

/** What makes a name a district's: only then are "park", "water" or "school" no part of the place's name. */
const DISTRICT = new Set(
  list(`district districts dist authority commission board department system isd usd cusd schools school
    hospital library`),
);

/** The own part of a unit's name: "fixture" of "Town of Fixture" and "Fixture Fire District No 3"; may be empty. */
export function unitCore(name: string): string[] {
  const words = wordsOf(name);
  let from = 0;
  let to = words.length;
  while (from < to && KIND_WORDS.has(words[from] ?? '')) {
    from += 1;
  }
  if (!words.some((word) => DISTRICT.has(word))) {
    return words.slice(from, to - from > 1 && KIND_WORDS.has(words[to - 1] ?? '') ? to - 1 : to);
  }
  while (to > from && (TYPE_WORDS.has(words[to - 1] ?? '') || isNumber(words[to - 1] ?? ''))) {
    to -= 1;
  }
  return words.slice(from, to);
}

/** A unit's name as texts and addresses write it. */
export type UnitWords = {
  readonly core: readonly string[];
  /** The ways to write it, the longest first: "town of fixture", "fixture town", "fixture". */
  readonly names: readonly (readonly string[])[];
};

const OTHER_SPELLING: Readonly<Record<string, string>> = {
  saint: 'st',
  st: 'saint',
  sainte: 'ste',
  ste: 'sainte',
  mount: 'mt',
  mt: 'mount',
  fort: 'ft',
  ft: 'fort',
};

/** A name as it stands, and with its "Saint", "Mount" or "Fort" written the other way. */
function spellings(name: readonly string[]): (readonly string[])[] {
  const other = name.map((word) => OTHER_SPELLING[word] ?? word);
  return other.join(' ') === name.join(' ') ? [name] : [name, other];
}

export function unitWords(name: string): UnitWords {
  const core = unitCore(name);
  const names =
    core.length === 0
      ? [wordsOf(name)]
      : [
          wordsOf(name),
          ...list(KINDS).flatMap((kind) => [
            [kind, 'of', ...core],
            [...core, kind],
          ]),
          core,
        ];
  return {
    core,
    names: names.flatMap(spellings).toSorted((a, b) => b.length - a.length),
  };
}

/** Words that make a telephone, an address or a mailbox somebody's own. None is ever a desk's. */
const PRIVATE: ReadonlySet<string> = new Set(
  list(`home homes house household cell cells cellphone cellular cel mobile mobiles mob mbl moble
    residence residences residential res resid rsd personal personally private privately pager beeper
    whatsapp iphone smartphone spouse wife husband family apartment apt kitchen dwelling hm hme hmph
    pers unlisted afterhours`),
);
export const isPrivateWord = (word: string): boolean => PRIVATE.has(word);
/** The same words written as one with what they are beside: "homephone", "clerkcell". */
const JOINED_PRIVATE =
  /^(?:(?:home|cell|cellular|mobile|residence|personal|private)(?:phone|number|no|tel|telephone|address|office|line|fax|e?mail)|(?:clerk|mayor|treasurer|assessor|supervisor|collector|secretary|chief|office|work|phone|tel)(?:home|cell|mobile|residence|personal))$/;
/** Words of a sentence about somebody's own life: "rings at her farm". */
const OWN_LIFE = new Set(
  list('she he her hers his him lives farm farmhouse landline supper porch barn'),
);
const OWN_LIFE_PHRASES =
  /\b(?:(?:of|at) the (?!(?:public|polling|voting|meeting|market|first|same) )[a-z]+ place|not (?:a )?public(?: (?:number|phone|line|address|information))?|(?:do not|dont|not to be|not for) (?:publish|publication|published|share|release)|my own|own (?:phone|telephone|line|number|place|house))\b/;
/** A farm that is a road's, a market's or an office's. */
const PUBLIC_FARM =
  /\bfarm (?=(?:to market|market|rd|road|ln|lane|dr|drive|st|street|way|ct|court|bureau|service|hill|view|loan)\b)/g;
/** Words of a campaign, a candidate or a filing. */
const CAMPAIGN = new Set(
  list(`candidate candidates candidacy candidacies campaign campaigns campaigning elect reelect vote
    votes nominee nominees nomination nominations petition filing filings filed donate donation donations
    donor donors contribution contributions actblue winred anedot`),
);
/** The same in a quote alone: a site has such words in the addresses of ordinary pages too. */
const CAMPAIGN_IN_QUOTE = new Set(
  list(`declared slate slates challenger challengers incumbent incumbents sought seeking democrat
    democratic republican libertarian qualifying`),
);
const CAMPAIGN_IN_QUOTE_PHRASES = [
  'running for',
  'qualified to run',
  'ballot order',
  'party rep',
  'party dem',
];
const CAMPAIGN_PHRASES = [
  'committee to',
  'friends of',
  're elect',
  'paid for by',
  'statement of organization',
  'statement of candidacy',
  'write in',
];

const DIGIT_LETTERS: Readonly<Record<string, string>> = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's' };

/** `words` with words hidden from a reader's eye spelled out: "h o m e", "c.e.l.l", "cel1". */
function spelledOut(words: readonly string[]): string[] {
  const joined = words
    .join(' ')
    .replace(/\b[a-z](?: [a-z]\b){2,}/g, (letters) => `${letters} ${letters.replaceAll(' ', '')}`)
    .split(' ');
  return joined.flatMap((word) =>
    /[a-z]/.test(word) && /\d/.test(word)
      ? [word, word.replace(/\d/g, (digit) => DIGIT_LETTERS[digit] ?? digit)]
      : [word],
  );
}

/** `words` without the name of a unit that is itself such a word, beside its kind: "City of Mobile". */
function withoutUnit(words: readonly string[], unit: UnitWords | null): string {
  let text = ` ${words.join(' ')} `;
  for (const name of unit?.names ?? []) {
    if (name.length > (unit?.core.length ?? 0)) {
      text = text.replaceAll(` ${name.join(' ')} `, ' ');
    }
  }
  return text.trim();
}

/** A text whose words stand apart where a page joined them: "Clerk Home336", "555-2368Cell". */
const unglued = (text: string): string =>
  text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2');

/** What makes a text private: a word for a private line or place, or one of a campaign; null for none. */
export function privateWord(text: string, unit: UnitWords | null): 'home_line' | 'campaign' | null {
  const read = [text, unglued(text)].map((form) => privateIn(form, unit));
  return (
    read.find((problem) => problem === 'home_line') ??
    read.find((problem) => problem !== null) ??
    null
  );
}

function privateIn(text: string, unit: UnitWords | null): 'home_line' | 'campaign' | null {
  const plain = withoutUnit(wordsOf(text), unit).replace(/\b(court|fire|state) house\b/g, '$1');
  const words = spelledOut(plain === '' ? [] : plain.split(' '));
  if (
    words.some((word) => PRIVATE.has(word) || JOINED_PRIVATE.test(word)) ||
    plain
      .replace(PUBLIC_FARM, '')
      .split(' ')
      .some((word) => OWN_LIFE.has(word)) ||
    OWN_LIFE_PHRASES.test(plain) ||
    /\bafter (?:hours|work|\d)|\bemergency contact\b/.test(plain)
  ) {
    return 'home_line';
  }
  return words.some((word) => CAMPAIGN.has(word) || CAMPAIGN_IN_QUOTE.has(word)) ||
    [...CAMPAIGN_PHRASES, ...CAMPAIGN_IN_QUOTE_PHRASES].some((phrase) =>
      ` ${plain} `.includes(` ${phrase} `),
    ) ||
    /\b(?:for|4) (?:mayor|council|sheriff|congress|senate|judge|clerk|commissioner|trustee|supervisor|assembly|governor|treasurer|assessor|president|reeve) (?:20\d\d|\d{3})/.test(
      plain,
    )
    ? 'campaign'
    : null;
}

/** Pages that list who runs for an office. */
const CONTEST_PAGE =
  /candidat|declaration|voterguide|^(?:primar(?:y|ies)|contests?|races?|cands?|slates?|petitions?)$/;
const CONTEST_PAGE_PHRASES = / (?:who is|whos|who s) running | voters? guides? /;
/** Pages about an election: the elections desk's own, and for every other desk a list of candidates. */
const ELECTION_PAGE = /(?<!s)election|ballot/;

/**
 * Words of an address of a site that a private or a campaign's page has; "home" is every site's first
 * page. `isElections` is true for a contact of the elections desk.
 */
export function isPrivatePath(path: string, isElections: boolean): boolean {
  const words = spelledOut(
    wordsOf(unglued(path).replace(/primary(?=[-_ ]?(?:schools?|care)(?![a-z]))/gi, '')),
  );
  const text = ` ${words.join(' ')} `;
  return (
    words.some(
      (word) =>
        CAMPAIGN.has(word) ||
        CONTEST_PAGE.test(word) ||
        (!isElections && ELECTION_PAGE.test(word)) ||
        (PRIVATE.has(word) && !/^(?:homes?|house|mobiles?|family|res)$/.test(word)),
    ) ||
    CONTEST_PAGE_PHRASES.test(text) ||
    CAMPAIGN_PHRASES.some((phrase) => text.includes(` ${phrase} `))
  );
}
