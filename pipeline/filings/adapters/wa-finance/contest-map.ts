// The Washington finance-registration contest map: the Public Disclosure Commission writes an office
// (`COUNTY SHERIFF`), its jurisdiction (`FRANKLIN CO`, `CITY OF SPOKANE`, `State of Washington`) and a
// position or legislative district in columns of their own. Each rule below names the offices it
// reads; county, city, town and port offices are rewritten in the list form the VoteWA rules read
// (`FRANKLIN COUNTY SHERIFF`) and placed by those rules unchanged (PIPE-filings 8.4). A row no
// rule places, or that several offices fit, keeps a null hint and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';
import { resolveOffice as resolveWaListOffice } from '../wa-sos/contest-map.ts';

/** Washington's state FIPS code, the prefix of its TIGER district keys. */
const WA_FIPS = '53';

/** The parts of a registration row the rules read, recovered from the row's own fields. */
export type WaFinanceContest = {
  readonly office: string;
  readonly jurisdiction: string | null;
  readonly legislativeDistrict: string | null;
  readonly position: string | null;
};

export type WaFinanceRule = {
  readonly id: string;
  readonly test: RegExp; // over the office as written, upper case
  readonly resolve: (
    m: RegExpExecArray,
    contest: WaFinanceContest,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** A jurisdiction as written, less the trailing ` *` the Commission adds to some names. */
function jurisdictionName(jurisdiction: string | null): string | null {
  if (jurisdiction === null) {
    return null;
  }
  const name = jurisdiction.replace(/\s*\*\s*$/u, '').trim();
  return name === '' ? null : name;
}

/** The slug of the one office the VoteWA rules place for a list-form office text and label. */
function placeAsList(
  row: AllowedFilingRow,
  parse: ParseContext,
  officeText: string,
  label: string | null,
): string | null {
  return resolveWaListOffice({ ...row, office_text: officeText, district_text: label }, parse);
}

/** A position label as the list writes a seat: `POSITION 4` for a bare number, else the text less a leading copy of the office name. */
function seatLabel(office: string, position: string | null): string | null {
  if (position === null) {
    return null;
  }
  if (/^\d+$/u.test(position)) {
    return `POSITION ${position}`;
  }
  const prefix = `${office.toUpperCase()} `;
  const upper = position.toUpperCase();
  return upper.startsWith(prefix) ? position.slice(prefix.length) : position;
}

/** The county roles of the VoteWA county rule, by the Commission's office name. */
const COUNTY_ROLES: Readonly<Record<string, string>> = {
  SHERIFF: 'SHERIFF',
  AUDITOR: 'AUDITOR',
  ASSESSOR: 'ASSESSOR',
  CLERK: 'CLERK',
  CORONER: 'CORONER',
  TREASURER: 'TREASURER',
  PROSECUTOR: 'PROSECUTING ATTORNEY',
  COMMISSIONER: 'COMMISSIONER',
};

/** The rules, in the order they are tried; the first whose test matches the office decides. */
export const WA_FINANCE_CONTEST_RULES: readonly WaFinanceRule[] = [
  {
    // A legislative seat: the chamber's TIGER district, and for the House the position in the title.
    id: 'legislature',
    test: /^STATE (SENATOR|REPRESENTATIVE)$/u,
    resolve(m, contest, _row, parse) {
      const district = contest.legislativeDistrict;
      if (district === null || !/^\d{1,3}$/u.test(district)) {
        return null;
      }
      const senate = m[1] === 'SENATOR';
      const key = `tiger:${senate ? 'sldu' : 'sldl'}:${WA_FIPS}${district.padStart(3, '0')}`;
      const position = contest.position !== null && /^\d+$/u.test(contest.position);
      const found = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.officeTypeId === (senate ? 'state-senate' : 'state-house') &&
          office.districtKey === key &&
          (senate ||
            !position ||
            normaliseOfficeText(office.title).includes(`position ${contest.position}`)),
      );
      return found.length === 1 ? (found[0]?.slug ?? null) : null;
    },
  },
  {
    // A county office of `<NAME> CO`, as the list writes `<NAME> COUNTY <ROLE>` with `DISTRICT <n>`.
    id: 'county',
    test: /^COUNTY (SHERIFF|AUDITOR|ASSESSOR|CLERK|CORONER|TREASURER|PROSECUTOR|COMMISSIONER)$/u,
    resolve(m, contest, row, parse) {
      const county = /^(.+?) CO$/iu.exec(jurisdictionName(contest.jurisdiction) ?? '');
      const role = COUNTY_ROLES[m[1] ?? ''];
      if (county === null || role === undefined) {
        return null;
      }
      const position = contest.position;
      const label = position !== null && /^\d+$/u.test(position) ? `DISTRICT ${position}` : null;
      return placeAsList(row, parse, `${county[1] ?? ''} COUNTY ${role}`, label);
    },
  },
  {
    // A city or town office of `CITY OF <NAME>` or `TOWN OF <NAME>`, as the list writes `<NAME> CITY <ROLE>`.
    id: 'municipality',
    test: /^(CITY COUNCIL MEMBER|MAYOR)$/u,
    resolve(m, contest, row, parse) {
      const place = /^(CITY|TOWN) OF (.+)$/iu.exec(jurisdictionName(contest.jurisdiction) ?? '');
      if (place === null) {
        return null;
      }
      const role = m[1] === 'MAYOR' ? 'MAYOR' : 'COUNCIL MEMBER';
      return placeAsList(
        row,
        parse,
        `${place[2] ?? ''} ${(place[1] ?? '').toUpperCase()} ${role}`,
        seatLabel(contest.office, contest.position),
      );
    },
  },
  {
    // A port commissioner of `PORT OF <NAME>`, by commissioner district.
    id: 'port',
    test: /^PORT COMMISSIONER$/u,
    resolve(_m, contest, row, parse) {
      const port = jurisdictionName(contest.jurisdiction);
      if (port === null || !/^PORT OF /iu.test(port)) {
        return null;
      }
      const position = contest.position;
      const label = position !== null && /^\d+$/u.test(position) ? `DISTRICT ${position}` : null;
      return placeAsList(row, parse, `${port} COMMISSIONER`, label);
    },
  },
  {
    // Last: a statewide office, the state's office whose title is the office as written.
    id: 'statewide',
    test: /^.+$/u,
    resolve(_m, contest, _row, parse) {
      if (normaliseOfficeText(contest.jurisdiction ?? '') !== 'state of washington') {
        return null;
      }
      const states = new Set(
        parse.jurisdictions.filter((unit) => unit.kind === 'state').map((unit) => unit.key),
      );
      const title = normaliseOfficeText(contest.office);
      const found = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          states.has(office.jurisdictionKey) &&
          normaliseOfficeText(office.title) === title,
      );
      return found.length === 1 ? (found[0]?.slug ?? null) : null;
    },
  },
];

