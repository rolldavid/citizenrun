// Colorado's contest map (08 section 8.4): the lists' Office cells placed on the state's offices.
// Each rule reads `normaliseOfficeText` of the Office cell; the District cell (a number, a letter,
// a county name, or `State`/`Statewide`, which the parse turns into null) picks the seat. A rule
// places a row only when exactly one office qualifies (an office with an election on the row's
// date wins a tie, then one with an election in the row's year), otherwise the hint is null and
// the worker's matcher takes it. The Office cells are the saved lists' own, the Denver probate
// court's misspelt `Distirct` included.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const STATE_KEY = 'state:CO';
const STATE_FIPS = '08';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

/** The one qualifying office's slug: alone, else the only one with an election on the row's date, else in its year; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  for (const sameDay of [true, false]) {
    const dated = offices.filter((office) =>
      parse.elections.some(
        (election) =>
          election.officeSlug === office.slug &&
          (sameDay
            ? election.date === row.election_date
            : election.date.slice(0, 4) === row.election_date.slice(0, 4)),
      ),
    );
    const [first] = dated;
    if (dated.length === 1 && first !== undefined) {
      return first.slug;
    }
    if (dated.length > 1) {
      return null;
    }
  }
  return null;
}

/** The row's district number, leading zeros removed; null when the District cell is not a number. */
function districtNumber(row: AllowedFilingRow): string | null {
  const match = /^0*(\d{1,3})$/u.exec((row.district_text ?? '').trim());
  return match?.[1] ?? null;
}

/** The state's own offices of one type (no placeholder). */
function ofType(parse: ParseContext, officeTypeId: string): ContestOffice[] {
  return parse.offices.filter(
    (office) => office.officeTypeId === officeTypeId && !office.placeholder,
  );
}

/** A statewide office by its type alone; `title` narrows a type that holds several offices. */
function statewide(officeTypeId: string, title?: RegExp) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      ofType(parse, officeTypeId).filter(
        (office) =>
          office.jurisdictionKey === STATE_KEY &&
          (title === undefined || title.test(normaliseOfficeText(office.title))),
      ),
      row,
      parse,
    );
}

/** A seat of a numbered body by its TIGER district: `tiger:<layer>:08` and the number padded to `width` digits. */
function numberedSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl', width: number) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = districtNumber(row);
    if (number === null) {
      return null;
    }
    const districtKey = `tiger:${layer}:${STATE_FIPS}${number.padStart(width, '0')}`;
    return pickOne(
      ofType(parse, officeTypeId).filter((office) => office.districtKey === districtKey),
      row,
      parse,
    );
  };
}

/** A seat whose office title ends with the District cell: `<prefix> <n>` for a number, `at large` for an at-large seat. */
function titledSeat(officeTypeId: string, prefix: string, cell: 'number' | 'letter') {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const text = normaliseOfficeText(row.district_text ?? '');
    let ending: string;
    if (text === 'at large' || text === 'at-large') {
      ending = 'at large';
    } else if (cell === 'number') {
      const number = districtNumber(row);
      if (number === null) {
        return null;
      }
      ending = `${prefix} ${number}`;
    } else {
      if (!/^[a-z]$/u.test(text)) {
        return null;
      }
      ending = `${prefix} ${text}`;
    }
    return pickOne(
      ofType(parse, officeTypeId).filter((office) =>
        normaliseOfficeText(office.title).endsWith(`, ${ending}`),
      ),
      row,
      parse,
    );
  };
}

/** A district court of the state by its judicial district: the `court-judicial-district-<n>` county union. */
function districtCourt(_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext) {
  const number = districtNumber(row);
  if (number === null) {
    return null;
  }
  return pickOne(
    ofType(parse, 'trial-judge').filter(
      (office) =>
        office.districtKey === `county_union:CO:court-judicial-district-${number}` &&
        normaliseOfficeText(office.title).startsWith('judge of the district court,'),
    ),
    row,
    parse,
  );
}

/** A county court by its county, which the District cell names. */
function countyCourt(_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext) {
  const county = normaliseOfficeText(row.jurisdiction_text ?? row.district_text ?? '');
  if (county === '') {
    return null;
  }
  return pickOne(
    ofType(parse, 'trial-judge').filter(
      (office) =>
        normaliseOfficeText(office.title) === `judge of the county court, ${county} county`,
    ),
    row,
    parse,
  );
}

/** The contest rules, in the order they are tried. */
export const CO_CONTEST_RULES: readonly ContestRule[] = [
  { id: 'us-senate', test: rx('us senate'), resolve: statewide('us-senate') },
  {
    id: 'us-house',
    test: rx('us house of representatives'),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  { id: 'governor', test: rx('governor'), resolve: statewide('governor') },
  {
    id: 'lieutenant-governor',
    test: rx(String.raw`lt\.? governor|lieutenant governor`),
    resolve: statewide('statewide-executive-other', /^lieutenant governor\b/u),
  },
  {
    id: 'secretary-of-state',
    test: rx('secretary of state'),
    resolve: statewide('secretary-of-state'),
  },
  { id: 'state-treasurer', test: rx('state treasurer'), resolve: statewide('state-treasurer') },
  {
    id: 'attorney-general',
    test: rx('attorney general'),
    resolve: statewide('attorney-general'),
  },
  {
    id: 'state-board-of-education',
    test: rx('state board of education'),
    resolve: titledSeat('state-education-board', 'congressional district', 'number'),
  },
  {
    id: 'university-regent',
    test: rx('university of colorado board of regents'),
    resolve: titledSeat('university-regent', 'congressional district', 'number'),
  },
  {
    id: 'state-senate',
    test: rx('state senate'),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx('state house of representatives'),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'rtd-director',
    test: rx('rtd board of directors'),
    resolve: titledSeat('transit-board', 'district', 'letter'),
  },
  {
    id: 'supreme-court',
    test: rx('colorado supreme court'),
    resolve: statewide('state-appellate-judge', /^justice of the colorado supreme court$/u),
  },
  {
    id: 'court-of-appeals',
    test: rx('colorado court of appeals'),
    resolve: statewide('state-appellate-judge', /^judge of the colorado court of appeals$/u),
  },
  {
    id: 'denver-juvenile-court',
    test: rx('dist(?:rict|irct) court - denver juvenile court'),
    resolve: statewide(
      'trial-judge',
      /^judge of the juvenile court of the city and county of denver$/u,
    ),
  },
  {
    id: 'denver-probate-court',
    test: rx('dist(?:rict|irct) court - denver probate court'),
    resolve: statewide(
      'trial-judge',
      /^judge of the probate court of the city and county of denver$/u,
    ),
  },
  { id: 'district-court', test: rx('district court'), resolve: districtCourt },
  { id: 'county-court', test: rx('county court'), resolve: countyCourt },
];

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = normaliseOfficeText(row.office_text);
  for (const contestRule of CO_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      return contestRule.resolve(m, row, parse);
    }
  }
  return null;
}
