// Reads explicit board-size statements and elected/appointed basis from governing-body page text.
// Handles totals ("seven-member council"), breakdowns ("six council members and a mayor"),
// separate elected heads, consecutive numbered seats (1..k), conflicting statements (returns null),
// and historical past-year statements (never uses past sizes as current board size). Pure.

export type BoardSizeUnitKind =
  'city' | 'county' | 'township' | 'school_district' | 'special_district';

export type BoardSizeHeadMode = 'excl' | 'incl' | 'tot' | 'numbered' | 'num';

export type BoardSizeHit = {
  readonly pattern: string;
  readonly count: number;
  readonly head: 'excl' | 'incl' | 'tot';
  readonly heads: number;
  readonly headLabel: string;
  readonly quote: string;
};

export type NumberedSeatMatch = {
  readonly label: string;
  readonly count: number;
  readonly maxOccurrences: number;
  readonly minOccurrences: number;
};

export type BoardSizePageInput = {
  readonly main: string;
  readonly title?: string | null;
  readonly url: string;
};

export type BoardSizeResult = {
  readonly size: number | null;
  readonly head: BoardSizeHeadMode | null;
  readonly why: string | null;
  readonly hits: readonly BoardSizeHit[];
  readonly numbered: NumberedSeatMatch | null;
  readonly role: 'best' | 'side' | 'num' | null;
};

export type BoardSelectionBasis = {
  readonly appointed: readonly string[];
  readonly elected: readonly string[];
};

const W1 = [
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
] as const;

const WORD_VALUES: ReadonlyMap<string, number> = (() => {
  const map = new Map<string, number>();
  W1.forEach((word, idx) => map.set(word, idx + 2));
  const tens = ['twenty', 'thirty', 'forty', 'fifty'] as const;
  const ones = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] as const;
  tens.forEach((ten, ti) => {
    const base = 20 + 10 * ti;
    map.set(ten, base);
    ones.forEach((one, oi) => {
      map.set(`${ten}-${one}`, base + oi + 1);
      map.set(`${ten} ${one}`, base + oi + 1);
    });
  });
  return map;
})();

const WORD_NUM_ALT = [...WORD_VALUES.keys()].sort((a, b) => b.length - a.length).join('|');
const N_SRC = `(?<n>${WORD_NUM_ALT}|[2-9]|[1-5]\\d)(?:\\s*\\(\\s*(?<p>\\d{1,2})\\s*\\))?`;
const NN_SRC = `(?:${WORD_NUM_ALT}|[2-9]|[1-5]\\d)(?:\\s*\\(\\s*\\d{1,2}\\s*\\))?`;

const MOD =
  "(?:(?!(?:and|or|of|to|new|other|additional|more|remaining|years?|times|staff|full[- ]?time|part[- ]?time|paid|former|different|non-?voting|student|appointed|vacant|open|committee|advisory|associate|charter)\\b)[a-z][a-z'’-]*,?\\s+){0,5}?";

const BODY_BY_KIND: Readonly<Record<BoardSizeUnitKind, string>> = Object.freeze({
  city: '(?:(?:city|town|village|borough|municipal|common|metro|legislative)\\s+)?(?:council|commission|board of (?:alder(?:men|persons|people)|trustees|(?:city |town )?commissioners|select(?:men|persons|board)|supervisors)|board of mayor and alder(?:men|persons)|(?:town|village|city|select) ?board|governing (?:body|board)|legislative body|board)',
  county:
    "(?:county\\s+)?(?:board of (?:county )?(?:commissioners|supervisors|legislators|chosen freeholders)|(?:board of )?commission(?:ers)?(?:['’]? court)?|council|legislature|fiscal court|quorum court|police jury|parish council|county board|assembly|governing (?:body|board)|legislative body|board)",
  township:
    '(?:(?:town|township)\\s+)?(?:board of (?:trustees|supervisors|commissioners|select(?:men|persons|board))|select ?board|(?:town|township) (?:board|council|committee)|council|governing (?:body|board)|committee|board)',
  school_district:
    '(?:(?:local |district |independent |regional |union |consolidated |central |unified )?school (?:board|committee)(?: of (?:education|trustees|directors))?|board of (?:school )?(?:education|trustees|directors|control)|governing board|board)',
  special_district:
    "(?:board of (?:directors|trustees|(?:fire |water |park |port |utility |library )?commissioners|supervisors|managers|governors)|commission|governing (?:body|board)|(?:fire|library|water|park|district|utility|authority|cemetery|hospital)(?:'s)? board|board)",
});

const MEMB =
  '(?:(?:board|council|commission|committee|court)[- ]?members|members|council(?:men|women|persons|people|lors|ors)|commissioners|supervisors|alder(?:men|women|persons|people)|legislators|trustees|select(?:men|women|persons|people|board members)|committee(?:men|persons|people)|directors|freeholders|police jurors|jurors|burgesses|magistrates|justices of the peace|squires|representatives|individuals|citizens|residents|persons|people|voters|electors|landowners|property owners|volunteers|officials|elected officials|seats|governors|managers)';

const HEADW =
  '(?:mayor|county judge(?:/executive)?|judge[- ]executive|judge|(?:town(?:ship)? )?supervisor|(?:village |board |council |town )?president|chair(?:man|person|woman)?|first select(?:man|woman|person)|chief executive|(?:town(?:ship)? )?clerk|(?:town(?:ship)? )?treasurer)';

const SEAT =
  '(?:council[- ]?(?:members|men|women|persons|people|lors|ors)|councilors|council seats|city commissioners|town commissioners|commissioners|supervisors|alder(?:men|women|persons|people)|trustees|select(?:men|women|persons|people|board members)|magistrates|justices of the peace|squires|legislators|directors|freeholders|board members|members(?: of the (?:city |town |village |borough )?(?:council|board|commission))?)';

const BE =
  '(?:consists?|composed|comprised?s?|comprising|made[- ]up|consisting|constituted|is formed)';
const PRE =
  '(?:normally\\s+|currently\\s+|presently\\s+|usually\\s+|the following\\s+|a total of\\s+|exactly\\s+|its\\s+|our\\s+|the\\s+|all\\s+)?';

