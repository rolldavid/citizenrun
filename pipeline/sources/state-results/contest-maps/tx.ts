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
  return new RegExp(`^(?:${source})$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** Trailing primary/runoff party marker sometimes attached to contest headings. */
const PARTY_TAIL = String.raw`(?: (?:DEM|REP|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|LIB|GRN))?`;

/** Optional term or vote-for qualifier attached to Texas county contest titles. */
const UNEXPIRED_TAIL = String.raw`(?: (?:UNEXPIRED|FULL|SHORT|PARTIAL|4 YEAR|2 YEAR|4YR|2YR)(?: TERM)?| VOTE FOR 1)*`;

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

/** A positive integer district number from one of the regex captures or from `row.district_text`. */
function readNumber(
  m: RegExpExecArray,
  row: AllowedFilingRow,
  ...names: readonly string[]
): number | null {
  const keys = names.length > 0 ? names : ['n'];
  for (const name of keys) {
    const fromTitle = group(m, name);
    if (fromTitle !== '') {
      const n = Number(fromTitle);
      return Number.isSafeInteger(n) && n >= 1 ? n : null;
    }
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

/** County resolved from `row.jurisdiction_text` or a leading `<County> County` / `<County> Co` prefix in `row.office_text`. */
function countyForRow(row: AllowedFilingRow, parse: ParseContext): ContestJurisdiction | null {
  const fromJurisdiction = txCounty(row.jurisdiction_text, parse);
  if (fromJurisdiction !== null) return fromJurisdiction;
  const norm = normaliseTxOfficeText(row.office_text);
  const match = /^(?<county>.+?) (?:COUNTY|CO) /u.exec(norm);
  if (match?.groups?.['county']) {
    const found = txCounty(match.groups['county'], parse);
    if (found !== null) return found;
  }
  const bare =
    /^(?<county>.+?) (?:SHERIFF|CLERK|TREASURER|SURVEYOR|JUDGE|ATTORNEY|DIST(?:RICT)? CLERK|CRIM(?:INAL)? DIST(?:RICT)? (?:ATTORNEY|ATTY)|TAX ASSESSOR)/u.exec(
      norm,
    );
  return bare?.groups?.['county'] ? txCounty(bare.groups['county'], parse) : null;
}

/** Rewrite abbreviated and SOS county titles (`COUNTY COMM PCT 2`, `COMMISSIONER PCT NO 4`, `PCT 1 COUNTY COMMISSIONER`, `ALPHA CO COMM 3`) into forms `resolveTxOffice` reads. */
function canonicalCountyOfficeText(text: string, districtText?: string | null): string {
  const pctFirst =
    /^(?:(?<prefix>.+?) )?(?:PCT|PREC|PRECINCT|DIST|DISTRICT)(?: NO)? 0*(?<pct>[1-4]) (?:(?:COUNTY|CO) )?COMM(?:ISSIONER)?$/u.exec(
      text,
    );
  if (pctFirst !== null) {
    const prefix = pctFirst.groups?.['prefix'] ? `${pctFirst.groups['prefix']} ` : '';
    const pctNum = pctFirst.groups?.['pct'] ?? '';
    return `${prefix}COUNTY COMMISSIONER PRECINCT ${pctNum}`;
  }
  const withCounty =
    /^(?:(?<prefix>.+?) )?(?:COUNTY|CO) COMM(?:ISSIONER)?(?: (?:PCT|PREC|PRECINCT|DIST|DISTRICT)(?: NO)? 0*(?<pct>[1-4])| 0*(?<pctBare>[1-4]))?$/u.exec(
      text,
    );
  if (withCounty !== null) {
    const prefix = withCounty.groups?.['prefix'] ? `${withCounty.groups['prefix']} ` : '';
    let pctNum = withCounty.groups?.['pct'] || withCounty.groups?.['pctBare'] || '';
    if (pctNum === '' && districtText !== null && districtText !== undefined) {
      const distNorm = normaliseTxOfficeText(districtText);
      const fromDist =
        /^(?:(?:PCT|PREC|PRECINCT|DIST|DISTRICT)(?: NO)? )?0*([1-4])$/u.exec(distNorm)?.[1] ?? '';
      pctNum = fromDist;
    }
    const pct = pctNum !== '' ? ` PRECINCT ${pctNum}` : '';
    return `${prefix}COUNTY COMMISSIONER${pct}`;
  }
  const bareComm =
    /^COMM(?:ISSIONER)? (?:(?:PCT|PREC|PRECINCT|DIST|DISTRICT)(?: NO)? 0*(?<pct>[1-4])|0*(?<pctBare>[1-4]))$/u.exec(
      text,
    );
  if (bareComm !== null) {
    const pctNum = bareComm.groups?.['pct'] || bareComm.groups?.['pctBare'] || '';
    return `COUNTY COMMISSIONER PRECINCT ${pctNum}`;
  }
  return text
    .replace(/\bCO JUDGE\b/u, 'COUNTY JUDGE')
    .replace(/\bCO CLERK\b/u, 'COUNTY CLERK')
    .replace(/\bCO SHERIFF\b/u, 'COUNTY SHERIFF')
    .replace(/\bCO TREASURER\b/u, 'COUNTY TREASURER')
    .replace(/\bCO TAX ASSESSOR\b/u, 'COUNTY TAX ASSESSOR')
    .replace(/\bCO (?:ATTORNEY|ATTY)\b/u, 'COUNTY ATTORNEY')
    .replace(/\bCO SURVEYOR\b/u, 'COUNTY SURVEYOR')
    .replace(/\bCRIM DIST (?:ATTY|ATTORNEY)\b/u, 'CRIMINAL DISTRICT ATTORNEY')
    .replace(/\bDIST CLERK\b/u, 'DISTRICT CLERK')
    .replace(/\bTAX ASSESSOR(?:\s+AND)?\s+COLLECTOR\b/u, 'TAX ASSESSOR COLLECTOR')
    .replace(/\b(?:PCT|PREC)\s+(?:NO\s+)?0*([1-8])\b/gu, 'PRECINCT $1');
}

/** Resolves a county-scoped single-seat office by exact normalised title within `county`. */
function countyOfficeByTitle(
  county: ContestJurisdiction,
  officeTypeId: string,
  suffix: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  seats = 1,
): string | null {
  const expected = normaliseOfficeText(`${county.name} ${suffix}`);
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === county.key &&
        office.officeTypeId === officeTypeId &&
        office.seats === seats &&
        normaliseOfficeText(office.title) === expected,
    ),
    row,
    parse,
  );
}

/** Unambiguous CAD acronyms mapped to their Texas county name. */
const TX_CAD_ACRONYM_COUNTY: Readonly<Record<string, string>> = {
  HCAD: 'Harris County',
  MCAD: 'Montgomery County',
};

/** Counties whose November 2026 ballots print generic director titles without "Appraisal" or "CAD". */
const TX_GENERIC_APPRAISAL_CONTEST: Readonly<Record<string, RegExp>> = {
  'BEXAR COUNTY': /^FOR DIRECTOR PLACE [1-3]$/u,
  'BRAZORIA COUNTY': /^DIRECTOR POSITION [1-3]$/u,
  'GREGG COUNTY': /^BOARD OF DIRECTORS PLACE [1-3]$/u,
  'MIDLAND COUNTY': /^BOARD OF DIRECTORS PLACE [1-3]$/u,
  'TOM GREEN COUNTY': /^BOARD OF DIRECTORS PLACE [1-3]$/u,
};

/** Resolves the Texas county named inside an appraisal district contest heading, else `row.jurisdiction_text`. */
function appraisalCountyForRow(
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const norm = normaliseTxOfficeText(row.office_text);
  for (const [acronym, countyName] of Object.entries(TX_CAD_ACRONYM_COUNTY)) {
    if (new RegExp(`\\b${acronym}\\b`, 'u').test(norm)) {
      return txCounty(countyName, parse);
    }
  }
  const named =
    /(?:^| )(?<county>[A-Z]+(?: [A-Z]+)?) (?:COUNTY |CENTRAL )?(?:APPRAISAL DISTRICT|CAD)\b/u.exec(
      norm,
    );
  const extracted = named?.groups?.['county'];
  if (
    extracted !== undefined &&
    !/^(?:PLACE|POSITION|DIRECTORS?|BOARD|OF|FOR|AT|LARGE|DISTRICT|[1-3])$/u.test(extracted)
  ) {
    const cleaned = extracted
      .replace(/^(?:BOARD OF DIRECTORS |DIRECTOR |FOR )?(?:PLACE [1-3] )?/u, '')
      .replace(/ (?:CENTRAL|COUNTY)$/u, '')
      .trim();
    if (cleaned !== '') {
      const fromTitle = txCounty(cleaned, parse);
      if (fromTitle !== null) return fromTitle;
    }
  }
  return txCounty(row.jurisdiction_text, parse);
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
      `(?:(?<chief>CHIEF )?JUSTICE (?<court>FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH|THIRTEENTH|FOURTEENTH|FIFTEENTH|\\d{1,2}(?:ST|ND|RD|TH)) COURT OF APPEALS(?: PLACE 0*(?<place>\\d{1,2}))?|COA 0*(?<coanum>\\d{1,2}) (?:(?<coachef>CHIEF)|(?:PLACE )?0*(?<coaplace>\\d{1,2}))|0*(?<ordcoa>\\d{1,2})(?:ST|ND|RD|TH) (?:COA|COURT OF APPEALS)(?: JUSTICE)? (?:(?<ordchief>CHIEF(?: JUSTICE)?)|(?:PLACE )?0*(?<ordplace>\\d{1,2}))|(?:(?<dchief>CHIEF )?JUSTICE )?COURT OF APPEALS 0*(?<dnum>\\d{1,2})(?:ST|ND|RD|TH)? DIST(?:RICT)? (?:(?<dchief2>CHIEF(?: JUSTICE)?)|PLACE 0*(?<dplace>\\d{1,2})))${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const rawCourt = group(m, 'court').toLowerCase();
      const courtNum =
        group(m, 'coanum') !== ''
          ? Number(group(m, 'coanum'))
          : group(m, 'ordcoa') !== ''
            ? Number(group(m, 'ordcoa'))
            : group(m, 'dnum') !== ''
              ? Number(group(m, 'dnum'))
              : rawCourt in COA_WORD_TO_NUMBER
                ? (COA_WORD_TO_NUMBER[rawCourt] ?? null)
                : Number(rawCourt.replace(/(?:st|nd|rd|th)$/u, ''));
      if (courtNum === null || !(courtNum in COA_ORDINALS)) return null;
      const courtWord = COA_ORDINALS[courtNum];
      if (courtWord === undefined) return null;
      const isChief =
        group(m, 'chief') !== '' ||
        group(m, 'coachef') !== '' ||
        group(m, 'ordchief') !== '' ||
        group(m, 'dchief') !== '' ||
        group(m, 'dchief2') !== '';
      const placeStr =
        group(m, 'place') || group(m, 'coaplace') || group(m, 'ordplace') || group(m, 'dplace');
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
      `(?:DIST(?:RICT)?(?: COURT)? JUDGE(?: 0*(?<n>\\d{1,3})(?:ST|ND|RD|TH)?(?: JUDICIAL DISTRICT)?)?|(?:JUDGE )?0*(?<n2>\\d{1,3})(?:ST|ND|RD|TH) (?:JUDICIAL )?DIST(?:RICT)? (?:COURT )?JUDGE|JUDGE 0*(?<n3>\\d{1,3})(?:ST|ND|RD|TH) (?:JUDICIAL )?DIST(?:RICT)? COURT)${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row, 'n', 'n2', 'n3');
      if (n === null || n < 1 || n > 600) return null;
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
      `(?:(?:DIST(?:RICT)? (?:ATTORNEY|ATTY)|DA)(?: 0*(?<n>\\d{1,3})(?:ST|ND|RD|TH)?(?: AND 0*(?<second>\\d{1,3})(?:ST|ND|RD|TH)?)?(?: JUDICIAL DISTRICTS?)?| FOR (?<counties>KLEBERG AND KENEDY COUNTIES))?|0*(?<n2>\\d{1,3})(?:ST|ND|RD|TH)(?: AND 0*(?<pre2>\\d{1,3})(?:ST|ND|RD|TH)?)? (?:JUDICIAL )?DIST(?:RICT)? (?:ATTORNEY|ATTY))${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const counties = group(m, 'counties');
      if (counties !== '') {
        return statewideByTitle(
          'district-attorney',
          `district attorney for ${counties.toLowerCase()}`,
        )(m, row, parse);
      }
      const n = readNumber(m, row, 'n', 'n2');
      if (n === null || n < 1 || n > 600) return null;
      const secondRaw = group(m, 'second') || group(m, 'pre2');
      if (secondRaw !== '') {
        const second = Number(secondRaw);
        if (!Number.isSafeInteger(second) || second < 1 || second > 600) return null;
        return statewideByTitle(
          'district-attorney',
          `district attorney, ${ordinal(n)} and ${ordinal(second)} judicial districts`,
        )(m, row, parse);
      }
      return statewideByTitle(
        'district-attorney',
        `district attorney, ${ordinal(n)} judicial district`,
      )(m, row, parse);
    },
  },
  {
    id: 'appraisal-district-director',
    test: rx(
      `(?:.*(?:APPRAISAL DISTRICT|\\bCAD\\b|\\bHCAD\\b|\\bMCAD\\b).*|(?:FOR )?DIRECTOR (?:PLACE|POSITION) [1-3]|BOARD OF DIRECTORS PLACE [1-3])${UNEXPIRED_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (_m, row, parse) => {
      const stripped = normaliseTxOfficeText(row.office_text)
        .replace(new RegExp(`${PARTY_TAIL}$`, 'u'), '')
        .replace(new RegExp(`${UNEXPIRED_TAIL}$`, 'u'), '')
        .trim();
      const explicitAppraisal = /\b(?:APPRAISAL DISTRICT|CAD|HCAD|MCAD)\b/u.test(stripped);
      if (!explicitAppraisal) {
        const county = txCounty(row.jurisdiction_text, parse);
        if (county === null) return null;
        const genericRe = TX_GENERIC_APPRAISAL_CONTEST[normaliseTxOfficeText(county.name)];
        if (genericRe === undefined || !genericRe.test(stripped)) return null;
        return countyOfficeByTitle(
          county,
          'board-of-review',
          'Appraisal District Board of Directors',
          row,
          parse,
          3,
        );
      }
      // Reject non-director ballot propositions or unrelated CAD mentions without a director/board/place cue.
      if (!/\b(?:BOARD|DIRECTOR|DIRECTORS|PLACE|POSITION)\b/u.test(stripped)) return null;
      const county = appraisalCountyForRow(row, parse);
      if (county === null) return null;
      return countyOfficeByTitle(
        county,
        'board-of-review',
        'Appraisal District Board of Directors',
        row,
        parse,
        3,
      );
    },
  },
  {
    id: 'county-office',
    test: rx(
      `(?:.+? (?:COUNTY|CO) |.+? )?(?:(?:COUNTY|CO) JUDGE|(?:PCT|PREC|PRECINCT|DIST|DISTRICT)(?: NO)? 0*[1-4] (?:(?:COUNTY|CO) )?COMM(?:ISSIONER)?|(?:(?:COUNTY|CO) )?COMM(?:ISSIONER)?(?: (?:PCT|PREC|PRECINCT|DIST|DISTRICT)(?: NO)? 0*[1-4]| 0*[1-4])|(?:COUNTY|CO) COMM(?:ISSIONER)?|(?:COUNTY|CO) CLERK|(?:(?:COUNTY|CO) )?DIST(?:RICT)? CLERK|(?:(?:COUNTY|CO) )?SHERIFF|(?:(?:COUNTY|CO) )?TAX ASSESSOR(?: AND)? COLLECTOR|(?:(?:COUNTY|CO) )?TREASURER|(?:COUNTY|CO) (?:ATTORNEY|ATTY)|(?:(?:COUNTY|CO) )?CRIM(?:INAL)? DIST(?:RICT)? (?:ATTORNEY|ATTY)|(?:COUNTY|CO) SURVEYOR|(?:COUNTY|CO) COURT AT LAW JUDGE|(?:COUNTY|CO) PROBATE COURT JUDGE|(?:(?:COUNTY|CO) )?CONSTABLE(?: (?:PCT|PREC|PRECINCT)(?: NO)? 0*[1-8]| 0*[1-8])?|(?:(?:COUNTY|CO) )?(?:JUSTICE OF THE PEACE|JP)(?: (?:PCT|PREC|PRECINCT)(?: NO)? 0*[1-8]| 0*[1-8])?(?: (?:PLACE|PL) 0*[1-4])?)${UNEXPIRED_TAIL}${PARTY_TAIL}${UNEXPIRED_TAIL}`,
    ),
    resolve: (_m, row, parse) => {
      const county = countyForRow(row, parse);
      if (county === null) return null;
      const stripped = normaliseTxOfficeText(row.office_text)
        .replace(new RegExp(`${UNEXPIRED_TAIL}$`, 'u'), '')
        .replace(new RegExp(`${PARTY_TAIL}$`, 'u'), '')
        .replace(new RegExp(`${UNEXPIRED_TAIL}$`, 'u'), '')
        .trim();
      const officeText = canonicalCountyOfficeText(stripped, row.district_text);
      const baseCounty = normaliseTxOfficeText(county.name).replace(/ COUNTY$/u, '');
      const roleOnly = officeText
        .replace(new RegExp(`^${baseCounty} (?:COUNTY )?`, 'u'), '')
        .trim();
      if (roleOnly === 'COUNTY TREASURER' || roleOnly === 'TREASURER') {
        return countyOfficeByTitle(county, 'county-treasurer', 'Treasurer', row, parse);
      }
      if (roleOnly === 'COUNTY ATTORNEY' || roleOnly === 'ATTORNEY') {
        return countyOfficeByTitle(county, 'district-attorney', 'Attorney', row, parse);
      }
      if (roleOnly === 'CRIMINAL DISTRICT ATTORNEY') {
        return countyOfficeByTitle(
          county,
          'district-attorney',
          'Criminal District Attorney',
          row,
          parse,
        );
      }
      if (roleOnly === 'COUNTY SURVEYOR' || roleOnly === 'SURVEYOR') {
        return countyOfficeByTitle(county, 'county-row-other', 'Surveyor', row, parse);
      }
      if (roleOnly === 'COUNTY COURT AT LAW JUDGE') {
        return countyOfficeByTitle(county, 'trial-judge', 'Court at Law Judge', row, parse);
      }
      if (roleOnly === 'COUNTY PROBATE COURT JUDGE') {
        return countyOfficeByTitle(county, 'trial-judge', 'Probate Court Judge', row, parse);
      }
      const constableMatch =
        /^(?:COUNTY )?CONSTABLE(?: PRECINCT 0*(?<pct>[1-8])| 0*(?<pctBare>[1-8]))?$/u.exec(
          roleOnly,
        );
      if (constableMatch !== null) {
        const pct =
          constableMatch.groups?.['pct'] ||
          constableMatch.groups?.['pctBare'] ||
          (/^(?:(?:PCT|PREC|PRECINCT)(?: NO)? )?0*([1-8])$/u.exec(
            normaliseTxOfficeText(row.district_text ?? ''),
          )?.[1] ??
            '');
        if (pct !== '') {
          return countyOfficeByTitle(county, 'constable', `Constable, Precinct ${pct}`, row, parse);
        }
      }
      const jpMatch =
        /^(?:COUNTY )?(?:JUSTICE OF THE PEACE|JP)(?: PRECINCT 0*(?<pct>[1-8])| 0*(?<pctBare>[1-8]))?(?: (?:PLACE|PL) 0*(?<place>[1-4]))?$/u.exec(
          roleOnly,
        );
      if (jpMatch !== null) {
        const pct =
          jpMatch.groups?.['pct'] ||
          jpMatch.groups?.['pctBare'] ||
          (/^(?:(?:PCT|PREC|PRECINCT)(?: NO)? )?0*([1-8])$/u.exec(
            normaliseTxOfficeText(row.district_text ?? ''),
          )?.[1] ??
            '');
        const place = jpMatch.groups?.['place'] ?? '';
        if (pct !== '') {
          const suffix =
            place !== ''
              ? `Justice of the Peace, Precinct ${pct}, Place ${place}`
              : `Justice of the Peace, Precinct ${pct}`;
          return countyOfficeByTitle(county, 'trial-judge', suffix, row, parse);
        }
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
