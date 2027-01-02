// Massachusetts and Connecticut municipal and ward party committee jurisdictions and offices.
// Under M.G.L. c. 52, §§ 2–4 and 9, each major party elects a ward committee in every ward of a
// city and a town committee in every town at the presidential primaries, and each committee meets
// to choose a chair. Under Conn. Gen. Stat. §§ 9-390 and 9-392, each party maintains a town
// committee in each town and chooses its town chair under party rules.
//
// All units created here carry `kind: 'party'` and `parent_key: null` so party chairs and
// committee members never appear as public officers on a municipal government page.
import {
  BDistrictFallbackSchema,
  BDistrictSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  kebab,
} from '@citizenrun/shared';
import type {
  BDistrict,
  BDistrictFallback,
  BGeometry,
  BJurisdiction,
  FieldMetaRow,
} from '@citizenrun/shared';
import { officeIdentity } from '../../lib/slug.ts';
import type { OfficeEntry, PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { GeometryInputMissing } from '../shared/geometry-rows.ts';
import { appliesTo, entryOffices, resolveWardDistrictKey, targetWardUnitGeoid } from './offices.ts';
import type { DraftOffice, EntryTarget, OfficeContext } from './offices.ts';
import type { FallbackRowFn, PartyDraft } from './party.ts';
import type { UnionRowFn } from './statewide.ts';
import type { ExpandUnit } from './units.ts';

type MajorParty = 'democratic' | 'republican';

const BOSTON_PLACE_GEOID = '2507000';
const CAMBRIDGE_PLACE_GEOID = '2511000';

function numericWards(count: number): readonly string[] {
  return Array.from({ length: count }, (_, idx) => String(idx + 1));
}

/**
 * All 39 Massachusetts cities divided into official voting wards (285 wards total) per the
 * Secretary of the Commonwealth Elections Division PD43+ ward/precinct tabulation (2021–2022
 * decennial reprecincting) and M.G.L. c. 52, §§ 2–4, 9. Lawrence designates its six wards by
 * letter (A–F); the other 38 warded cities number their wards 1..N. Non-warded Massachusetts
 * cities (such as Amesbury, Barnstable, Braintree, Framingham, Watertown, and Weymouth) elect
 * precinct-only municipal districts and keep a single municipal party committee per party.
 */
export const MA_WARDED_CITIES: Readonly<Record<string, readonly string[]>> = {
  attleboro: numericWards(6),
  beverly: numericWards(6),
  boston: numericWards(22),
  brockton: numericWards(7),
  cambridge: numericWards(11),
  chelsea: numericWards(4),
  chicopee: numericWards(9),
  everett: numericWards(6),
  'fall river': numericWards(9),
  fitchburg: numericWards(6),
  gardner: numericWards(5),
  gloucester: numericWards(5),
  haverhill: numericWards(7),
  holyoke: numericWards(7),
  lawrence: ['A', 'B', 'C', 'D', 'E', 'F'],
  leominster: numericWards(5),
  lowell: numericWards(8),
  lynn: numericWards(7),
  malden: numericWards(8),
  marlborough: numericWards(7),
  medford: numericWards(8),
  melrose: numericWards(7),
  'new bedford': numericWards(6),
  newburyport: numericWards(6),
  newton: numericWards(8),
  'north adams': numericWards(5),
  northampton: numericWards(7),
  peabody: numericWards(6),
  pittsfield: numericWards(7),
  quincy: numericWards(6),
  revere: numericWards(6),
  salem: numericWards(7),
  somerville: numericWards(7),
  springfield: numericWards(8),
  taunton: numericWards(8),
  waltham: numericWards(9),
  westfield: numericWards(6),
  woburn: numericWards(7),
  worcester: numericWards(10),
};

const BOSTON_DEMOCRATIC_2024_URL =
  'https://www.boston.gov/sites/default/files/file/2024/04/014%20-%202024%20-%2003-05-24%20-%20Democratic%20Ward%20Committee%20-%20All%20wards.pdf';
const BOSTON_REPUBLICAN_2024_URL =
  'https://www.boston.gov/sites/default/files/file/2024/04/114%20-%202024%20-%2003-05-24%20-%20Republican%20Ward%20Committee%20-%20All%20wards.pdf';
const CAMBRIDGE_DEMOCRATIC_2024_URL =
  'https://www.cambridgema.gov/-/media/Files/electioncommission/2024presidentialprimary/DemocraticWardCommittee2024.pdf';

/**
 * Verified 2024 Massachusetts Presidential Primary printed ward seat counts (March 5, 2024).
 * Active until 30 days after the next presidential primary on March 7, 2028 (M.G.L. c. 52, § 2).
 */
export const MA_WARD_COMMITTEE_2024 = {
  checkedAt: '2026-12-27T00:00:00.000Z',
  recheckOn: '2028-04-06',
  boston: {
    wards: 22,
    democratic: {
      sourceUrl: BOSTON_DEMOCRATIC_2024_URL,
      citation: 'City of Boston Election Department, March 5, 2024 Presidential Primary Results',
      seatsByWard: {
        1: 21,
        2: 21,
        3: 35,
        4: 35,
        5: 35,
        6: 35,
        7: 35,
        8: 15,
        9: 21,
        10: 35,
        11: 35,
        12: 31,
        13: 35,
        14: 35,
        15: 35,
        16: 28,
        17: 21,
        18: 35,
        19: 35,
        20: 35,
        21: 21,
        22: 21,
      } as Readonly<Record<number, number>>,
    },
    republican: {
      sourceUrl: BOSTON_REPUBLICAN_2024_URL,
      citation: 'City of Boston Election Department, March 5, 2024 Presidential Primary Results',
      seatsByWard: {
        1: 20,
        2: 35,
        3: 35,
        4: 35,
        5: 25,
        6: 5,
        7: 8,
        8: 15,
        9: 35,
        10: 35,
        11: 20,
        12: 34,
        13: 35,
        14: 35,
        15: 35,
        16: 35,
        17: 4,
        18: 35,
        19: 35,
        20: 35,
        21: 35,
        22: 35,
      } as Readonly<Record<number, number>>,
    },
  },
  cambridge: {
    wards: 11,
    democratic: {
      sourceUrl: CAMBRIDGE_DEMOCRATIC_2024_URL,
      citation: 'Cambridge Election Commission, March 5, 2024 Presidential Primary Results',
      seatsByWard: {
        1: 35,
        2: 35,
        3: 35,
        4: 35,
        5: 30,
        6: 35,
        7: 35,
        8: 35,
        9: 35,
        10: 35,
        11: 35,
      } as Readonly<Record<number, number>>,
    },
  },
} as const;

const MA_CHAIR_SOURCE_URL =
  'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter52/Section4';
const MA_CHAIR_QUOTE =
  'Each city, ward and town committee shall within ten days after the thirtieth day next following the election of its members, meet and organize by the choice of a chairman, a secretary, a treasurer and such other officers as it may decide to elect';
const CT_CHAIR_SOURCE_URL = 'https://www.cga.ct.gov/current/pub/chap_153.htm';
const CT_CHAIR_QUOTE =
  'A town committee shall be selected by each party in each town, in accordance with the provisions of sections 9-382 to 9-450, inclusive';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function partyLabel(party: string): string {
  return party
    .split('_')
    .filter((word) => word !== '')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

function stripMunicipalSuffix(name: string): string {
  return name.replace(/\s+(?:city|town|borough)$/iu, '').trim();
}

function normalizedPlaceStem(name: string): string {
  return stripMunicipalSuffix(name)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function unitPid(unit: ExpandUnit): string {
  return unit.key.startsWith('census:') ? unit.key.slice('census:'.length) : unit.key;
}

function wardedMaCityKey(unit: ExpandUnit): string | null {
  if (unit.placeGeoid === BOSTON_PLACE_GEOID) return 'boston';
  if (unit.placeGeoid === CAMBRIDGE_PLACE_GEOID) return 'cambridge';
  const stem = normalizedPlaceStem(unit.name);
  return Object.hasOwn(MA_WARDED_CITIES, stem) ? stem : null;
}

function wardKeyTag(wardLabel: string): string {
  return /^\d+$/u.test(wardLabel)
    ? `w${wardLabel.padStart(2, '0')}`
    : `w${wardLabel.toLowerCase()}`;
}

/** True while the reviewed March 5, 2024 printed ward seat counts remain in their statutory term. */
export function maWardSeatsActive(today: string, now: Date): boolean {
  const { checkedAt, recheckOn } = MA_WARD_COMMITTEE_2024;
  const instant = now.toISOString();
  return (
    today < recheckOn && instant.slice(0, 10) < recheckOn && checkedAt.slice(0, 10) < recheckOn
  );
}

type VerifiedWardSeat = {
  readonly seats: number;
  readonly meta: FieldMetaRow;
};

function verifiedMaWardSeat(
  city: 'boston' | 'cambridge',
  party: string,
  ward: number,
  today: string,
  now: Date,
): VerifiedWardSeat | null {
  if (!maWardSeatsActive(today, now)) return null;
  if (party !== 'democratic' && party !== 'republican') return null;
  const major: MajorParty = party;
  if (city === 'boston') {
    const info = MA_WARD_COMMITTEE_2024.boston[major];
    const seats = info.seatsByWard[ward];
    if (seats === undefined) return null;
    return {
      seats,
      meta: {
        source_url: info.sourceUrl,
        quote: `VOTE FOR UP TO ${String(seats)} - WARD ${String(ward)}`,
        confidence: 'medium',
        checked_at: MA_WARD_COMMITTEE_2024.checkedAt,
        rule_citation: info.citation,
      },
    };
  }
  if (major === 'democratic') {
    const info = MA_WARD_COMMITTEE_2024.cambridge.democratic;
    const seats = info.seatsByWard[ward];
    if (seats === undefined) return null;
    return {
      seats,
      meta: {
        source_url: info.sourceUrl,
        quote: `WARD ${String(ward)} (elect ${String(seats)})`,
        confidence: 'medium',
        checked_at: MA_WARD_COMMITTEE_2024.checkedAt,
        rule_citation: info.citation,
      },
    };
  }
  return null;
}

function chairDraft(input: {
  readonly state: 'MA' | 'CT';
  readonly jurisdictionKey: string;
  readonly jurisdictionName: string;
  readonly districtKey: string;
  readonly countyGeoid: string | null;
  readonly party: string;
  readonly checkedAt: string;
}): PartyDraft {
  const identity = officeIdentity(input.jurisdictionKey, 'party-committee', input.districtKey);
  const title = `${input.jurisdictionName} Chair`;
  const sourceUrl = input.state === 'MA' ? MA_CHAIR_SOURCE_URL : CT_CHAIR_SOURCE_URL;
  const quote = input.state === 'MA' ? MA_CHAIR_QUOTE : CT_CHAIR_QUOTE;
  const citation =
    input.state === 'MA' ? 'M.G.L. c. 52, § 4' : 'Conn. Gen. Stat. §§ 9-390(b), 9-392';
  const meta: FieldMetaRow = {
    source_url: sourceUrl,
    quote,
    confidence: 'medium',
    checked_at: input.checkedAt,
    rule_citation: citation,
  };
  // Massachusetts has the committee choose its chair when it meets; Connecticut leaves the way to
  // the rules of the party (§ 9-393).
  const selection = input.state === 'MA' ? ('party_meeting' as const) : null;
  const draft: DraftOffice = {
    identity,
    jurisdictionName: input.jurisdictionName,
    office: {
      jurisdiction_key: input.jurisdictionKey,
      district_key: input.districtKey,
      office_type_id: 'party-committee',
      title,
      placeholder: true,
      seats: 1,
      body_size: null,
      vacant_seats_up_next: null,
      term_years: null,
      term_limit_terms: null,
      partisan: true,
      party_selection: selection,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      pay_max_cents: null,
      pay_max_period: null,
      pay_max_annual_cents: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      field_meta: {
        partisan: meta,
        ...(selection === null ? {} : { party_selection: meta }),
      },
    },
    powers: [],
    ref: {
      identity,
      origin: 's04-expand',
      template_key: null,
      office_type_id: 'party-committee',
      jurisdiction_key: input.jurisdictionKey,
      jurisdiction_kind: 'party',
      district_key: input.districtKey,
      county_geoid: input.countyGeoid,
      party: input.party,
      party_selection: selection,
      partisan: true,
      schedule: null,
      track_set: null,
      stagger: [],
      stagger_group: null,
      seats: 1,
      body_size: null,
      term_years: null,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: null,
      population: null,
    },
    seatsUpNext: 'none',
    statewide: false,
  };
  return draft;
}

function applyVerifiedWardSeat(draft: DraftOffice, verified: VerifiedWardSeat): PartyDraft {
  return {
    ...draft,
    office: {
      ...draft.office,
      placeholder: false,
      seats: verified.seats,
      field_meta: {
        ...draft.office.field_meta,
        seats: verified.meta,
      },
    },
    ref: {
      ...draft.ref,
      seats: verified.seats,
      template_seats: verified.seats,
    },
    seatsUpNext: 'contests',
  };
}

function resolveViaGeometry(
  unit: ExpandUnit,
  geometry: ReadonlyMap<string, BGeometry>,
): { readonly viaKeys: readonly string[]; readonly viaRows: readonly BGeometry[] } {
  const viaKeys = unit.exactViaKeys.length > 0 ? unit.exactViaKeys : [unit.ownDistrictKey];
  const viaRows = viaKeys.map((key) => {
    const row = geometry.get(key);
    if (row === undefined) {
      throw new GeometryInputMissing(key);
    }
    return row;
  });
  return { viaKeys, viaRows };
}

/**
 * Selects the Massachusetts and Connecticut municipalities eligible for local party committee
 * jurisdictions, enforcing a strict cap of one body per town/city and party.
 *
 * In Connecticut, sub-municipal boroughs inside a town (every borough except consolidated
 * Naugatuck borough) and sub-municipal cities whose parent town already exists as a township
 * unit (such as Groton city inside Groton town) are excluded so each of the 169 towns gets one
 * town committee per party.
 */
function eligibleMunicipalUnits(
  state: 'MA' | 'CT',
  units: readonly ExpandUnit[],
): readonly ExpandUnit[] {
  const raw = units.filter(
    (u) => (u.kind === 'city' || u.kind === 'township') && u.censusActive !== false,
  );
  // Sort townships ahead of cities in CT so a town always takes precedence over a sub-municipal
  // city sharing the same base name (e.g. Groton town vs Groton city).
  const ordered = [...raw].sort((a, b) => {
    if (state === 'CT' && a.kind !== b.kind) {
      return a.kind === 'township' ? -1 : 1;
    }
    return byteOrder(a.key, b.key);
  });
  const seenStems = new Set<string>();
  const kept: ExpandUnit[] = [];
  for (const unit of ordered) {
    if (
      state === 'CT' &&
      /\bborough$/iu.test(unit.name.trim()) &&
      !/^naugatuck\s+borough$/iu.test(unit.name.trim())
    ) {
      continue;
    }
    const stem = normalizedPlaceStem(unit.name);
    if (stem === '' || seenStems.has(stem)) continue;
    seenStems.add(stem);
    kept.push(unit);
  }
  return kept.sort((a, b) => byteOrder(a.key, b.key));
}

export type LocalPartyOutput = {
  readonly jurisdictions: readonly BJurisdiction[];
  readonly districts: readonly BDistrict[];
  readonly fallbacks: readonly BDistrictFallback[];
  readonly geometry: readonly BGeometry[];
  readonly drafts: readonly PartyDraft[];
};

/**
 * Builds municipal and ward party committee jurisdictions and offices for Massachusetts and
 * Connecticut:
 * - Massachusetts: for each of the 39 officially warded cities (285 wards total, including Boston's
 *   22 wards, Cambridge's 11 wards, and Lawrence's 6 lettered wards A–F), one ward committee per
 *   ward and party (with verified 2024 printed ward seat counts where published) plus one statutory
 *   city committee chair body per city and party (M.G.L. c. 52, §§ 2–4); and one town or city
 *   committee per party for every other active municipality.
 * - Connecticut: one town committee per party for each active town or consolidated city.
 *
 * Each ward committee and non-warded municipal/town committee carries a `party-precinct-committee`
 * member office and a `party-committee` chair office on its own `kind: 'party'` jurisdiction. A
 * warded city's statutory city committee carries only its `party-committee` chair office because
 * its membership consists of the ward committees (M.G.L. c. 52, § 3).
 */
function isExactUnitOutline(unit: ExpandUnit): boolean {
  return (
    !unit.ownDistrictKey.startsWith('county_approx:') &&
    !unit.ownDistrictKey.startsWith('parent_fallback:')
  );
}

export async function maCtLocalPartyCommittees(input: {
  readonly state: 'MA' | 'CT';
  readonly stateFips?: string | undefined;
  readonly template: StateTemplate;
  readonly committee: PartyCommittee;
  readonly selection: NonNullable<
    OfficeContext['out']['template']['party_committee']['selection']['value']
  >;
  readonly selectionMeta: FieldMetaRow;
  readonly ctx: OfficeContext;
  readonly units: readonly ExpandUnit[];
  readonly geometry: ReadonlyMap<string, BGeometry>;
  readonly countyZone?: ((countyGeoid: string) => string | null) | undefined;
  readonly fallbackRow: FallbackRowFn;
  readonly unionRow?: UnionRowFn | undefined;
}): Promise<LocalPartyOutput> {
  const jurisdictions: BJurisdiction[] = [];
  const districts: BDistrict[] = [];
  const fallbacks: BDistrictFallback[] = [];
  const geometry: BGeometry[] = [];
  const drafts: PartyDraft[] = [];

  if (input.selection === 'none') {
    return { jurisdictions, districts, fallbacks, geometry, drafts };
  }

  const municipal = eligibleMunicipalUnits(input.state, input.units);
  if (municipal.length === 0) {
    return { jurisdictions, districts, fallbacks, geometry, drafts };
  }

  const checkedAt = input.ctx.now.toISOString();

  async function addLocalPartyUnit(spec: {
    readonly jurisdictionKey: string;
    readonly jurisdictionName: string;
    readonly party: string;
    readonly unit: ExpandUnit;
    readonly viaKeys: readonly string[];
    readonly viaRows: readonly BGeometry[];
    readonly exact: boolean;
    readonly verifiedSeats: VerifiedWardSeat | null;
    readonly includeMembers: boolean;
  }): Promise<void> {
    const districtKey = `parent_fallback:${spec.jurisdictionKey}:all`;
    const timezone =
      spec.unit.timezone ??
      (spec.unit.countyGeoid !== null ? (input.countyZone?.(spec.unit.countyGeoid) ?? null) : null);

    jurisdictions.push(
      BJurisdictionSchema.parse({
        source_key: spec.jurisdictionKey,
        kind: 'party',
        name: spec.jurisdictionName,
        state: input.state,
        census_id: null,
        parent_key: null,
        population: null,
        website: null,
        timezone,
        budget_cents: null,
        budget_year: null,
        census_active: null,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      }),
    );

    const single = spec.exact && spec.viaRows.length === 1 ? spec.viaRows[0] : undefined;
    let exactGeom: BGeometry | null = null;
    if (single !== undefined && single.lookup_wkb !== null && single.display_wkb !== null) {
      exactGeom = BGeometrySchema.parse({ ...single, source_key: districtKey });
    } else if (
      spec.exact &&
      spec.viaRows.length > 1 &&
      input.unionRow !== undefined &&
      input.stateFips !== undefined &&
      spec.viaRows.every((row) => row.lookup_wkb !== null)
    ) {
      const dissolved = await input.unionRow(districtKey, spec.viaRows, input.stateFips);
      if (dissolved.lookup_wkb !== null && dissolved.display_wkb !== null) {
        exactGeom = dissolved;
      }
    }

    if (exactGeom !== null) {
      geometry.push(exactGeom);
      districts.push(
        BDistrictSchema.parse({
          source_key: districtKey,
          jurisdiction_key: spec.jurisdictionKey,
          name: spec.jurisdictionName,
          level: 'special',
          geometry_quality: 'exact',
          geom_hash: exactGeom.geom_hash,
          population: null,
          population_18: null,
          lean: null,
          lean_basis: null,
          field_meta: {},
        }),
      );
    } else {
      const geomRow = await input.fallbackRow(districtKey, spec.viaRows);
      geometry.push(geomRow);
      districts.push(
        BDistrictSchema.parse({
          source_key: districtKey,
          jurisdiction_key: spec.jurisdictionKey,
          name: spec.jurisdictionName,
          level: 'special',
          geometry_quality: 'parent_fallback',
          geom_hash: geomRow.geom_hash,
          population: null,
          population_18: null,
          lean: null,
          lean_basis: null,
          field_meta: {},
        }),
      );
      for (const viaKey of spec.viaKeys) {
        fallbacks.push(
          BDistrictFallbackSchema.parse({
            source_key: `${districtKey}|${viaKey}`,
            district_key: districtKey,
            via_district_key: viaKey,
          }),
        );
      }
    }

    const target: EntryTarget = {
      jurisdictionKey: spec.jurisdictionKey,
      jurisdictionName: spec.jurisdictionName,
      jurisdictionKind: 'party',
      ownDistrictKey: districtKey,
      exactViaKeys: spec.viaKeys,
      placeGeoid: null,
      countyGeoid: spec.unit.countyGeoid,
      population: null,
      party: {
        key: spec.party,
        selection: input.selection as NonNullable<EntryTarget['party']>['selection'],
        meta: input.selectionMeta,
      },
      statewide: false,
    };

    if (spec.includeMembers) {
      input.committee.offices.forEach((entry, idx) => {
        const path = `party_committee.offices.${String(idx)}`;
        if (!appliesTo(entry, path, spec.jurisdictionName, null)) return;
        const scopedEntry: OfficeEntry = { ...entry, title: '{jurisdiction} Member' };
        const made = entryOffices(input.template, scopedEntry, path, target, input.ctx, {
          atLargeOnly: true,
        });
        for (const draft of made.drafts) {
          drafts.push(
            spec.verifiedSeats !== null ? applyVerifiedWardSeat(draft, spec.verifiedSeats) : draft,
          );
        }
      });
    }

    drafts.push(
      chairDraft({
        state: input.state,
        jurisdictionKey: spec.jurisdictionKey,
        jurisdictionName: spec.jurisdictionName,
        districtKey,
        countyGeoid: spec.unit.countyGeoid,
        party: spec.party,
        checkedAt,
      }),
    );
  }

  for (const unit of municipal) {
    const pid = unitPid(unit);
    const baseName = stripMunicipalSuffix(unit.name);
    const { viaKeys, viaRows } = resolveViaGeometry(unit, input.geometry);

    const wardCityKey = input.state === 'MA' ? wardedMaCityKey(unit) : null;
    const exactUnit = isExactUnitOutline(unit);
    if (wardCityKey !== null) {
      const wards = MA_WARDED_CITIES[wardCityKey] ?? [];
      const wardUnit = targetWardUnitGeoid({
        jurisdictionKind: unit.kind,
        countyGeoid: unit.countyGeoid,
        placeGeoid: unit.placeGeoid,
        ownDistrictKey: unit.ownDistrictKey,
      });
      for (const wardLabel of wards) {
        const wardTag = wardKeyTag(wardLabel);
        const numericWard = /^\d+$/u.test(wardLabel) ? Number(wardLabel) : null;
        const wardDistrict = resolveWardDistrictKey(
          input.ctx.districtKeys,
          wardUnit,
          'party-precinct-committee',
          kebab(`Ward ${wardLabel}`),
        );
        const wardGeom = wardDistrict !== null ? input.geometry.get(wardDistrict) : undefined;
        const hasWardOutline =
          wardDistrict !== null &&
          wardGeom !== undefined &&
          wardGeom.lookup_wkb !== null &&
          wardGeom.display_wkb !== null;
        for (const party of input.committee.parties) {
          const jurisdictionKey = `party:MA:ward:${pid}:${wardTag}:${party}`;
          const jurisdictionName = `${baseName} Ward ${wardLabel} ${partyLabel(party)} Ward Committee`;
          const verifiedSeats =
            numericWard !== null && (wardCityKey === 'boston' || wardCityKey === 'cambridge')
              ? verifiedMaWardSeat(wardCityKey, party, numericWard, input.ctx.today, input.ctx.now)
              : null;
          await addLocalPartyUnit({
            jurisdictionKey,
            jurisdictionName,
            party,
            unit,
            viaKeys: hasWardOutline ? [wardDistrict] : viaKeys,
            viaRows: hasWardOutline ? [wardGeom] : viaRows,
            exact: hasWardOutline,
            verifiedSeats,
            includeMembers: true,
          });
        }
      }
      // Under M.G.L. c. 52, §§ 3–4, the ward committees of a city form a statutory city committee
      // that elects its own city chair; members belong to the ward committees so only the chair
      // office is placed on the city committee jurisdiction.
      for (const party of input.committee.parties) {
        const jurisdictionKey = `party:MA:muni:${pid}:${party}`;
        const jurisdictionName = `${baseName} ${partyLabel(party)} City Committee`;
        await addLocalPartyUnit({
          jurisdictionKey,
          jurisdictionName,
          party,
          unit,
          viaKeys,
          viaRows,
          exact: exactUnit,
          verifiedSeats: null,
          includeMembers: false,
        });
      }
      continue;
    }

    for (const party of input.committee.parties) {
      const jurisdictionKey =
        input.state === 'MA' ? `party:MA:muni:${pid}:${party}` : `party:CT:town:${pid}:${party}`;
      const bodyKind =
        input.state === 'CT'
          ? 'Town Committee'
          : unit.kind === 'city'
            ? 'City Committee'
            : 'Town Committee';
      const jurisdictionName = `${baseName} ${partyLabel(party)} ${bodyKind}`;
      await addLocalPartyUnit({
        jurisdictionKey,
        jurisdictionName,
        party,
        unit,
        viaKeys,
        viaRows,
        exact: exactUnit,
        verifiedSeats: null,
        includeMembers: true,
      });
    }
  }

  return { jurisdictions, districts, fallbacks, geometry, drafts };
}