const OTHER_BASE =
  '\\b(?:planning|zoning|adjustment|appeals|advisory|sub-?committees?|housing|historic|preservation|ethics|personnel|recreation (?:board|commission|committee)|parks? (?:and|&) rec\\w*|tree board|airport|arts?|beautification|review board|civil service|police (?:commission|board|department)|cemetery (?:board|commission)|health (?:board|council|department)|board of (?:health|elections?|equalization|assessors|review|public works|zoning)|economic development|industrial development|development (?:authority|corporation)|downtown|foundation|booster|audit committee|finance committee|pension|retirement|charter (?:commission|review|school)|site council|student council|state (?:board|council|legislature|senate|house)|general assembly|congress|senate|house of representatives|supreme court|cabinet|task force|search committee|department heads|classrooms?|teachers|firefighters|personnel|and)\\b|\\bfoundation\\b|\\bliquor\\b|\\bpolice pension\\b|\\bfire (?:&|and) police\\b|\\bschool board association\\b|\\bstate board\\b';

const OTHER2 = new RegExp(OTHER_BASE.replace('|personnel|and)', '|personnel)'), 'i');

const OTHER_BASIS =
  /\b(?:planning|zoning|adjustment|appeals|advisory|sub-?committees?|housing|historic|preservation|ethics|personnel|recreation (?:board|commission|committee)|parks? (?:and|&) rec\w*|tree board|airport|arts?|beautification|review board|civil service|police (?:commission|board|department)|cemetery (?:board|commission)|health (?:board|council|department)|board of (?:health|elections?|equalization|assessors|review|public works|zoning)|economic development|industrial development|development (?:authority|corporation)|downtown|foundation|booster|audit committee|finance committee|pension|retirement|charter (?:commission|review|school)|site council|student council|state (?:board|council|legislature|senate|house)|general assembly|congress|senate|house of representatives|supreme court|cabinet|task force|search committee|staff|employees|department heads|classrooms?|teachers|firefighters|officers? and)\b/i;

const QUOR2 =
  /\b(?:quorum|majority|affirmative|votes? of|two-thirds|three-fourths|present|attend\w*|signatures?|petition|candidates?|applicants?|applications?|finalists?|nominees|running|filed|vied)\b/i;

const OPT2 =
  /\b(?:adopt\w*|option\w*|may|could|would|should|propos\w*|chang\w*|choos\w*|recommend\w*|if|unless|decid\w*|increas\w*|expand\w*|reduc\w*|many|some|between|other|another|most)\b/i;

const OPEN =
  /^[^.;]{0,40}?\b(?:available|open|vacan\w*|up for|expir\w*|for (?:each|the \w+ (?:spring|fall|election))|running|to be (?:filled|elected))\b/i;

const PART =
  /^[^.;,]{0,45}?\b(?:up for|expire|each (?:election|year)|every (?:other|two)|in (?:odd|even)|vacan\w*|was|were|re-?elected|newly|sworn|attended|voted|present|during one|during 1)\b|^\s*(?:are|is)?\s*(?:elected\s+)?(?:by|from|in)\s+(?:the )?(?:\w+ ){0,2}(?:wards?|districts?|zones?)\b[^.;]{0,40}\b(?:and|while|with)\b/i;

const PER = new RegExp(
  `^[^.;]{0,40}?\\b(?:from|by|for|per|in|designated by|appointed by|representing)\\s+each\\b(?<of>\\s+(?:of\\s+(?:the|its|our|\\w+)\\s+)?${NN_SRC})?`,
  'i',
);

const RANGE = new RegExp(
  `\\b(?:\\d+|${W1.join('|')})\\s*(?:-|–|to|or)\\s*(?:\\d+|${W1.join('|')})(?:\\s+\\w+){0,2}\\s+(?:members?|commissioners|supervisors|trustees|directors|council)\\b|\\b(?:at least|no (?:more|less|fewer) than|not (?:more|less|fewer) than|minimum of|maximum of|up to|between|more than|fewer than|less than)\\b`,
  'i',
);

// Historical & past-years guard: rejects historical sentences like "From 1858 to 1972 the board had 30 members".
const HIST =
  /\b(?:originally|initially|formerly|previously|used to|at that time|first (?:board|council|commission|meeting|election)|was (?:established|created|founded|organized|incorporated|increased|expanded|reduced|changed)|were (?:elected|appointed|named|chosen) (?:in|on)|increased from|expanded from|reduced from|until|prior to|before|named three|(?:in|since|from|by) (?:january |november |april |may )?1[6-9]\d\d (?:the|a|voters|when))\b/i;

const PAST_YEARS_GUARD =
  /\b(?:from|between)\s+(?:1[6-9]\d{2}|20[01]\d|202[0-5])\s+(?:to|through|thru|until|and|-|–)\s+(?:1[6-9]\d{2}|20[01]\d|202[0-5])\b|\b1[6-9]\d{2}\s*[-–]\s*(?:1[6-9]\d{2}|20[01]\d)\b|\b(?:in|during|for)\s+(?:1[6-9]\d{2}|20[01]\d)\b[^.;]{0,80}\b(?:had|was|were|consisted|comprised)\b|\b(?:had|consisted|comprised)\b[^.;]{0,80}\b(?:in|during|from|until|before|prior to)\s+(?:1[6-9]\d{2}|20[01]\d)\b/i;

const MAX_BY_KIND: Readonly<Record<BoardSizeUnitKind, number>> = Object.freeze({
  city: 60,
  county: 120,
  township: 15,
  school_district: 25,
  special_district: 40,
});

const FULL_BY_KIND: Readonly<Record<BoardSizeUnitKind, RegExp>> = Object.freeze({
  city: /council|commission|board|alder|elected at large/i,
  county: /commission|board|council|court|jury|legislature|elected at large/i,
  township: /board|council|select|trustee|supervisor|committee|elected at large/i,
  school_district: /board|committee|trustee|elected at large/i,
  special_district: /board|commission|trustee|director|council|elected at large/i,
});

const WEAK_PATTERNS: ReadonlySet<string> = new Set([
  'n-serve',
  'there-are',
  'n-elected-to',
  'n-make-up',
  'members-of-body',
]);

// Separate elected head counts by state when a page's total includes a separately elected head.
const SEPARATE_HEAD_BY_STATE: Readonly<
  Partial<Record<BoardSizeUnitKind, Readonly<Record<string, number>>>>
> = Object.freeze({
  county: { TX: 1, KY: 1, AR: 0, TN: 0 },
  township: { NY: 1, IL: 1, MI: 3 },
});

