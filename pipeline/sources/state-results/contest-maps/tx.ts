// Texas's results contest map (PIPE-results-state): federal, statewide, appellate judicial,
// legislative, State Board of Education, district judicial/prosecutor, and county contests from
// Texas Legislative Council (TLC) VTD returns (`tx-tlc-results`) and Secretary of State exports
// (`tx-sos-results`). Every office type and title matches data/templates/tx/*.yaml and s04-expand;
// placeholder offices never qualify. Presidential tickets, ballot propositions, and ambiguous or
// out-of-range contests return null.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import {
  normaliseTxOfficeText,
  resolveTxOffice,
  txCounty,
} from '../../../filings/adapters/tx-common/office-text.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:TX';
const STATE_FIPS = '48';

const COA_ORDINALS: Readonly<Record<number, string>> = {
  1: 'first',
  2: 'second',
  3: 'third',
  4: 'fourth',
  5: 'fifth',
  6: 'sixth',
  7: 'seventh',
  8: 'eighth',
  9: 'ninth',
  10: 'tenth',
  11: 'eleventh',
  12: 'twelfth',
  13: 'thirteenth',
  14: 'fourteenth',
  15: 'fifteenth',
};

const COA_WORD_TO_NUMBER: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(COA_ORDINALS).map(([n, word]) => [word, Number(n)]),
);

/** One family of TX results contest names: its test over normalised text and resolver. */
export type TxResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

function rx(source: string): RegExp {
  return new RegExp(`^${source}$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** Trailing primary/runoff party marker sometimes attached to contest headings. */
const PARTY_TAIL = String.raw`(?: (?:DEM|REP|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|LIB|GRN))?`;

/** The one qualifying non-placeholder office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** A positive integer district number from the regex capture or from `row.district_text`. */
function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = group(m, name);
  if (fromTitle !== '') {
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseTxOfficeText(row.district_text);
  const parsed =
    /^(?:CONGRESSIONAL |SENATE |HOUSE |LEGISLATIVE )?(?:DISTRICT|DIST|PLACE|PCT|PRECINCT) 0*(\d{1,3})$/u.exec(
      norm,
    )?.[1] ?? /^0*(\d{1,3})$/u.exec(norm)?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** A statewide office in `state:TX` by type and exact normalised title. */
function statewideByTitle(officeTypeId: string, title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
}

/** A federal or legislative district seat by TIGER layer and bounded district number. */
function tigerSeat(
  officeTypeId: string,
  layer: 'cd' | 'sldu' | 'sldl',
  width: 2 | 3,
  maxDistrict: number,
) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const n = readNumber(m, row);
    if (n === null || n < 1 || n > maxDistrict) return null;
    const key = `tiger:${layer}:${STATE_FIPS}${String(n).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          office.districtKey === key,
      ),
      row,
      parse,
    );
  };
}

/** County resolved from `row.jurisdiction_text` or a leading `<County> County`/`<County> Co` prefix in `row.office_text`. */
function countyForRow(row: AllowedFilingRow, parse: ParseContext): ContestJurisdiction | null {
  const fromJurisdiction = txCounty(row.jurisdiction_text, parse);
  if (fromJurisdiction !== null) return fromJurisdiction;
  const norm = normaliseTxOfficeText(row.office_text);
  const match = /^(?<county>.+?) (?:COUNTY|CO) /u.exec(norm);
  if (match?.groups?.['county']) {
    const found = txCounty(match.groups['county'], parse);
    if (found !== null) return found;
  }
  const roleOnly =
    /^(?<county>.+?) (?:SHERIFF|CLERK|TREASURER|DISTRICT CLERK|DIST CLERK|TAX ASSESSOR(?: AND)? COLLECTOR)$/u.exec(
      norm,
    );
  return roleOnly?.groups?.['county'] ? txCounty(roleOnly.groups['county'], parse) : null;
}

