// Virginia's contest map (PIPE-filings contest maps): a list row's office title and district placed on
// the offices of the state's stage outputs. Each rule reads `normaliseOfficeText` of the office and
// district cells; local offices are placed within the row's locality, a county or an independent city
// (a county-equivalent of its own). A rule places a row only when exactly one office qualifies (an
// office with an election on the row's date wins a tie of several); otherwise the hint is null and
// the worker's matcher takes the row.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { senateSeatOfYear } from '../../../sources/state-results/contest-maps/senate.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const STATE_KEY = 'state:VA';
const STATE_FIPS = '51';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function named(m: RegExpExecArray, group: string): string {
  return m.groups?.[group] ?? '';
}

/** A district written `5th District`, `District 5`, or bare `5` (as the historical results database writes it). */
const NUMBERED = String.raw`(?:(?<n>\d{1,3})(?:st|nd|rd|th) district|district (?<m>\d{1,3})|(?<bare>[1-9]\d{0,2}))`;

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

/** A seat of a state-wide body by its TIGER district: `tiger:<layer>:51` and the number padded to `width` digits. */
function numberedSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl', width: number) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = named(m, 'n') || named(m, 'm') || named(m, 'bare');
    if (number === '') {
      return null;
    }
    const districtKey = `tiger:${layer}:${STATE_FIPS}${String(Number(number)).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) => office.officeTypeId === officeTypeId && office.districtKey === districtKey,
      ),
      row,
      parse,
    );
  };
}

/** The county or independent city a row's locality names (normalised name equality), or when `fromDistrict` is true and jurisdiction_text is absent, a whole county or independent city named in district_text. */
function localityUnits(
  parse: ParseContext,
  row: AllowedFilingRow,
  fromDistrict = false,
): ContestJurisdiction[] {
  const raw =
    row.jurisdiction_text ??
    (fromDistrict &&
    row.district_text !== null &&
    /\b(?:county|city)$/iu.test(row.district_text.trim())
      ? row.district_text
      : null);
  if (raw === null) {
    return [];
  }
  const locality = normaliseOfficeText(raw);
  return parse.jurisdictions.filter(
    (unit) =>
      (unit.kind === 'county' || unit.kind === 'city') &&
      normaliseOfficeText(unit.name) === locality,
  );
}

function officesIn(
  parse: ParseContext,
  units: readonly ContestJurisdiction[],
  keep: (office: ContestOffice) => boolean,
): ContestOffice[] {
  const keys = new Set(units.map((unit) => unit.key));
  return parse.offices.filter((office) => keys.has(office.jurisdictionKey) && keep(office));
}

/** Words of a seat label compared plainly: `brookland district` and `supervisor, brookland` share `brookland`. */
function seatWords(text: string): string {
  return normaliseOfficeText(text)
    .replace(/[,.]/gu, ' ')
    .replace(/\b(?:district|ward|borough|seat)\b/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** A body's offices narrowed by the row's district cell when there are several: the one whose title ends with its words. */
function bySeat(offices: readonly ContestOffice[], row: AllowedFilingRow): ContestOffice[] {
  if (offices.length <= 1 || row.district_text === null) {
    return [...offices];
  }
  const words = seatWords(row.district_text);
  if (words === '') {
    return [...offices];
  }
  return offices.filter((office) => {
    const title = seatWords(office.title);
    return title === words || title.endsWith(` ${words}`);
  });
}

/** The constitutional officers of a county or independent city, by their office type. */
const CONSTITUTIONAL: readonly { readonly test: RegExp; readonly officeTypeId: string }[] = [
  { test: /^sheriff\b/u, officeTypeId: 'sheriff' },
  { test: /^commonwealth['’]s attorney\b/u, officeTypeId: 'district-attorney' },
  { test: /^clerk of (?:the )?(?:circuit )?court\b/u, officeTypeId: 'county-row-other' },
  { test: /^commissioner of (?:the )?revenue\b/u, officeTypeId: 'county-assessor' },
  { test: /^treasurer\b/u, officeTypeId: 'county-treasurer' },
];

/** The town a row names: in the office cell after the body (`Member Town Council - Belle Haven`, `Mayor, Town of Fincastle`), else in the district cell (`Town of Belle Haven`, or bare `Big Stone Gap` for a town council contest). */
function townNamed(body: RegExp, row: AllowedFilingRow, bareDistrictTown = false): string | null {
  const fromTitle = normaliseOfficeText(row.office_text)
    .replace(body, '')
    .replace(/^[\s,-]+/u, '')
    .replace(/(?:\s*-\s*special)+$/u, '')
    .replace(/^town of /u, '')
    .trim();
  if (fromTitle !== '' && !/^(?:at large|special)$/u.test(fromTitle)) {
    return fromTitle;
  }
  const district = row.district_text === null ? '' : normaliseOfficeText(row.district_text);
  const town = /^town of (?<town>.+)$/u.exec(district)?.groups?.['town'];
  if (town !== undefined) {
    return town;
  }
  if (bareDistrictTown && district !== '' && !/\b(?:county|city|district|ward)\b/u.test(district)) {
    return district;
  }
  return null;
}

/** The town's jurisdiction (a census place named `<town> town`), else the row's locality when it is a city (or an independent city named in district_text when jurisdiction_text is null). */
function placeUnits(
  parse: ParseContext,
  town: string | null,
  row: AllowedFilingRow,
): ContestJurisdiction[] {
  if (town !== null) {
    const district = normaliseOfficeText(row.district_text ?? '');
    if (district.startsWith('town of ') && district !== `town of ${town}`) {
      return [];
    }
    const places = parse.jurisdictions.filter(
      (unit) => unit.kind === 'city' && normaliseOfficeText(unit.name) === `${town} town`,
    );
    return places.length === 1 ? places : [];
  }
  const local = localityUnits(parse, row).filter((unit) => unit.kind === 'city');
  if (local.length > 0 || row.jurisdiction_text !== null || row.district_text === null) {
    return local;
  }
  const district = normaliseOfficeText(row.district_text);
  if (!district.endsWith(' city')) {
    return [];
  }
  return parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && normaliseOfficeText(unit.name) === district,
  );
}

/** The two Virginia towns that operate independent town school divisions within a county. */
const TOWN_SCHOOL_DIVISIONS = /\b(colonial beach|west point)\b/iu;

/** The school division of the row's locality: town school divisions (Colonial Beach, West Point) first, else the school district named `<locality> public schools`, else the one school district whose parent is the locality. */
function schoolUnits(parse: ParseContext, row: AllowedFilingRow): ContestJurisdiction[] {
  const townMatch = TOWN_SCHOOL_DIVISIONS.exec(
    `${row.office_text} ${row.district_text ?? ''} ${row.jurisdiction_text ?? ''}`,
  );
  if (townMatch?.[1] !== undefined) {
    const town = normaliseOfficeText(townMatch[1]);
    const townNames = new Set([`${town} town public schools`, `${town} public schools`]);
    return parse.jurisdictions.filter(
      (unit) => unit.kind === 'school_district' && townNames.has(normaliseOfficeText(unit.name)),
    );
  }
  const raw =
    row.jurisdiction_text ??
    (row.district_text !== null && /\b(?:county|city)$/iu.test(row.district_text.trim())
      ? row.district_text
      : null);
  if (raw === null) {
    return [];
  }
  const locality = normaliseOfficeText(raw);
  const names = new Set([`${locality} public schools`, `${locality} schools`]);
  const byName = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && names.has(normaliseOfficeText(unit.name)),
  );
  if (byName.length > 0) {
    return byName;
  }
  // `Alleghany Highlands Public Schools` is the division of Alleghany County without its name.
  const parents = new Set(localityUnits(parse, row, true).map((unit) => unit.key));
  const children = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'school_district' && unit.parentKey !== null && parents.has(unit.parentKey),
  );
  return children.length === 1 ? children : [];
}

/** The contest rules, in the order they are tried. */
export const VA_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`(?:member,? )?(?:united states|u\.? ?s\.?) senate(?: statewide)?`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ) ?? senateSeatOfYear(row, parse),
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:member,? )?(?:(?:united states|u\.? ?s\.?) )?house of representatives ${NUMBERED}`,
    ),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`(?:member,? senate of virginia|state senate) ${NUMBERED}`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(String.raw`(?:member,? )?house of delegates ${NUMBERED}`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'statewide',
    test: rx(String.raw`(?<role>governor|lieutenant governor|attorney general)(?: statewide)?`),
    resolve: (m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            office.jurisdictionKey === STATE_KEY &&
            normaliseOfficeText(office.title) === named(m, 'role'),
        ),
        row,
        parse,
      ),
  },
  {
    id: 'constitutional-officer',
    test: rx(
      String.raw`(?<role>sheriff|commonwealth['’]s attorney|clerk of (?:the )?(?:circuit )?court|commissioner of (?:the )?revenue|treasurer)(?: .*)?`,
    ),
    resolve: (m, row, parse) => {
      const type = CONSTITUTIONAL.find((entry) => entry.test.test(named(m, 'role')));
      if (type === undefined) {
        return null;
      }
      return pickOne(
        officesIn(
          parse,
          localityUnits(parse, row, true),
          (office) => office.officeTypeId === type.officeTypeId,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'board-of-supervisors',
    test: rx(
      String.raw`(?:member,? |chair(?:man|person)?,? (?:at[- ]large,? )?)?(?:board of supervisors|county board|county supervisor)(?: .*)?`,
    ),
    resolve: (_m, row, parse) =>
      pickOne(
        bySeat(
          officesIn(
            parse,
            localityUnits(parse, row, true).filter((unit) => unit.kind === 'county'),
            (office) => office.officeTypeId === 'county-commission',
          ),
          row,
        ),
        row,
        parse,
      ),
  },
  {
    id: 'school-board',
    test: rx(String.raw`(?:member,? )?school board(?: .*)?`),
    resolve: (_m, row, parse) =>
      pickOne(
        bySeat(
          officesIn(
            parse,
            schoolUnits(parse, row),
            (office) => office.officeTypeId === 'school-board',
          ),
          row,
        ),
        row,
        parse,
      ),
  },
  {
    id: 'city-council',
    test: rx(String.raw`(?:member,? )?city council(?: .*)?`),
    resolve: (_m, row, parse) =>
      pickOne(
        bySeat(
          officesIn(
            parse,
            localityUnits(parse, row, true).filter((unit) => unit.kind === 'city'),
            (office) => office.officeTypeId === 'city-council',
          ),
          row,
        ),
        row,
        parse,
      ),
  },
  {
    id: 'town-council',
    test: rx(String.raw`(?:member,? )?town council(?:[ ,-].*)?`),
    resolve: (_m, row, parse) => {
      const town = townNamed(/^(?:member,? )?town council/u, row, true);
      if (town === null) {
        return null;
      }
      return pickOne(
        officesIn(
          parse,
          placeUnits(parse, town, row),
          (office) => office.officeTypeId === 'city-council',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'mayor',
    test: rx(String.raw`mayor(?:[ ,-].*)?`),
    resolve: (_m, row, parse) =>
      pickOne(
        officesIn(
          parse,
          placeUnits(parse, townNamed(/^mayor/u, row), row),
          (office) => office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'soil-water',
    test: rx(
      String.raw`(?:director,? )?(?<name>.+?) soil and water conservation district(?: director)?(?: .*)?`,
    ),
    resolve: (m, row, parse) => {
      const prefix = `${named(m, 'name')} soil and water conservation district`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            office.officeTypeId === 'soil-water-conservation-board' &&
            normaliseOfficeText(office.title).startsWith(prefix),
        ),
        row,
        parse,
      );
    },
  },
];

/** The text the rules read: `normaliseOfficeText` of the office cell and, after one space, the district cell. */
function ruleText(row: AllowedFilingRow): string {
  const district = row.district_text === null ? '' : ` ${row.district_text}`;
  return normaliseOfficeText(`${row.office_text}${district}`);
}

/** A local special can share the general list and date with a regular contest for the same body. */
export function isLocalSpecial(office: string): boolean {
  return /^member,? (?:city council|town council|school board|board of supervisors)\b.*[-,] *special(?: - |$)/u.test(
    normaliseOfficeText(office),
  );
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = ruleText(row);
  for (const contestRule of VA_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      const slug = contestRule.resolve(m, row, parse);
      if (slug === null || !isLocalSpecial(row.office_text)) {
        return slug;
      }
      const specials = parse.elections.filter(
        (e) =>
          e.officeSlug === slug &&
          e.date === row.election_date &&
          e.kind === 'special' &&
          e.party === null,
      );
      return specials.length === 1 && parse.offices.some((o) => o.slug === slug && !o.placeholder)
        ? slug
        : null;
    }
  }
  return null;
}