const BREAK = new RegExp(
  `\\b(?:(?:an?|the|one|its|our)\\s+(?:\\(1\\)\\s*)?)?(?:[a-z-]+\\s+){0,2}?(?<h>${HEADW})(?<l>(?:\\s*,\\s*(?:the\\s+|an?\\s+)?(?:[a-z-]+\\s+)?${HEADW})*)\\s*,?\\s*(?:and|&|plus|along with|together with)\\s+(?:the\\s+|an?\\s+|its\\s+)?${N_SRC}\\s+${MOD}(?<s>${SEAT}|persons|individuals|elected members)\\b`,
  'gi',
);

const BREAK2 = new RegExp(
  `\\b${N_SRC}\\s+${MOD}(?<s>${SEAT})(?:\\s*\\([^)]{0,40}\\))?\\s*,?\\s*(?:and|&|plus|along with|together with)\\s+(?:the\\s+|an?\\s+|one\\s+|its\\s+)(?:[a-z-]+\\s+){0,3}?(?<h>${HEADW})\\b`,
  'gi',
);

const HEADW_RE = new RegExp(HEADW, 'gi');
const HAS_NUM_RE = new RegExp(`\\d|${W1.join('|')}`, 'i');

const BAD_PAGE =
  /\blibrary\b|foundation|planning|zoning|booster|pension|licens|adult-entertainment|appeals|adjustment|housing authority|park board|state board|recreation commission|cemetery board|economic development|convention|advisory/i;

const BAD_SPECIAL_PAGE =
  /\bfoundation|pension|friends of|\bcity council|county commission|adult.entertainment/i;

const AUTH =
  "(?:the |its |each |their )?(?:[A-Za-z.'’-]+\\s+){0,4}?(?:mayor|council|commission(?:ers)?|county|city|town|township|governor|judge|court|supervisors|state|selectm\\w+|trustees|legislat\\w+|municipalit\\w+|cities|agenc\\w+|entit\\w+|governments?|president|member \\w+|board of education)\\b";

const APPOINTED_1 =
  /\b(?:boards?|members?|trustees|directors|commissioners|commission|managers|governors|council|(?:one|two|three|four|five|six|seven|eight|nine|\d+))\b[^.;:]{0,70}?\b(?:is|are|be|who are|each)\s+(?:\w+\s+){0,2}?appointed\b(?!\s+(?:officials?|officers?|positions?|staff|committees?|chair|as\b|to (?:committees?|various)))/i;

const APPOINTED_2 = new RegExp(`\\bappointed (?:to [^.;]{0,30} )?by ${AUTH}`, 'i');

const APPOINTED_3 =
  /\b(?:an?|the|all|governed by|\w+teen|two|three|four|five|six|seven|eight|nine|ten|\d+)[- ](?:member |person )?appointed (?:board|commission|members|trustees|directors|commissioners|managers|supervisors)\b/i;

const PERSONAL_PAST =
  /\b(?:he|she|his|her|i|was|were|has been|had been|been|recently|first|newly|re-?appointed)\b/i;

const APPOINTED_STAFF_SUBJ =
  /\b(?:committees?|clerk|treasurer|manager|attorney|administrator|superintendent|chief|sheriff|employees?|staff|officers|department|heads|judge is|assessor|engineer|student|liaison|secretary)\b[^.;]{0,60}\bappointed\b/i;

const VACANCY_RE =
  /\b(?:vacan\w*|unexpired|fill(?:ed|ing)? |interim|remainder of|resign\w*|replace)\b/i;

const SEAT_LABELS = [
  'district',
  'ward',
  'place',
  'position',
  'seat',
  'zone',
  'area',
  'post',
  'division',
  'precinct',
  'subdistrict',
  'region',
  'office',
  'beat',
  'sub-district',
] as const;

const ORDINALS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
] as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseWordOrDigit(raw: string): number | null {
  const cleaned = raw
    .replace(/\s*\(.*?\)/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const fromMap = WORD_VALUES.get(cleaned) ?? WORD_VALUES.get(cleaned.replace(/ /g, '-'));
  if (fromMap !== undefined) return fromMap;
  if (/^\d+$/.test(cleaned)) return Number.parseInt(cleaned, 10);
  return null;
}

function extractMatchNumber(match: RegExpExecArray): number | null {
  const rawN = match.groups?.['n'];
  if (rawN === undefined) return null;
  const n = parseWordOrDigit(rawN);
  if (n === null) return null;
  const rawP = match.groups?.['p'];
  if (rawP !== undefined && Number.parseInt(rawP, 10) !== n) return null;
  return n;
}

function splitSentences(text: string): string[] {
  const out: string[] = [];
  const abbrevFixed = text.replace(
    /\b(No|St|Mt|Ft|Dr|Mr|Mrs|Ms|Co|Jr|Sr|Rev|Hon|Dist|Twp)\.(?=\s)/g,
    '$1',
  );
  for (const rawLine of abbrevFixed.split('\n')) {
    const line = rawLine.replace(/‑|–/g, '-').replace(/\s+/g, ' ').trim();
    if (line === '') continue;
    for (const part of line.split(/(?<=[a-z0-9)”"]{2}[.!?])\s+(?=[A-Z“"])/)) {
      if (part.length >= 8 && part.length <= 900) out.push(part);
    }
  }
  return out;
}