/** A legislative row's district text: `DISTRICT <n>` with ` POSITION <n>` for a House seat. */
const LEGISLATIVE_SEAT = /^DISTRICT (\d{1,3})(?: POSITION (\d+))?$/u;
/** Any other row's district text for a numbered seat. */
const NUMBERED_SEAT = /^POSITION (\d+)$/u;

/** The office, jurisdiction, legislative district and position a row was built from (`waFinanceRow`). */
export function contestOf(row: AllowedFilingRow): WaFinanceContest {
  const comma = row.office_text.indexOf(', ');
  const office = (comma === -1 ? row.office_text : row.office_text.slice(0, comma)).trim();
  const district = row.district_text ?? '';
  if (/^STATE (?:SENATOR|REPRESENTATIVE)$/u.test(office.toUpperCase())) {
    const seat = LEGISLATIVE_SEAT.exec(district);
    return {
      office,
      jurisdiction: row.jurisdiction_text,
      legislativeDistrict: seat?.[1] ?? null,
      position: seat?.[2] ?? null,
    };
  }
  return {
    office,
    jurisdiction: row.jurisdiction_text,
    legislativeDistrict: null,
    position: NUMBERED_SEAT.exec(district)?.[1] ?? (district === '' ? null : district),
  };
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const contest = contestOf(row);
  const office = contest.office.toUpperCase();
  for (const rule of WA_FINANCE_CONTEST_RULES) {
    const m = rule.test.exec(office);
    if (m !== null) {
      return rule.resolve(m, contest, row, parse);
    }
  }
  return null;
}