/** Rewrite TLC abbreviated county titles (`CO COMM 2`, `COUNTY COMM PCT 2`) into forms `resolveTxOffice` reads. */
function canonicalCountyOfficeText(text: string): string {
  const comm =
    /^(?:(?<prefix>.+?) )?(?:COUNTY|CO) COMM(?:ISSIONER)?(?: (?:PCT|PRECINCT|DIST|DISTRICT))?(?: 0*(?<pct>[1-4]))?$/u.exec(
      text,
    );
  if (comm !== null) {
    const prefix = comm.groups?.['prefix'] ? `${comm.groups['prefix']} ` : '';
    const pct = comm.groups?.['pct'] ? ` PRECINCT ${comm.groups['pct']}` : '';
    return `${prefix}COUNTY COMMISSIONER${pct}`;
  }
  return text
    .replace(/\bCO JUDGE\b/u, 'COUNTY JUDGE')
    .replace(/\bCO CLERK\b/u, 'COUNTY CLERK')
    .replace(/\bCO SHERIFF\b/u, 'COUNTY SHERIFF')
    .replace(/\bCO TREASURER\b/u, 'COUNTY TREASURER')
    .replace(/\bCO TAX ASSESSOR\b/u, 'COUNTY TAX ASSESSOR')
    .replace(/\bDIST CLERK\b/u, 'DISTRICT CLERK')
    .replace(/\bTAX ASSESSOR(?:\s+AND)?\s+COLLECTOR\b/u, 'TAX ASSESSOR COLLECTOR');
}