function compilePatterns(kind: BoardSizeUnitKind): readonly (readonly [string, RegExp])[] {
  const b = BODY_BY_KIND[kind];
  return [
    [
      'member-body',
      new RegExp(
        `\\b${N_SRC}[- ]+(?:[a-z-]+\\s+){0,2}?(?:member|person|man|seat|trustee|commissioner|director),?\\s+${MOD}(?:${b}|panel)\\b`,
        'gi',
      ),
    ],
    [
      'is-a-n-body',
      new RegExp(
        `\\b${b}\\b[^.;]{0,60}?\\b(?:is|are|as|by)\\s+an?\\s+(?:[a-z-]+\\s+){0,2}?${N_SRC}[- ]+(?:member|person|man|seat)\\s*,?\\s+${MOD}(?:body|panel|group|board|council|commission|committee)\\b`,
        'gi',
      ),
    ],
    [
      'body-of',
      new RegExp(
        `\\b${b}\\b[^.;]{0,110}?\\b${BE}\\s+(?:(?:solely|entirely|currently|presently)\\s+)?(?:of\\s+)?(?:a\\s+)?${PRE}${N_SRC}[- ]+${MOD}${MEMB}\\b`,
        'gi',
      ),
    ],
    [
      'gov-of',
      new RegExp(
        `\\b(?:government|township|town|village|city)\\s+(?:is\\s+)?${BE}\\s+of\\s+${PRE}${N_SRC}\\s+${MOD}${SEAT}\\b`,
        'gi',
      ),
    ],
    [
      'body-has',
      new RegExp(
        `\\b(?<!county )(?<!city )${b}\\b\\s+(?:shall\\s+have|has|have|includes?|totals)\\s+${PRE}${N_SRC}\\s+${MOD}${MEMB}\\b`,
        'gi',
      ),
    ],
    [
      'governed-by',
      new RegExp(
        `\\b(?:governed|administered|led|managed|overseen|directed|represented|served|supervised|run|guided|controlled|headed)\\s+by\\s+(?:an?\\s+|the\\s+|its\\s+|our\\s+)?(?:[a-z-]+\\s+){0,4}?(?:${b}\\s+(?:${BE}\\s+)?of\\s+|${b},?\\s+(?:which|that|who)?\\s*(?:is\\s+)?${BE}\\s+of\\s+)?${PRE}${N_SRC}\\s+${MOD}(?:${MEMB}|board of directors)\\b`,
        'gi',
      ),
    ],
    ['board-of-n', new RegExp(`\\b${b}\\s+of\\s+${N_SRC}\\s+${MOD}${MEMB}\\b`, 'gi')],
    [
      'there-are',
      new RegExp(
        `\\bthere\\s+(?:are|shall\\s+be)\\s+${PRE}${N_SRC}\\s+${MOD}(?!officials|elected officials)(?:${MEMB}|(?:board |council |commission )positions)\\b(?=[^.;]{0,60}\\b(?:on|of|serving|serve|who|that|elected|each)\\b|\\s*[.,])`,
        'gi',
      ),
    ],
    [
      'made-up-of',
      new RegExp(
        `^(?:it is\\s+|we are\\s+|they are\\s+)?${BE}\\s+(?:of\\s+)?(?:a\\s+)?${PRE}${N_SRC}[- ]+${MOD}${MEMB}\\b`,
        'gi',
      ),
    ],
    [
      'it-of',
      new RegExp(
        `\\b(?:it|which|that|and)\\s+(?:is\\s+)?${BE}\\s+of\\s+(?:a\\s+)?${PRE}${N_SRC}[- ]+${MOD}${MEMB}\\b`,
        'gi',
      ),
    ],
    [
      'members-of-body',
      new RegExp(
        `\\b(?:the|our|all|its|each of the|one of the|by the)\\s+${N_SRC}\\s+${MOD}(?:members|seats|trustees|directors|commissioners|supervisors)\\s+(?:of|on)\\s+(?:the\\s+|our\\s+)?(?:[A-Z][\\w.'’-]*\\s+){0,5}?${b}\\b`,
        'gi',
      ),
    ],
    [
      'n-make-up',
      new RegExp(
        `\\b${N_SRC}\\s+${MOD}(?:${MEMB}|positions)(?:,[^,.;]{0,60},)?\\s+(?:that\\s+)?(?:make ?up|comprise|constitute|form|serve on|sit on)\\s+(?:the\\s+|our\\s+)?(?:[\\w.'’-]+\\s+){0,5}?${b}\\b`,
        'gi',
      ),
    ],
    [
      'totaling',
      new RegExp(
        `\\b${b}\\b[^.;]{0,120}?\\btotal(?:ing|s| of)?\\s+${N_SRC}\\s+${MOD}${MEMB}\\b`,
        'gi',
      ),
    ],
    [
      'n-serve',
      new RegExp(
        `\\b(?:the|our|all|its|has|with|by|elects?|electing|elected|which|where)\\s+${N_SRC}\\s+${MOD}${SEAT}\\b(?=[^.;]{0,60}\\b(?:elected|serve|serves|serving|represent|make up|comprise|constitute|who|are|each|form|must|establish\\w*|set|act)\\b|\\s*[.,(])`,
        'gi',
      ),
    ],
    [
      'n-elected-to',
      new RegExp(
        `^${N_SRC}\\s+${MOD}${SEAT}\\s+(?:are|is|serve)\\s+(?:elected|chosen)?\\s*(?:at[- ]large|to (?:serve )?(?:staggered |overlapping |alternating )?\\w+[- ]year)`,
        'gi',
      ),
    ],
  ];
}

const PATTERNS_BY_KIND: Readonly<
  Record<BoardSizeUnitKind, readonly (readonly [string, RegExp])[]>
> = Object.freeze({
  city: compilePatterns('city'),
  county: compilePatterns('county'),
  township: compilePatterns('township'),
  school_district: compilePatterns('school_district'),
  special_district: compilePatterns('special_district'),
});

const TAIL_HEAD_AFTER_OFFICIALS = new RegExp(
  `^\\s*(?:-|:|,|\\()\\s*(?:an?|one|two|three|four|five|six|seven|eight|nine|\\d+|the|including)\\s+(?:[a-z-]+\\s+)?${HEADW}`,
  'i',
);

const TAIL_SPLIT_SEAT = new RegExp(
  `^[^.;]{0,160}?\\b(?:and|while|with)\\s+(?:the (?:other|remaining) )?${NN_SRC}\\s+${MOD}(?:${SEAT}|members|are|is|at)\\b`,
  'i',
);

const TAIL_ADD_MEMB = new RegExp(
  `^[^.;]{0,30}?,?\\s*(?:and|plus)\\s+${NN_SRC}\\s+${MOD}${MEMB}\\b`,
  'i',
);

