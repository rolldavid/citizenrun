// North Carolina's contest map (PIPE-filings contest maps): the State Board's contest names placed on
// the offices of the state's stage outputs. Each rule reads the normalised contest name; the county
// a rule names scopes its jurisdiction. A rule places a row only when exactly one office qualifies
// (an office with an election on the row's date wins a tie of several); otherwise the row's office
// hint is null and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';

export type ContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** A district or seat label as the file writes it: `DISTRICT 04`, `DIST 1 SEAT 1`, `WARD 2`, `SEAT 3`, `AREA I`. */
const DISTRICT = String.raw`(?<district>(?:district|dist|ward|seat|area) [a-z0-9]+(?: seat [a-z0-9]+)?)`;
/** The rest of a contest name after its body: a district label, or other words (`at-large`, `central district`). */
const TAIL = String.raw`(?: (?:${DISTRICT}|[^()]+?))?`;
/** A trailing note in parentheses: `(UNEXPIRED)`, `(NORTH)`. */
const NOTE = String.raw`(?: \([^()]*\))?`;

function rx(source: string): RegExp {
  return new RegExp(`^${source}$`, 'u');
}

function named(m: RegExpExecArray, group: string): string {
  return m.groups?.[group] ?? '';
}

/** Jurisdictions of `kind` whose normalised name is one of `names`. */
function jurisdictionsNamed(
  parse: ParseContext,
  kind: string,
  names: readonly string[],
): ContestJurisdiction[] {
  const wanted = new Set(names);
  return parse.jurisdictions.filter(
    (unit) => unit.kind === kind && wanted.has(normaliseOfficeText(unit.name)),
  );
}

/** The offices of the given jurisdictions that pass `keep`. */
function officesIn(
  parse: ParseContext,
  units: readonly ContestJurisdiction[],
  keep: (office: ContestOffice) => boolean,
): ContestOffice[] {
  const keys = new Set(units.map((unit) => unit.key));
  return parse.offices.filter((office) => keys.has(office.jurisdictionKey) && keep(office));
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** The number a title or label ends with (`district 012` is 12), or null. */
function trailingNumber(text: string): number | null {
  const match = /(\d+)$/u.exec(text);
  return match === null ? null : Number(match[1]);
}

/** Offices of a state-wide body by type whose title ends with the label's district number. */
function districtSeat(officeTypeId: string) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = trailingNumber(named(m, 'district'));
    if (number === null) {
      return null;
    }
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === officeTypeId &&
          trailingNumber(normaliseOfficeText(office.title)) === number,
      ),
      row,
      parse,
    );
  };
}

/** A body's offices narrowed by the contest's seat words: `at large` or the district label the title ends with. */
function bySeat(offices: readonly ContestOffice[], seatWords: string): ContestOffice[] {
  if (offices.length <= 1) {
    return [...offices];
  }
  const words = seatWords.replaceAll('-', ' ').trim();
  if (words === '') {
    return [...offices];
  }
  return offices.filter((office) =>
    normaliseOfficeText(office.title).replaceAll('-', ' ').endsWith(words),
  );
}

/** The words of a contest name after a matched body, without a trailing note. */
function seatWordsOf(m: RegExpExecArray, body: string): string {
  const rest = m[0].slice(m[0].lastIndexOf(body) + body.length);
  return rest.replace(/\([^()]*\)$/u, '').trim();
}

// Office titles from the North Carolina rows of data/local-contests.yaml and the
// corresponding whole-unit TIGER layer for an expressly at-large contest.
const BOARD_INVENTORY = new Map([
  ['county-commission', { title: 'board of commissioners', layer: 'county' }],
  ['school-board', { title: 'board of education', layer: 'unsd' }],
  ['city-council', { title: 'council', layer: 'place' }],
]);

/**
 * The inventory writes a numbered district as a padded label (Board of Commissioners, 002).
 * The State Board writes DISTRICT 02. Require the same seat in the title and the district,
 * even when the inventory contains just one member of the board.
 */
