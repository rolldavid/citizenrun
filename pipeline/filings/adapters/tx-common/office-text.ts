// Texas office texts to office slugs, shared by the Texas candidate-list adapters and the Texas
// results export: deterministic rules over the normalised office text, each naming an office type
// and how its office is placed (by district, statewide by title, on the county, or on the county
// party). A row no rule places, or that several offices fit, keeps a null hint and the worker's
// matcher takes it.
//
// The rules are written over the titles of Texas's s04-expand and s02-known offices, one per kind
// of office those outputs hold; the list's own office texts replace them when an adapter is built
// on a list. Judicial offices have no rule (P8-71).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';

export type TxOfficeRule = {
  readonly id: string; // stable rule id, used in test names
  readonly test: RegExp; // over normaliseTxOfficeText(office_text)
  readonly officeTypeId: string; // an id of data/office-types.yaml
  readonly place: 'cd' | 'sldu' | 'sldl' | 'statewide' | 'county_title' | 'precinct_party';
};

/** Texas's state FIPS code, the prefix of its TIGER district keys. */
const TX_FIPS = '48';

/** NFKC, upper case, every character but letters and digits to one space, collapsed, trimmed. */
export function normaliseTxOfficeText(text: string): string {
  return text
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The rules, in the order they are tried; the first match wins. */
export const TX_OFFICE_RULES: readonly TxOfficeRule[] = [
  {
    id: 'us-senate',
    test: /^(?:U S|UNITED STATES) SENATOR\b/u,
    officeTypeId: 'us-senate',
    place: 'statewide',
  },
  {
    id: 'us-house',
    test: /^(?:U S|UNITED STATES) REPRESENTATIVE\b/u,
    officeTypeId: 'us-house',
    place: 'cd',
  },
  { id: 'state-senate', test: /^STATE SENATOR\b/u, officeTypeId: 'state-senate', place: 'sldu' },
  {
    id: 'state-house',
    test: /^STATE REPRESENTATIVE\b/u,
    officeTypeId: 'state-house',
    place: 'sldl',
  },
  {
    id: 'lieutenant-governor',
    test: /^LIEUTENANT GOVERNOR$/u,
    officeTypeId: 'statewide-executive-other',
    place: 'statewide',
  },
  { id: 'governor', test: /^GOVERNOR$/u, officeTypeId: 'governor', place: 'statewide' },
  {
    id: 'attorney-general',
    test: /^ATTORNEY GENERAL$/u,
    officeTypeId: 'attorney-general',
    place: 'statewide',
  },
  {
    id: 'comptroller',
    test: /^COMPTROLLER OF PUBLIC ACCOUNTS$/u,
    officeTypeId: 'state-treasurer',
    place: 'statewide',
  },
  {
    id: 'general-land-office',
    test: /^COMMISSIONER OF (?:THE )?GENERAL LAND OFFICE$/u,
    officeTypeId: 'oil-gas-land-commission',
    place: 'statewide',
  },
  {
    id: 'precinct-chair',
    test: /\bPRECINCT CHAIR\b/u,
    officeTypeId: 'party-precinct-committee',
    place: 'precinct_party',
  },
  {
    id: 'county-chair',
    test: /\bCOUNTY CHAIR\b/u,
    officeTypeId: 'party-committee',
    place: 'precinct_party',
  },
  {
    id: 'county-judge',
    test: /^COUNTY JUDGE$/u,
    officeTypeId: 'county-executive',
    place: 'county_title',
  },
  {
    id: 'county-commissioner',
    test: /^COUNTY COMMISSIONER\b/u,
    officeTypeId: 'county-commission',
    place: 'county_title',
  },
  {
    id: 'county-clerk',
    test: /^COUNTY CLERK$/u,
    officeTypeId: 'county-clerk',
    place: 'county_title',
  },
  {
    id: 'district-clerk',
    test: /^(?:COUNTY )?DISTRICT CLERK$/u,
    officeTypeId: 'county-row-other',
    place: 'county_title',
  },
  { id: 'sheriff', test: /^(?:COUNTY )?SHERIFF$/u, officeTypeId: 'sheriff', place: 'county_title' },
  {
    id: 'tax-assessor-collector',
    test: /^(?:COUNTY )?TAX ASSESSOR COLLECTOR$/u,
    officeTypeId: 'county-assessor',
    place: 'county_title',
  },
];

const DISTRICT_NUMBER = /\b(?:DISTRICT|DIST|PCT|PRECINCT|PLACE) 0*(\d+)\b/u;
const BARE_NUMBER = /^0*(\d+)$/u;

/** The number after DISTRICT, DIST, PCT, PRECINCT or PLACE in the normalised text, leading zeros removed; null when there is none. */
export function districtNumber(text: string): string | null {
  return DISTRICT_NUMBER.exec(normaliseTxOfficeText(text))?.[1] ?? null;
}

/** A county's name as it is compared: normalised, without a trailing "county" (`Harris County` is `harris`). */
function countyBase(name: string): string {
  return normaliseOfficeText(name).replace(/ county$/u, '');
}

/** The one county of the context whose name is `name`, with or without "County"; null for none, several or a null name. */
export function txCounty(name: string | null, parse: ParseContext): ContestJurisdiction | null {
  if (name === null) {
    return null;
  }
  const wanted = countyBase(name);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The normalised text less a leading county name (`HARRIS COUNTY SHERIFF` is `COUNTY SHERIFF`). */
function withoutCountyName(text: string, county: ContestJurisdiction | null): string {
  if (county === null) {
    return text;
  }
  const prefix = `${normaliseTxOfficeText(countyBase(county.name))} `;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

/** The first rule whose test matches the normalised text, or null. */
export function matchTxRule(text: string): TxOfficeRule | null {
  return TX_OFFICE_RULES.find((rule) => rule.test.test(text)) ?? null;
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

/** The GEOID of a county jurisdiction, from its `tiger:county:<GEOID>` district; null when it has none. */
function countyGeoid(county: ContestJurisdiction, parse: ParseContext): string | null {
  const prefix = 'tiger:county:';
  const found = parse.districts.filter(
    (district) => district.jurisdictionKey === county.key && district.key.startsWith(prefix),
  );
  const [only] = found;
  return found.length === 1 && only !== undefined ? only.key.slice(prefix.length) : null;
}

/** The offices a rule's place admits for the row; every one is of the rule's type and not a placeholder. */
function placeOffices(
  rule: TxOfficeRule,
  row: AllowedFilingRow,
  parse: ParseContext,
  county: ContestJurisdiction | null,
  number: string | null,
): ContestOffice[] {
  const ofType = parse.offices.filter(
    (office) => office.officeTypeId === rule.officeTypeId && !office.placeholder,
  );
  switch (rule.place) {
    case 'cd':
    case 'sldu':
    case 'sldl': {
      if (number === null) {
        return [];
      }
      const key = `tiger:${rule.place}:${TX_FIPS}${number.padStart(rule.place === 'cd' ? 2 : 3, '0')}`;
      return ofType.filter((office) => office.districtKey === key);
    }
    case 'statewide': {
      const states = new Set(
        parse.jurisdictions.filter((unit) => unit.kind === 'state').map((unit) => unit.key),
      );
      return ofType.filter(
        (office) =>
          states.has(office.jurisdictionKey) && rule.test.test(normaliseTxOfficeText(office.title)),
      );
    }
    case 'county_title': {
      if (county === null) {
        return [];
      }
      return ofType.filter((office) => {
        if (office.jurisdictionKey !== county.key) {
          return false;
        }
        const title = withoutCountyName(normaliseTxOfficeText(office.title), county);
        return rule.test.test(title) && districtNumber(title) === number;
      });
    }
    case 'precinct_party': {
      if (county === null || row.party === null) {
        return [];
      }
      const geoid = countyGeoid(county, parse);
      if (geoid === null) {
        return [];
      }
      const partyKey = `party:TX:${geoid}:${row.party}`;
      // A finance title or an unrecognised ballot format cannot select a
      // precinct by elimination when a county has only one expanded office.
      const offices = ofType.filter((office) => office.jurisdictionKey === partyKey);
      if (
        rule.officeTypeId === 'party-precinct-committee' &&
        parse.offices.some(
          (o) =>
            o.officeTypeId === rule.officeTypeId &&
            o.jurisdictionKey === partyKey &&
            o.districtKey !== 'county_approx:' + partyKey,
        )
      )
        return [];
      return offices;
    }
  }
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveTxOffice(
  row: AllowedFilingRow,
  parse: ParseContext,
  county: ContestJurisdiction | null,
): string | null {
  const text = withoutCountyName(normaliseTxOfficeText(row.office_text), county);
  const rule = matchTxRule(text);
  if (rule === null) {
    return null;
  }
  const districtText = row.district_text === null ? '' : normaliseTxOfficeText(row.district_text);
  const number =
    districtNumber(`${text} ${districtText}`) ?? BARE_NUMBER.exec(districtText)?.[1] ?? null;
  return pickOne(placeOffices(rule, row, parse, county, number), row, parse);
}