function shouldCutHit(
  kind: BoardSizeUnitKind,
  sentence: string,
  start: number,
  end: number,
  patternName: string,
  ownWords: readonly string[],
): boolean {
  const span = sentence.slice(Math.max(0, start - 70), end + 45);
  let sp2 = span;
  if (kind === 'special_district') {
    for (const w of ownWords) {
      sp2 = sp2.replace(new RegExp(`\\b${escapeRegExp(w)}\\w{0,2}\\b`, 'gi'), ' ');
    }
  }
  if (OTHER2.test(sp2) || RANGE.test(span)) return true;
  if (kind !== 'special_district' && /\blibrary board|\blibrary trustees/i.test(span)) return true;
  const beforeSlice = sentence.slice(
    Math.max(0, start - 60),
    start + (patternName !== 'governed-by' ? 0 : 12),
  );
  if (
    /\beach (?:of the )?(?:\w+ )?(?:ward|district|precinct|county|city|town)s?\b[^.;]{0,25}$|\b(?:are|were) each\b[^.;]{0,20}$|\bdistricts are\b[^.;]{0,20}$/i.test(
      beforeSlice,
    )
  ) {
    return true;
  }
  if (
    /\b(?:association|league|federation|state(?:wide)?|national|all \w+teen)\b/i.test(
      sentence.slice(Math.max(0, start - 10), end + 25),
    )
  ) {
    return true;
  }
  if (
    patternName !== 'member-body' &&
    patternName !== 'is-a-n-body' &&
    QUOR2.test(sentence.slice(Math.max(0, start - 40), end + 30))
  ) {
    return true;
  }
  if (
    (patternName === 'member-body' || patternName === 'is-a-n-body') &&
    /\bquorum|\bpresent\b/i.test(sentence.slice(Math.max(0, start - 30), end + 20))
  ) {
    return true;
  }
  if (
    /\b(?:zone|district|position|seat|ward|place|area|no\.?|number|post)\s*#?\s*$|#\s*$/i.test(
      sentence.slice(Math.max(0, start - 14), start),
    )
  ) {
    return true;
  }
  if (
    patternName === 'governed-by' &&
    /represented by/i.test(sentence.slice(Math.max(0, start - 2), end)) &&
    /\b(?:two|2)\b/i.test(sentence.slice(start, end))
  ) {
    return true;
  }
  const histWindow = sentence.slice(Math.max(0, start - 80), end + 60);
  if (
    HIST.test(histWindow) ||
    PAST_YEARS_GUARD.test(sentence) ||
    OPT2.test(sentence.slice(Math.max(0, start - 60), start + 10).replace(/\w+$/, ''))
  ) {
    return true;
  }
  if (
    (kind === 'township' || kind === 'city') &&
    /\bcounty (?:board|commission|council|legislature)|school (?:board|district|committee)|board of education/i.test(
      sentence.slice(Math.max(0, start - 90), end + 30),
    )
  ) {
    return true;
  }
  if (
    kind === 'county' &&
    /\b(?:city|town|village|township) (?:council|board|commission)|school (?:board|district)|board of education/i.test(
      sentence.slice(Math.max(0, start - 90), end + 30),
    )
  ) {
    return true;
  }
  if (
    kind === 'school_district' &&
    patternName !== 'member-body' &&
    /\b(?:city|town|county|village) (?:council|board of (?:supervisors|commissioners)|commission)\b/i.test(
      sentence.slice(Math.max(0, start - 60), end + 30),
    )
  ) {
    return true;
  }
  return false;
}

/** Finds explicit board-size statements in page text for `kind`. */
export function extractBoardSizeHits(
  kind: BoardSizeUnitKind,
  text: string,
  ownWords: readonly string[] = [],
): BoardSizeHit[] {
  const out: BoardSizeHit[] = [];
  const maxSeats = MAX_BY_KIND[kind];

  for (const s of splitSentences(text)) {
    if (s.length > 600 || !HAS_NUM_RE.test(s)) continue;
    // 1. A breakdown ("mayor and six council members") wins over a total in the same sentence.
    let breakdown: BoardSizeHit | null = null;
    for (const rx of [BREAK, BREAK2]) {
      rx.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = rx.exec(s)) !== null) {
        const n = extractMatchNumber(match);
        const start = match.index;
        const end = start + match[0].length;
        if (n === null || n > maxSeats || shouldCutHit(kind, s, start, end, 'break', ownWords)) {
          continue;
        }
        if (
          /\b(?:meeting|minutes|agenda|motion|absent|20\d\d)\b/i.test(s) &&
          !/consist|compris|compos|elect|govern|made up/i.test(s)
        ) {
          continue;
        }
        if (rx === BREAK2 && PART.test(s.slice(end))) continue;
        if (kind === 'school_district' || kind === 'special_district') continue;
        const extraList = match.groups?.['l'] ?? '';
        const heads = 1 + (extraList.match(HEADW_RE) ?? []).length;
        breakdown = {
          pattern: 'breakdown',
          count: n,
          head: 'excl',
          heads,
          headLabel: (match.groups?.['h'] ?? '').toLowerCase(),
          quote: s.slice(Math.max(0, start - 60), end + 80).trim(),
        };
        break;
      }
      if (breakdown !== null) break;
    }
    if (breakdown !== null) {
      out.push(breakdown);
      continue;
    }

    for (const [patternName, rx] of PATTERNS_BY_KIND[kind]) {
      rx.lastIndex = 0;
      let got = false;
      let match: RegExpExecArray | null;
      while ((match = rx.exec(s)) !== null) {
        const n = extractMatchNumber(match);
        const start = match.index;
        const end = start + match[0].length;
        if (
          n === null ||
          n > maxSeats ||
          shouldCutHit(kind, s, start, end, patternName, ownWords)
        ) {
          continue;
        }
        const tail = s.slice(end);
        if (/officials$/i.test(match[0]) && TAIL_HEAD_AFTER_OFFICIALS.test(tail)) continue;
        if (/seats$/i.test(match[0]) && OPEN.test(tail)) continue;
        if (WEAK_PATTERNS.has(patternName) && PART.test(tail)) continue;
        if ((patternName === 'there-are' || patternName === 'body-has') && OPEN.test(tail)) {
          continue;
        }
        const perMatch = PER.exec(tail);
        let mult = 1;
        if (perMatch !== null) {
          const ofPart = perMatch.groups?.['of'];
          if (ofPart !== undefined && n <= 4) {
            const stripped = ofPart.replace(/^\s*(?:of\s+(?:the|its|our|\w+)\s+)?/i, '');
            mult = parseWordOrDigit(stripped) ?? 0;
          } else if (n <= 4) {
            continue;
          }
          if (mult === 0) continue;
        }
        if (
          WEAK_PATTERNS.has(patternName) &&
          TAIL_SPLIT_SEAT.test(tail) &&
          !/\bof (?:whom|which)\b/i.test(tail.slice(0, 60))
        ) {
          continue;
        }
        if (TAIL_ADD_MEMB.test(tail) && !/\bof (?:whom|which)|:|-|\(/i.test(tail.slice(0, 40))) {
          continue;
        }
        let head: 'excl' | 'incl' | 'tot' = 'tot';
        if (
          /\b(?:including|includes|one of whom is|and one of)\s+(?:the\s+|an?\s+|its\s+)?(?:[a-z]+\s+){0,2}?(?:mayor|chair|president|supervisor|county judge)/i.test(
            s.slice(start),
          ) ||
          /^\s*(?:,|:|-|\(|which includes?|including|made up of)+\s*(?:the\s+|an?\s+|one\s+)?(?:[a-z]+\s+)?(?:mayor|chair|supervisor|president|county judge|first select\w+)\b/i.test(
            tail,
          ) ||
          /\bmayor (?:is|serves as) (?:a member|also a (?:voting )?member)/i.test(s)
        ) {
          head = 'incl';
        }
        out.push({
          pattern: patternName,
          count: n * mult,
          head,
          heads: 0,
          headLabel: '',
          quote: s.slice(Math.max(0, start - 60), end + 80).trim(),
        });
        got = true;
        break;
      }
      if (got) break;
    }
  }
  return out;
}