function boardSeat(
  offices: readonly ContestOffice[],
  m: RegExpExecArray,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const words = seatWordsOf(m, named(m, 'body'));
  if (!offices.some((o) => /^parent_fallback:.*:\d{3}$/u.test(o.districtKey))) {
    return pickOne(bySeat(offices, words), row, parse);
  }

  const [first] = offices;
  if (first === undefined || offices.some((o) => o.jurisdictionKey !== first.jurisdictionKey)) {
    return null;
  }
  const unit = parse.jurisdictions.find((j) => j.key === first.jurisdictionKey);
  const board = BOARD_INVENTORY.get(first.officeTypeId);
  if (unit === undefined || board === undefined || m[0].endsWith(')')) {
    return null;
  }
  if (first.officeTypeId === 'city-council' && !named(m, 'body').includes('council')) {
    return null;
  }
  const county = named(m, 'county');
  if (
    county !== '' &&
    row.jurisdiction_text !== null &&
    normaliseOfficeText(row.jurisdiction_text).replace(/ county$/u, '') !== county
  ) {
    return null;
  }
  const title = normaliseOfficeText(unit.name) + ' ' + board.title;
  const seat = words.replace(/^member /u, '');
  const number = /^(?:district|ward) (\d{1,3})$/u.exec(seat)?.[1];
  const code = number?.padStart(3, '0') ?? '';
  if (code === '000' || (code === '' && seat !== 'at-large' && seat !== 'at large')) {
    return null;
  }
  const matches = offices.filter((office) =>
    code === ''
      ? office.districtKey.startsWith(`tiger:${board.layer}:37`)
      : office.districtKey === `parent_fallback:${unit.key}:${code}`,
  );
  const [only] = matches;
  if (matches.length !== 1 || only === undefined || only.placeholder) {
    return null;
  }
  const district = parse.districts.find((d) => d.key === only.districtKey);
  return district?.jurisdictionKey === unit.key &&
    district.name === (code === '' ? unit.name : `${unit.name} ${code}`) &&
    normaliseOfficeText(only.title) === (code === '' ? title : `${title}, ${code}`)
    ? only.slug
    : null;
}

/** The county jurisdiction a contest names (`durham` is `Durham County`). */
function countyNamed(parse: ParseContext, county: string): ContestJurisdiction[] {
  return jurisdictionsNamed(parse, 'county', [`${county} county`]);
}

const MUNICIPAL_BODY =
  'board of commissioners|board of aldermen|city council|town council|village council|council members?|councilmember|councilman|council|commissioners?|aldermen|mayor';