export const TX_RESULTS_CONTEST_RULES: readonly TxResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx(`(?:U S|UNITED STATES) (?:SEN|SENATOR|SENATE)${PARTY_TAIL}`),
    resolve: (_m, row, parse) => {
      const placed = pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-senate',
        ),
        row,
        parse,
      );
      return placed ?? senateSeatOfYear(row, parse);
    },
  },
  {
    id: 'us-house',
    test: rx(
      `(?:U S|UNITED STATES) (?:REP|REPRESENTATIVE)(?: (?:CONGRESSIONAL )?(?:DISTRICT|DIST))?(?: 0*(?<n>\\d{1,2}))?${PARTY_TAIL}`,
    ),
    resolve: tigerSeat('us-house', 'cd', 2, 38),
  },
  {
    id: 'governor',
    test: rx(`GOVERNOR${PARTY_TAIL}`),
    resolve: statewideByTitle('governor', 'governor'),
  },
  {
    id: 'lieutenant-governor',
    test: rx(`(?:LT|LIEUTENANT) (?:GOV|GOVERNOR)${PARTY_TAIL}`),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor'),
  },
  {
    id: 'attorney-general',
    test: rx(`(?:ATTORNEY GENERAL|ATTY GEN|AG)${PARTY_TAIL}`),
    resolve: statewideByTitle('attorney-general', 'attorney general'),
  },
  {
    id: 'comptroller',
    test: rx(`COMPTROLLER(?: OF PUBLIC ACCOUNTS)?${PARTY_TAIL}`),
    resolve: statewideByTitle('state-treasurer', 'comptroller of public accounts'),
  },
  {
    id: 'land-commissioner',
    test: rx(
      `(?:LAND COMM(?:ISSIONER)?|COMMISSIONER OF (?:THE )?GENERAL LAND OFFICE)${PARTY_TAIL}`,
    ),
    resolve: statewideByTitle('oil-gas-land-commission', 'commissioner of the general land office'),
  },
  {
    id: 'agriculture-commissioner',
    test: rx(`(?:AG(?:RICULTURE)? COMM(?:ISSIONER)?|COMMISSIONER OF AGRICULTURE)${PARTY_TAIL}`),
    resolve: statewideByTitle('statewide-executive-other', 'commissioner of agriculture'),
  },
  {
    id: 'railroad-commissioner',
    test: rx(`(?:RR|RAILROAD) COMM(?:ISSIONER)?(?: (?:PLACE )?0*[1-3])?${PARTY_TAIL}`),
    resolve: statewideByTitle('oil-gas-land-commission', 'railroad commissioner'),
  },
  {
    id: 'supreme-court-chief',
    test: rx(
      `(?:SUP(?:REME)? (?:CT|COURT) CHIEF(?: JUSTICE)?|CHIEF JUSTICE (?:TEXAS )?SUPREME COURT)${PARTY_TAIL}`,
    ),
    resolve: statewideByTitle('state-appellate-judge', 'chief justice, supreme court'),
  },
  {
    id: 'supreme-court-justice',
    test: rx(
      `(?:(?:JUSTICE )?(?:TEXAS )?SUP(?:REME)? (?:CT|COURT)(?: JUSTICE)?(?: PLACE)?|JUSTICE SUP(?:REME)? (?:CT|COURT) PLACE) 0*(?<n>[2-9])${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const place = Number(group(m, 'n'));
      return statewideByTitle(
        'state-appellate-judge',
        `justice, supreme court, place ${String(place)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'cca-presiding',
    test: rx(
      `(?:CCA PRES(?:IDING)?(?: JUDGE)?|PRESIDING JUDGE (?:TEXAS )?COURT OF CRIMINAL APPEALS|COURT OF CRIMINAL APPEALS PRESIDING JUDGE)${PARTY_TAIL}`,
    ),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'presiding judge, court of criminal appeals',
    ),
  },
  {
    id: 'cca-judge',
    test: rx(
      `(?:(?:JUDGE )?(?:TEXAS )?(?:CCA|COURT OF CRIMINAL APPEALS)(?: JUDGE)?(?: PLACE)?|JUDGE (?:CCA|COURT OF CRIMINAL APPEALS) PLACE) 0*(?<n>[2-9])${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const place = Number(group(m, 'n'));
      return statewideByTitle(
        'state-appellate-judge',
        `judge, court of criminal appeals, place ${String(place)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'court-of-appeals',
    test: rx(
      `(?:(?<chief>CHIEF )?JUSTICE (?<court>FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH|THIRTEENTH|FOURTEENTH|FIFTEENTH|\\d{1,2}(?:ST|ND|RD|TH)) COURT OF APPEALS(?: PLACE 0*(?<place>\\d{1,2}))?|COA 0*(?<coanum>\\d{1,2}) (?:(?<coachef>CHIEF)|PLACE 0*(?<coaplace>\\d{1,2})))${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const rawCourt = group(m, 'court').toLowerCase();
      const courtNum =
        group(m, 'coanum') !== ''
          ? Number(group(m, 'coanum'))
          : rawCourt in COA_WORD_TO_NUMBER
            ? (COA_WORD_TO_NUMBER[rawCourt] ?? null)
            : Number(rawCourt.replace(/(?:st|nd|rd|th)$/u, ''));
      if (courtNum === null || !(courtNum in COA_ORDINALS)) return null;
      const courtWord = COA_ORDINALS[courtNum];
      if (courtWord === undefined) return null;
      const isChief = group(m, 'chief') !== '' || group(m, 'coachef') !== '';
      const placeStr = group(m, 'place') || group(m, 'coaplace');
      if (isChief) {
        if (placeStr !== '') return null;
        return statewideByTitle(
          'state-appellate-judge',
          `chief justice, ${courtWord} court of appeals`,
        )(m, row, parse);
      }
      if (placeStr === '') return null;
      const place = Number(placeStr);
      if (!Number.isSafeInteger(place) || place < 2 || place > 13) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `justice, ${courtWord} court of appeals, place ${String(place)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(
      `STATE (?:SEN|SENATOR|SENATE)(?: (?:DISTRICT|DIST))?(?: 0*(?<n>\\d{1,2}))?${PARTY_TAIL}`,
    ),
    resolve: tigerSeat('state-senate', 'sldu', 3, 31),
  },
  {
    id: 'state-house',
    test: rx(
      `STATE (?:REP|REPRESENTATIVE|HOUSE)(?: (?:DISTRICT|DIST))?(?: 0*(?<n>\\d{1,3}))?${PARTY_TAIL}`,
    ),
    resolve: tigerSeat('state-house', 'sldl', 3, 150),
  },
  {
    id: 'sboe',
    test: rx(
      `(?:SBOE|(?:MEMBER )?STATE BOARD OF EDUCATION)(?: (?:DISTRICT|DIST))?(?: 0*(?<n>\\d{1,2}))?${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n < 1 || n > 15) return null;
      return statewideByTitle(
        'state-education-board',
        `state board of education, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'district-judge',
    test: rx(
      `(?:DIST(?:RICT)? JUDGE(?: 0*(?<n>\\d{1,3})(?:ST|ND|RD|TH)?(?: JUDICIAL DISTRICT)?)?|0*(?<pre>\\d{1,3})(?:ST|ND|RD|TH)(?: JUDICIAL)? DIST(?:RICT)? JUDGE)${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const pre = group(m, 'pre');
      const n = pre !== '' ? Number(pre) : readNumber(m, row);
      if (n === null || !Number.isSafeInteger(n) || n < 1 || n > 600) return null;
      return statewideByTitle('trial-judge', `district judge, ${ordinal(n)} judicial district`)(
        m,
        row,
        parse,
      );
    },
  },
  {
    id: 'district-attorney',
    test: rx(
      `(?:DIST(?:RICT)? (?:ATTORNEY|ATTY)(?: 0*(?<n>\\d{1,3})(?:ST|ND|RD|TH)?(?: AND 0*(?<n2>\\d{1,3})(?:ST|ND|RD|TH)?)?(?: JUDICIAL DISTRICTS?)?| FOR (?<counties>KLEBERG AND KENEDY COUNTIES))?|0*(?<pre>\\d{1,3})(?:ST|ND|RD|TH)(?: AND 0*(?<pre2>\\d{1,3})(?:ST|ND|RD|TH)?)?(?: JUDICIAL)? DIST(?:RICT)? (?:ATTORNEY|ATTY))${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const counties = group(m, 'counties');
      if (counties !== '') {
        return statewideByTitle(
          'district-attorney',
          `district attorney for ${counties.toLowerCase()}`,
        )(m, row, parse);
      }
      const pre = group(m, 'pre');
      const n = pre !== '' ? Number(pre) : readNumber(m, row);
      if (n === null || !Number.isSafeInteger(n) || n < 1 || n > 600) return null;
      const secondRaw = group(m, 'n2') || group(m, 'pre2');
      if (secondRaw !== '') {
        const n2 = Number(secondRaw);
        if (!Number.isSafeInteger(n2) || n2 < 1 || n2 > 600) return null;
        return statewideByTitle(
          'district-attorney',
          `district attorney, ${ordinal(n)} and ${ordinal(n2)} judicial districts`,
        )(m, row, parse);
      }
      return statewideByTitle(
        'district-attorney',
        `district attorney, ${ordinal(n)} judicial district`,
      )(m, row, parse);
    },
  },
  {
    id: 'county-office',
    test: rx(
      `(?:.+? (?:COUNTY|CO) |.+? )?(?:(?:COUNTY|CO) JUDGE|(?:COUNTY|CO) COMM(?:ISSIONER)?(?: (?:PCT|PRECINCT|DIST|DISTRICT))?(?: 0*[1-4])?|(?:COUNTY|CO) CLERK|(?:(?:COUNTY|CO) )?DIST(?:RICT)? CLERK|(?:(?:COUNTY|CO) )?SHERIFF|(?:(?:COUNTY|CO) )?TAX ASSESSOR(?: AND)? COLLECTOR|(?:(?:COUNTY|CO) )?TREASURER)${PARTY_TAIL}`,
    ),
    resolve: (_m, row, parse) => {
      const county = countyForRow(row, parse);
      if (county === null) return null;
      const stripped = normaliseTxOfficeText(row.office_text).replace(
        new RegExp(`${PARTY_TAIL}$`, 'u'),
        '',
      );
      const officeText = canonicalCountyOfficeText(stripped);
      if (/^(?:.+? )?(?:COUNTY )?TREASURER$/u.test(officeText)) {
        const expectedTitle = `${normaliseOfficeText(county.name)} treasurer`;
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === county.key &&
              office.officeTypeId === 'county-treasurer' &&
              normaliseOfficeText(office.title) === expectedTitle,
          ),
          row,
          parse,
        );
      }
      return resolveTxOffice({ ...row, office_text: officeText }, parse, county);
    },
  },
];

/** The first rule whose test matches the contest name, with its match; null when none does. */
export function txResultsRuleOf(
  contestName: string,
): { rule: TxResultsContestRule; match: RegExpExecArray } | null {
  const text = normaliseTxOfficeText(contestName);
  for (const rule of TX_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The slug of the one Texas office a results contest places; null when none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'TX') return null;
  const found = txResultsRuleOf(row.office_text);
  if (found === null) return null;
  return found.rule.resolve(found.match, row, parse);
}