/** Finds consecutive numbered seat labels 1..k on a roster page when no at-large seats appear. */
export function extractNumberedSeats(
  kind: BoardSizeUnitKind,
  text: string,
  state?: string | null,
): NumberedSeatMatch | null {
  if (kind === 'county' && (state === 'TN' || state === 'IL' || state === 'CT' || state === 'VT')) {
    return null;
  }
  if (/\bat[- ]large\b/i.test(text)) return null;
  let best: NumberedSeatMatch | null = null;

  for (const label of SEAT_LABELS) {
    const counts = new Map<number, number>();
    const numRe = new RegExp(
      `\\b${label}\\s*(?:no\\.?|number|#|:|-)?\\s*(\\d{1,2})\\b(?!\\s*(?:st|nd|rd|th|/)|:\\d)`,
      'gi',
    );
    let m: RegExpExecArray | null;
    while ((m = numRe.exec(text)) !== null) {
      const n = Number.parseInt(m[1] ?? '0', 10);
      if (n >= 1 && n <= 60) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    ORDINALS.forEach((ord, idx) => {
      const n = idx + 1;
      const ordRe = new RegExp(`\\b(?:${ord}|${String(n)}(?:st|nd|rd|th))\\s+${label}\\b`, 'gi');
      const found = (text.match(ordRe) ?? []).length;
      if (found > 0) counts.set(n, (counts.get(n) ?? 0) + found);
    });
    let k = 0;
    while (counts.has(k + 1)) k += 1;
    if (k >= 3 && counts.size === k) {
      const vals = [...counts.values()];
      const maxOccurrences = Math.max(...vals);
      const minOccurrences = Math.min(...vals);
      if (best === null || k > best.count) {
        best = { label, count: k, maxOccurrences, minOccurrences };
      }
    }
  }

  if (best === null) return null;
  const { label, count, maxOccurrences, minOccurrences } = best;
  if ((label === 'ward' || label === 'region' || label === 'division') && minOccurrences !== 1) {
    return null;
  }
  if (label === 'ward' && count <= 4) return null;
  if (label === 'precinct' && count !== 4) return null;
  if (
    minOccurrences >= 3 &&
    maxOccurrences === minOccurrences &&
    (label === 'district' || label === 'ward' || label === 'zone' || label === 'area')
  ) {
    return null;
  }
  if (count <= 3 && minOccurrences >= 3) return null;
  return best;
}

/** Extracts sentences stating the board is appointed vs elected. */
export function boardSelectionBasis(kind: BoardSizeUnitKind, text: string): BoardSelectionBasis {
  const appointed: string[] = [];
  const elected: string[] = [];
  for (const s of splitSentences(text)) {
    if (
      /\bappointed\b|board of managers/i.test(s) &&
      !VACANCY_RE.test(s) &&
      !APPOINTED_STAFF_SUBJ.test(s)
    ) {
      if (OTHER_BASIS.test(s) && kind !== 'special_district') {
        // skip subcommittee/other body
      } else if (/board of managers/i.test(s) && kind === 'school_district') {
        appointed.push(s.slice(0, 260));
      } else if (PERSONAL_PAST.test(s)) {
        // skip individual appointment biography
      } else if (/\bappointed or elected\b|\belected or appointed\b|\bor appointed\b/i.test(s)) {
        // skip ambiguous disjunction
      } else if (
        APPOINTED_1.test(s) ||
        APPOINTED_2.test(s) ||
        (APPOINTED_3.test(s) && kind === 'special_district')
      ) {
        appointed.push(s.slice(0, 260));
      }
    }
    if (
      /\b(?:is|are|be|by|of|an?|the|locally|publicly|duly|popularly|directly|each|who|\d|two|three|four|five|six|seven|eight|nine)[, -]+(?:\w+[- ,]+){0,2}?elected\b/i.test(
        s,
      ) &&
      /\b(?:members?|board|commissioners|supervisors|trustees|directors|council\w*|alder\w+)\b/i.test(
        s,
      ) &&
      !PERSONAL_PAST.test(s) &&
      !/elected (?:chair|president|officers|officials?\b(?!.*board))/i.test(s)
    ) {
      elected.push(s.slice(0, 200));
    }
  }
  return { appointed, elected };
}

function combineHits(
  kind: BoardSizeUnitKind,
  state: string,
  hits: readonly BoardSizeHit[],
  numbered: NumberedSeatMatch | null,
): {
  readonly size: number | null;
  readonly head: BoardSizeHeadMode | null;
  readonly why: string | null;
} {
  if (hits.length === 0) return { size: null, head: null, why: null };
  const exclCounts = new Set(hits.filter((h) => h.head === 'excl').map((h) => h.count));
  const totals = hits.filter((h) => h.head !== 'excl');
  const strongTotals = new Set(
    totals.filter((h) => !WEAK_PATTERNS.has(h.pattern)).map((h) => h.count),
  );
  const effectiveTotals =
    strongTotals.size > 0 ? strongTotals : new Set(totals.map((h) => h.count));
  const hasIncl = totals.some((h) => h.head === 'incl');
  const maxHeads = Math.max(0, ...hits.map((h) => h.heads));

  let size: number | null = null;
  let head: BoardSizeHeadMode | null = null;
  let why: string | null = null;

  if (exclCounts.size === 1) {
    const e = [...exclCounts][0] as number;
    const allowedTotals = new Set([e, e + 1, e + maxHeads]);
    if (effectiveTotals.size === 0 || [...effectiveTotals].every((t) => allowedTotals.has(t))) {
      size = e;
      head = 'excl';
    } else {
      why = 'conflict';
    }
  } else if (exclCounts.size === 0 && effectiveTotals.size === 1) {
    const t = [...effectiveTotals][0] as number;
    const sep = SEPARATE_HEAD_BY_STATE[kind]?.[state] ?? 0;
    if (kind === 'city' && (hasIncl || (state === 'TX' && (t === 5 || t === 7 || t === 9)))) {
      size = t - 1;
      head = 'incl';
    } else if (kind === 'county' && sep > 0 && (hasIncl || state === 'TX')) {
      size = t > 4 || state !== 'TX' ? t - sep : t;
      head = 'incl';
    } else if (kind === 'township' && sep > 0 && t >= 5) {
      size = t - sep;
      head = 'incl';
    } else {
      size = t;
      head = 'tot';
    }
  } else {
    why = 'conflict';
  }

  if (size !== null && numbered !== null && numbered.count !== size) {
    if (kind === 'county' && state === 'KY') {
      size = numbered.count;
      head = 'num';
    } else if (numbered.count > size) {
      size = null;
      why = 'numbers disagree';
    }
  }

  return { size, head, why };
}

const SCHOOL_DISTRICT_MODIFIERS: ReadonlySet<string> = new Set([
  'the',
  'our',
  'your',
  'current',
  'regional',
  'local',
  'town',
  'city',
  'village',
  'borough',
  'township',
  'county',
  'of',
  'joint',
  'union',
  'supervisory',
  'superintendency',
  'cooperative',
  'public',
  'district',
  'school',
  'schools',
  'elementary',
  'high',
  'middle',
  'unified',
  'consolidated',
  'central',
  'independent',
  'community',
  'area',
  'exempted',
  'free',
  'common',
  'special',
  'annual',
  'board',
  'committee',
  'education',
  'directors',
  'trustees',
  'members',
]);

const NAMED_SCHOOL_COMMITTEE_RE =
  /\b([A-Z][A-Za-z.'-]+(?:[\s-][A-Z][A-Za-z.'-]+){0,4})\s+(?:(?:Regional|Union|Consolidated|Central|Unified|Local|Joint|Superintendency|Supervisory)\s+)*(?:School\s+(?:Committee|Board|District)|Board\s+of\s+(?:Education|School\s+Directors|Trustees))\b/g;

function properSchoolTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2 && !SCHOOL_DISTRICT_MODIFIERS.has(w) && !/^\d+$/.test(w));
}

/**
 * Returns true when `line` names a school committee, school board, or school district whose
 * proper-noun prefix does not belong to `unitName` (for example a member town's local committee
 * or a second regional district sharing the same website).
 */
export function isForeignSchoolCommitteeHeading(line: string, unitName: string): boolean {
  const cleaned = line.replace(/^#{1,6}\s+/, '').trim();
  if (cleaned === '' || cleaned.length > 140) return false;
  const ownTokens = new Set(properSchoolTokens(unitName));
  if (ownTokens.size === 0) return false;

  const isRegionalHyphen = /\bregional\b/i.test(unitName) && /[A-Za-z]+-[A-Za-z]+/.test(unitName);
  const hyphenSides = isRegionalHyphen
    ? (unitName
        .toLowerCase()
        .match(/\b([a-z]{3,})-([a-z]{3,})\b/)
        ?.slice(1, 3) ?? [])
    : [];

  NAMED_SCHOOL_COMMITTEE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let sawOwn = false;
  let sawForeign = false;
  while ((match = NAMED_SCHOOL_COMMITTEE_RE.exec(cleaned)) !== null) {
    const prefix = match[1] ?? '';
    const tokens = properSchoolTokens(prefix);
    if (tokens.length === 0) continue;
    const allOwn = tokens.every((t) => ownTokens.has(t));
    if (!allOwn) {
      sawForeign = true;
      continue;
    }
    // For a multi-town hyphenated regional district (e.g. "Alpha-Beta Regional School District"),
    // a heading for just one town ("Alpha School Committee" without "Regional" or "Beta") is a
    // member town's committee, not the regional board.
    if (
      hyphenSides.length === 2 &&
      !/\bregional\b/i.test(match[0]) &&
      tokens.length === 1 &&
      hyphenSides.includes(tokens[0] ?? '')
    ) {
      sawForeign = true;
      continue;
    }
    sawOwn = true;
  }
  return sawForeign && !sawOwn;
}

/**
 * Cuts page text to the section belonging to `unitName` when a page serves two school districts
 * or committees. Stops at the first heading/line naming a second district once our own section
 * has begun, and skips any leading section headed by a foreign district.
 */
export function sliceTextForSchoolDistrict(text: string, unitName: string): string {
  if (unitName.trim() === '') return text;
  const rawLines = text.split('\n');
  const ownTokens = properSchoolTokens(unitName);
  const matchesOwnDistrict = (line: string): boolean => {
    if (ownTokens.length === 0) return false;
    const lower = line.toLowerCase();
    return ownTokens.every((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`).test(lower));
  };

  let skippingForeign = false;
  let sawOwnOrContent = false;
  const kept: string[] = [];

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    const isShortHeading =
      trimmed !== '' &&
      (trimmed.startsWith('#') || (trimmed.length <= 100 && !/[.!?]$/.test(trimmed)));
    if (isShortHeading && isForeignSchoolCommitteeHeading(trimmed, unitName)) {
      if (sawOwnOrContent) {
        break;
      }
      skippingForeign = true;
      continue;
    }
    if (skippingForeign) {
      if (isShortHeading && matchesOwnDistrict(trimmed)) {
        skippingForeign = false;
        sawOwnOrContent = true;
        kept.push(raw);
      }
      continue;
    }
    if (trimmed !== '') {
      if (matchesOwnDistrict(trimmed) || kept.length > 0) {
        sawOwnOrContent = true;
      }
    }
    kept.push(raw);
  }
  return kept.join('\n');
}

const COURT_BODY_RE =
  '(?:(?:state|county|district|municipal|probate|superior|circuit|magistrate|justice|family|juvenile|city|town|village)\\s+)?court';
const COURT_JUDGE_RE =
  '(?:(?:state|county|district|municipal|probate|superior|circuit|magistrate|associate|full[- ]?time|elected|presiding|chief)\\s+)*judges?';

const COURT_SIZE_PATTERNS: readonly (readonly [string, RegExp])[] = [
  [
    'court-of',
    new RegExp(
      `\\b${COURT_BODY_RE}\\b[^.;]{0,90}?\\b(?:${BE}\\s+(?:of\\s+)?|(?:has|have|includes?|totals|bench of)\\s+)${PRE}${N_SRC}\\s+${MOD}${COURT_JUDGE_RE}\\b`,
      'gi',
    ),
  ],
  ['court-n-judge', new RegExp(`\\b${N_SRC}[- ]+judge\\s+${COURT_BODY_RE}\\b`, 'gi')],
  [
    'court-there-are',
    new RegExp(
      `\\bthere\\s+(?:are|shall\\s+be)\\s+${PRE}${N_SRC}\\s+${MOD}${COURT_JUDGE_RE}\\b`,
      'gi',
    ),
  ],
  [
    'court-n-serve',
    new RegExp(
      `\\b(?:the|our|all|with|elects?)\\s+${N_SRC}\\s+${MOD}${COURT_JUDGE_RE}\\b(?=[^.;]{0,60}\\b(?:serve|serving|elected|sit|preside|hear|on\\s+the\\s+bench)\\b|\\s*[.,])`,
      'gi',
    ),
  ],
];

/** Extracts explicit judge-count statements from a local court page. */
export function extractCourtSizeHits(text: string): BoardSizeHit[] {
  const out: BoardSizeHit[] = [];
  for (const s of splitSentences(text)) {
    if (s.length > 600 || !HAS_NUM_RE.test(s)) continue;
    if (
      /\b(?:supreme court|court of appeals|appellate court|federal court|u\.?s\.? district court)\b/i.test(
        s,
      )
    ) {
      continue;
    }
    if (HIST.test(s) || PAST_YEARS_GUARD.test(s) || RANGE.test(s) || QUOR2.test(s)) continue;
    for (const [patternName, rx] of COURT_SIZE_PATTERNS) {
      rx.lastIndex = 0;
      const match = rx.exec(s);
      if (match === null) continue;
      const n = extractMatchNumber(match);
      if (n === null || n < 2 || n > 40) continue;
      const start = match.index;
      const end = start + match[0].length;
      out.push({
        pattern: patternName,
        count: n,
        head: 'tot',
        heads: 0,
        headLabel: '',
        quote: s.slice(Math.max(0, start - 60), end + 80).trim(),
      });
      break;
    }
  }
  return out;
}

function isBadPageForKind(kind: BoardSizeUnitKind, page: BoardSizePageInput): boolean {
  const pathPart = page.url.split('//').pop()?.split('/').slice(1).join(' ') ?? '';
  const combined = `${(page.title ?? '').slice(0, 70)} ${pathPart.replace(/[-_/%]/g, ' ')}`;
  return (kind === 'special_district' ? BAD_SPECIAL_PAGE : BAD_PAGE).test(combined);
}

/**
 * Reads the board size for a governing body from its roster page (`best`), falling back to side
 * pages (`sides`) only when `best` is silent. Returns `size: null` when statements disagree, when
 * the page is silent, or when only historical past-year counts appear.
 */
export function readBoardSizeFromPages(input: {
  readonly kind: BoardSizeUnitKind;
  readonly state: string;
  readonly mayorOnBoard?: boolean;
  readonly best: BoardSizePageInput;
  readonly sides?: readonly BoardSizePageInput[];
  readonly unitName?: string;
  readonly court?: boolean;
}): BoardSizeResult {
  const { kind, state, best, sides = [], unitName = '', court = false } = input;
  const ownWords = (unitName.match(/[A-Za-z]{4,}/g) ?? []).filter(
    (w) => !['county', 'city', 'district', 'board'].includes(w.toLowerCase()),
  );

  const prepareMain = (rawMain: string): string =>
    kind === 'school_district' && unitName !== ''
      ? sliceTextForSchoolDistrict(rawMain, unitName)
      : rawMain;

  const sequence: readonly (readonly [BoardSizePageInput, 'best' | 'side'])[] = [
    [best, 'best'],
    ...sides.map((s) => [s, 'side'] as const),
  ];

  for (const [page, role] of sequence) {
    if (!court && isBadPageForKind(kind, page)) continue;
    const mainText = prepareMain(page.main);
    if (court) {
      const courtHits = extractCourtSizeHits(mainText);
      const counts = new Set(courtHits.map((h) => h.count));
      if (counts.size === 1) {
        return {
          size: [...counts][0] as number,
          head: 'tot',
          why: null,
          hits: courtHits,
          numbered: null,
          role,
        };
      }
      if (counts.size > 1) {
        return { size: null, head: null, why: 'conflict', hits: courtHits, numbered: null, role };
      }
      continue;
    }
    let hits = extractBoardSizeHits(kind, mainText, ownWords);
    const numbered = extractNumberedSeats(kind, mainText, state);
    if (role === 'side') {
      hits = hits.filter(
        (h) =>
          (h.pattern !== 'there-are' && h.pattern !== 'n-elected-to') ||
          FULL_BY_KIND[kind].test(h.quote),
      );
    }
    const combined = combineHits(kind, state, hits, numbered);
    if (combined.size !== null || combined.why !== null) {
      return { ...combined, hits, numbered, role };
    }
  }

  if (court) {
    return { size: null, head: null, why: null, hits: [], numbered: null, role: null };
  }

  const numberedMatches = [best, ...sides]
    .filter((p) => !isBadPageForKind(kind, p))
    .map((p) => extractNumberedSeats(kind, prepareMain(p.main), state))
    .filter((n): n is NumberedSeatMatch => n !== null);
  const distinctCounts = new Set(numberedMatches.map((n) => n.count));
  if (numberedMatches.length > 0 && distinctCounts.size === 1) {
    const first = numberedMatches[0] as NumberedSeatMatch;
    return {
      size: first.count,
      head: 'numbered',
      why: null,
      hits: [],
      numbered: first,
      role: 'num',
    };
  }

  return { size: null, head: null, why: null, hits: [], numbered: null, role: null };
}