/** The contest rules, in the order they are tried. */
export const NC_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`us senate${NOTE}`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ),
  },
  {
    id: 'us-house',
    test: rx(String.raw`us house of representatives ${DISTRICT}${NOTE}`),
    resolve: districtSeat('us-house'),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`nc state senate ${DISTRICT}${NOTE}`),
    resolve: districtSeat('state-senate'),
  },
  {
    id: 'state-house',
    test: rx(String.raw`nc house of representatives ${DISTRICT}${NOTE}`),
    resolve: districtSeat('state-house'),
  },
  {
    id: 'county-row-office',
    test: rx(
      String.raw`(?<county>.+?) county (?<office>sheriff|clerk of superior court|register of deeds)${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const county = named(m, 'county');
      const title = `${county} county ${named(m, 'office')}`;
      return pickOne(
        officesIn(
          parse,
          countyNamed(parse, county),
          (office) => normaliseOfficeText(office.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?<county>.+?) county (?<body>board of commissioners|bd of commissioners)${TAIL}${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const offices = officesIn(
        parse,
        countyNamed(parse, named(m, 'county')),
        (office) => office.officeTypeId === 'county-commission',
      );
      return boardSeat(offices, m, row, parse);
    },
  },
  {
    id: 'school-board',
    test: rx(String.raw`(?<unit>.+?) (?:schools )?(?<body>board of education)${TAIL}${NOTE}`),
    resolve: (m, row, parse) => {
      const unit = named(m, 'unit');
      const isBoard = (office: ContestOffice): boolean => office.officeTypeId === 'school-board';
      const byName = officesIn(
        parse,
        jurisdictionsNamed(parse, 'school_district', [
          `${unit} schools`,
          `${unit} public schools`,
          `${unit} city schools`,
        ]),
        isBoard,
      );
      let offices = byName;
      const county = /^(?<county>.+) county$/u.exec(unit)?.groups?.['county'];
      if (offices.length === 0 && county !== undefined) {
        // `DURHAM COUNTY BOARD OF EDUCATION` is the board of the one school system of that county
        // whose name the contest does not spell out (Durham Public Schools).
        const counties = new Set(countyNamed(parse, county).map((unitOf) => unitOf.key));
        offices = officesIn(
          parse,
          parse.jurisdictions.filter(
            (candidate) =>
              candidate.kind === 'school_district' &&
              candidate.parentKey !== null &&
              counties.has(candidate.parentKey),
          ),
          isBoard,
        );
      }
      return boardSeat(offices, m, row, parse);
    },
  },
  {
    id: 'municipal',
    test: rx(
      String.raw`(?:(?<kind>city|town|village) of (?<place>.+?)|(?<place2>.+?) (?<kind2>city|town|village)) (?:\k<kind>\k<kind2> )?(?<body>${MUNICIPAL_BODY})${TAIL}${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const place = named(m, 'place') || named(m, 'place2');
      const kind = named(m, 'kind') || named(m, 'kind2');
      let units = jurisdictionsNamed(parse, 'city', [`${place} ${kind}`]);
      if (units.length === 0) {
        // The census may class the place differently from the contest name (a town it lists as a city).
        units = jurisdictionsNamed(parse, 'city', [
          `${place} city`,
          `${place} town`,
          `${place} village`,
        ]);
      }
      if (units.length !== 1) {
        return null;
      }
      const body = named(m, 'body');
      if (body === 'mayor') {
        return pickOne(
          officesIn(parse, units, (office) => office.officeTypeId === 'mayor'),
          row,
          parse,
        );
      }
      const offices = officesIn(parse, units, (office) => office.officeTypeId === 'city-council');
      return boardSeat(offices, m, row, parse);
    },
  },
  {
    id: 'soil-water',
    test: rx(
      String.raw`(?<name>.+?) soil and water conservation district(?: supervisors?)?${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      // `ANSON - BROWN CREEK` and `ALBEMARLE-CAMDEN` name the district after the county or region.
      const name = named(m, 'name');
      const bases = new Set([
        name,
        name.slice(name.lastIndexOf(' - ') + 1).replace(/^- /u, ''),
        name.slice(name.lastIndexOf('-') + 1).trim(),
      ]);
      const names = [...bases].flatMap((base) => [
        `${base} soil and water conservation district`,
        `${base} county soil and water conservation district`,
        `${base} soil conservation district`,
        `${base} county soil conservation district`,
      ]);
      return pickOne(
        officesIn(
          parse,
          jurisdictionsNamed(parse, 'special_district', names),
          (office) => office.officeTypeId === 'soil-water-conservation-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'sanitary-district',
    test: rx(
      String.raw`(?:[a-z .'-]+? - )?(?<name>.+?) sanitary (?<land>land )?(?:district|board)(?: [^()]+)?${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const name = named(m, 'name');
      return pickOne(
        officesIn(
          parse,
          jurisdictionsNamed(parse, 'special_district', [
            `${name} sanitary district`,
            `${name} sanitary land district`,
          ]),
          () => true,
        ),
        row,
        parse,
      );
    },
  },
];

/** Each rule's test without regard to case, for contest names as the file writes them. */
const CASELESS_TESTS: readonly RegExp[] = NC_CONTEST_RULES.map(
  (rule) => new RegExp(rule.test.source, 'iu'),
);

/** The first rule whose test matches the contest name, with its match; null when none does. */
function firstMatch(
  contestName: string,
  caseless: boolean,
): { rule: ContestRule; match: RegExpExecArray } | null {
  for (const [index, rule] of NC_CONTEST_RULES.entries()) {
    const test = caseless ? CASELESS_TESTS[index] : rule.test;
    const match = test?.exec(contestName) ?? null;
    if (match !== null) {
      return { rule, match };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = firstMatch(normaliseOfficeText(row.office_text), false);
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}

/** The district or seat label (`DISTRICT 04`, `WARD 2`, `SEAT 3`) the first matching rule captures, as the file writes it; else null. */
export function ncDistrictText(contestName: string): string | null {
  const written = contestName.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const found = firstMatch(written, true);
  const label = found?.match.groups?.['district'];
  return label === undefined || label === '' ? null : label;
}
