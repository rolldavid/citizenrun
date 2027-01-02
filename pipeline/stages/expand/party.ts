// Party committees (PIPE-expand step 6, D-318, D-673): one party jurisdiction per county of
// stage 1's county layer and per party, whether or not the county has a government, with its
// approximate district standing in through the county and its committee offices. In a rollout state
// electing precinct seats on the primary ballot, a county whose 2020 voting districts are all actual
// gets one precinct office per voting district and party in place of the county stand-in (D-318).
import { BDistrictFallbackSchema, BDistrictSchema, BJurisdictionSchema } from '@citizenrun/shared';
import type {
  BDistrict,
  BDistrictFallback,
  BGeometry,
  BJurisdiction,
  FieldMetaRow,
} from '@citizenrun/shared';
import { cityEd, completeCityMap, NYC_ED } from '../../sources/nyc-precincts.ts';
import { manhattanQuota } from './nyc-precincts.ts';
import {
  AZ_MAP,
  completeStatePrecinctMap,
  FL_BROWARD_MAP,
  ID_MAP,
  IN_MAP,
  KS_SEDGWICK_MAP,
  MI_MAP,
  MT_MAP,
  NJ_MAP,
  OH_MAP,
  parseStatePrecinctKey,
} from '../../sources/precinct-keys.ts';
import { completeWashington, WA_MAP } from '../../sources/wa-precincts.ts';
import { texasPrecinct, TX_26P, completeTexas, texasCounties } from '../../sources/tx-precincts.ts';
import { completeOregonCounty, oregonPrecinct } from '../../sources/or-precincts.ts';
import { sussexQuota, sussexPrecincts } from './nj-sussex.ts';
import { oregonQuota } from './or-precincts.ts';
import { citedMeta } from '../../templates/output.ts';
import type { OfficeEntry, PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { GeometryInputMissing } from '../shared/geometry-rows.ts';
import { alleghenyPrecincts, alleghenyQuota } from './pa-allegheny.ts';
import { divisionQuota, philadelphiaDivisions } from './pa-divisions.ts';
import { maCtLocalPartyCommittees } from './ma-ct-party.ts';
import { stateAndDistrictPartyCommittees } from './state-party-units.ts';
import type { UnionRowFn } from './statewide.ts';
import { patternMatches } from './match.ts';
import { appliesTo, entryOffices } from './offices.ts';
import type { DraftOffice, EntryTarget, OfficeContext } from './offices.ts';
import type { ExpandUnit } from './units.ts';
import {
  PRECINCT_OFFICE_TYPE,
  countyVtds,
  precinctTargets,
  precinctTitle,
  seatsFromRule,
  vtdName20,
} from './precincts.ts';

export type FallbackRowFn = (key: string, via: readonly BGeometry[]) => Promise<BGeometry>;

const COUNTY_PREFIX = 'tiger:county:';
const STATE_PREFIX = 'tiger:state:';
const SLDU_PREFIX = 'tiger:sldu:';

function partyEntryScope(entry: OfficeEntry): 'county' | 'state' | 'sldu' {
  return entry.party_scope ?? 'county';
}

function districtPartyTitle(baseTitle: string, districtName: string): string {
  const trimmed = districtName.trim();
  if (trimmed === '' || baseTitle.endsWith(trimmed)) {
    return baseTitle;
  }
  return `${baseTitle}, ${trimmed}`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** `democratic` → `Democratic`, `working_families` → `Working Families`. */
export function partyLabel(party: string): string {
  return party
    .split('_')
    .filter((word) => word !== '')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

/**
 * A party office, marked for the bundle writer's precinct ramp when it has two forms: `precinct` for
 * an office on a voting district, `county` for the county stand-in it replaces. Unmarked otherwise.
 */
export type PartyDraft = DraftOffice & { readonly ramp?: 'precinct' | 'county' };

/** Stage 1's `tiger:vtd:` districts of the state and the counties whose voting districts are all actual. */
export type PrecinctInput = {
  readonly districts: readonly BDistrict[];
  readonly allActualCounties: ReadonlySet<string>;
};

export type PartyCommittees = {
  readonly jurisdictions: readonly BJurisdiction[];
  readonly districts: readonly BDistrict[];
  readonly fallbacks: readonly BDistrictFallback[];
  readonly geometry: readonly BGeometry[];
  readonly drafts: readonly PartyDraft[];
  /** The county stand-in offices the precinct offices of `drafts` replace, marked `county`. */
  readonly standIns: readonly PartyDraft[];
};

type PrecinctSeats = {
  readonly seats: number;
  readonly meta: FieldMetaRow;
  readonly templateSeats: number | null;
};

/**
 * The seats of a precinct office whose entry cites no count: the count the cited seats rule states,
 * else 1 at low with the rule's proof (D-318: one or more seats per precinct). Null when the entry
 * cites its own count, which entryOffices already gives.
 */
function precinctSeats(
  ctx: OfficeContext,
  committee: PartyCommittee,
  entry: OfficeEntry,
): PrecinctSeats | null {
  if (entry.seats.count !== null) {
    return null;
  }
  const meta = citedMeta(ctx.out, 'party_committee.seats_rule', committee.seats_rule);
  const stated = seatsFromRule(committee.seats_rule.value);
  if (stated === null) {
    return { seats: 1, meta: { ...meta, confidence: 'low' }, templateSeats: null };
  }
  return { seats: stated, meta, templateSeats: meta.confidence === 'medium' ? stated : null };
}

/**
 * Whether the template marks the entry as elected precinct by precinct in the party jurisdiction
 * `name` (`per_precinct`: true, or a name pattern the name matches).
 */
function electedPerPrecinct(entry: OfficeEntry, path: string, name: string): boolean {
  const flag = entry.per_precinct;
  if (flag === undefined) {
    return false;
  }
  return (
    flag === true || patternMatches(flag.name_pattern, name, `${path}.per_precinct.name_pattern`)
  );
}

/** A precinct office from the draft entryOffices made on a voting district's target. */
function precinctDraft(
  draft: DraftOffice,
  name20: string,
  seats: PrecinctSeats | null,
): PartyDraft {
  const title = precinctTitle(draft.office.title, name20);
  if (seats === null) {
    return { ...draft, office: { ...draft.office, title }, ramp: 'precinct' };
  }
  return {
    ...draft,
    office: {
      ...draft.office,
      title,
      seats: seats.seats,
      field_meta: { ...draft.office.field_meta, seats: seats.meta },
    },
    ref: { ...draft.ref, seats: seats.seats, template_seats: seats.templateSeats },
    ramp: 'precinct',
  };
}

/**
 * The party jurisdictions, districts, fallback and geometry rows and offices of the state, for each
 * `tiger:county:` district (by key) and each party of the template, in that order. None when the
 * template's selection is `none`. With `vtd` and `rollout` in a primary-ballot precinct state, each
 * `party-precinct-committee` entry marked `per_precinct` of a county whose voting districts are all
 * actual makes one office per voting district (by key) in place of its county stand-in, which goes
 * to `standIns`; every other entry and county is as without them.
 */
export async function partyCommittees(input: {
  readonly template: StateTemplate;
  readonly ctx: OfficeContext;
  readonly districts: readonly BDistrict[];
  readonly geometry: ReadonlyMap<string, BGeometry>;
  readonly countyZone?: ((countyGeoid: string) => string | null) | undefined;
  readonly fallbackRow: FallbackRowFn;
  readonly unionRow?: UnionRowFn | undefined;
  readonly stateFips?: string | undefined;
  readonly vtd?: PrecinctInput | null | undefined;
  readonly rollout?: boolean | undefined;
  readonly units?: readonly ExpandUnit[] | undefined;
  readonly stateName?: string | undefined;
}): Promise<PartyCommittees> {
  const committee = input.template.party_committee;
  const out: {
    jurisdictions: BJurisdiction[];
    districts: BDistrict[];
    fallbacks: BDistrictFallback[];
    geometry: BGeometry[];
    drafts: PartyDraft[];
    standIns: PartyDraft[];
  } = { jurisdictions: [], districts: [], fallbacks: [], geometry: [], drafts: [], standIns: [] };
  const selection = committee.selection.value;
  if (selection === 'none') {
    return out;
  }
  const selectionMeta = citedMeta(input.ctx.out, 'party_committee.selection', committee.selection);
  const state = input.ctx.state;
  const vtd = input.vtd ?? null;
  const precinctState =
    vtd !== null &&
    input.rollout === true &&
    committee.unit === 'precinct' &&
    selection === 'primary_ballot';
  if (
    state === 'TX' &&
    vtd?.districts.some((d) => d.source_key.startsWith(TX_26P.prefix)) &&
    (!precinctState ||
      !completeTexas(vtd.districts) ||
      vtd.allActualCounties.size !== texasCounties.size ||
      [...texasCounties].some((c) => !vtd.allActualCounties.has(c)))
  )
    throw Error('Unverified Texas primary precinct map');
  if (
    state === 'WA' &&
    vtd?.districts.some((d) => d.source_key.startsWith(WA_MAP.prefix)) &&
    (!precinctState ||
      !completeWashington(vtd.districts) ||
      vtd.allActualCounties.size !== WA_MAP.counties)
  )
    throw Error('Unverified Washington precinct map');
  if (
    state === 'MI' &&
    vtd?.districts.some((d) => d.source_key.startsWith(MI_MAP.prefix)) &&
    (!precinctState ||
      vtd.districts.some((d) => d.source_key.startsWith(`tiger:vtd:${MI_MAP.stateFips}`)) ||
      !completeStatePrecinctMap(
        { state: MI_MAP.state, expectedCount: MI_MAP.count, expectedCounties: MI_MAP.counties },
        vtd.districts,
      ) ||
      vtd.allActualCounties.size !== MI_MAP.counties)
  )
    throw Error('Unverified Michigan precinct map');
  if (
    state === 'IN' &&
    vtd?.districts.some((d) => d.source_key.startsWith(IN_MAP.prefix)) &&
    (!precinctState ||
      vtd.districts.some((d) => d.source_key.startsWith(`tiger:vtd:${IN_MAP.stateFips}`)) ||
      !completeStatePrecinctMap(
        { state: IN_MAP.state, expectedCount: IN_MAP.count, expectedCounties: IN_MAP.counties },
        vtd.districts,
      ) ||
      vtd.allActualCounties.size !== IN_MAP.counties)
  )
    throw Error('Unverified Indiana precinct map');
  if (
    state === 'FL' &&
    vtd?.districts.some((d) => d.source_key.startsWith(FL_BROWARD_MAP.prefix)) &&
    (!precinctState ||
      vtd.districts.some((d) => d.source_key.startsWith(`tiger:vtd:${FL_BROWARD_MAP.county}`)) ||
      !completeStatePrecinctMap(
        {
          state: FL_BROWARD_MAP.state,
          expectedCount: FL_BROWARD_MAP.count,
          expectedCounties: FL_BROWARD_MAP.counties.length,
          counties: FL_BROWARD_MAP.counties,
        },
        vtd.districts.filter((d) => d.source_key.startsWith(FL_BROWARD_MAP.prefix)),
      ) ||
      !vtd.allActualCounties.has(FL_BROWARD_MAP.county))
  )
    throw Error('Unverified Florida Broward precinct map');
  if (
    state === 'ID' &&
    vtd?.districts.some((d) => d.source_key.startsWith(ID_MAP.prefix)) &&
    (!precinctState ||
      vtd.districts.some((d) => d.source_key.startsWith(`tiger:vtd:${ID_MAP.stateFips}`)) ||
      !completeStatePrecinctMap(
        { state: ID_MAP.state, expectedCount: ID_MAP.count, expectedCounties: ID_MAP.counties },
        vtd.districts,
      ) ||
      vtd.allActualCounties.size !== ID_MAP.counties)
  )
    throw Error('Unverified Idaho precinct map');
  if (
    state === 'OH' &&
    vtd?.districts.some((d) => d.source_key.startsWith(OH_MAP.prefix)) &&
    (!precinctState ||
      vtd.districts.some((d) => d.source_key.startsWith(`tiger:vtd:${OH_MAP.stateFips}`)) ||
      !completeStatePrecinctMap(
        { state: OH_MAP.state, expectedCount: OH_MAP.count, expectedCounties: OH_MAP.counties },
        vtd.districts,
      ) ||
      vtd.allActualCounties.size !== OH_MAP.counties)
  )
    throw Error('Unverified Ohio precinct map');
  if (
    state === 'MT' &&
    vtd?.districts.some((d) => d.source_key.startsWith(MT_MAP.prefix)) &&
    (!precinctState ||
      vtd.districts.some((d) => d.source_key.startsWith(`tiger:vtd:${MT_MAP.stateFips}`)) ||
      !completeStatePrecinctMap(
        { state: MT_MAP.state, expectedCount: MT_MAP.count, expectedCounties: MT_MAP.counties },
        vtd.districts,
      ) ||
      vtd.allActualCounties.size !== MT_MAP.counties)
  )
    throw Error('Unverified Montana precinct map');
  if (
    state === 'KS' &&
    vtd?.districts.some((d) => d.source_key.startsWith(KS_SEDGWICK_MAP.prefix)) &&
    (!precinctState ||
      !completeStatePrecinctMap(
        {
          state: KS_SEDGWICK_MAP.state,
          expectedCount: KS_SEDGWICK_MAP.count,
          expectedCounties: KS_SEDGWICK_MAP.expectedCounties,
          counties: KS_SEDGWICK_MAP.counties,
        },
        vtd.districts.filter((d) => d.source_key.startsWith(KS_SEDGWICK_MAP.prefix)),
      ) ||
      KS_SEDGWICK_MAP.counties.some((c) => !vtd.allActualCounties.has(c)))
  )
    throw Error('Unverified Kansas precinct map');
  if (
    state === 'AZ' &&
    vtd?.districts.some((d) => d.source_key.startsWith(AZ_MAP.prefix)) &&
    (!precinctState ||
      vtd.districts.some((d) => d.source_key.startsWith(`tiger:vtd:${AZ_MAP.stateFips}`)) ||
      !completeStatePrecinctMap(
        { state: AZ_MAP.state, expectedCount: AZ_MAP.count, expectedCounties: AZ_MAP.counties },
        vtd.districts,
      ) ||
      vtd.allActualCounties.size !== AZ_MAP.counties)
  )
    throw Error('Unverified Arizona precinct map');
  if (
    state === 'NJ' &&
    vtd?.districts.some((d) => d.source_key.startsWith(NJ_MAP.prefix)) &&
    (!precinctState ||
      !completeStatePrecinctMap(
        {
          state: NJ_MAP.state,
          expectedCount: NJ_MAP.count,
          expectedCounties: NJ_MAP.expectedCounties,
          counties: NJ_MAP.counties,
        },
        vtd.districts.filter((d) => d.source_key.startsWith(NJ_MAP.prefix)),
      ) ||
      NJ_MAP.counties.some((c) => !vtd.allActualCounties.has(c)))
  )
    throw Error('Unverified New Jersey precinct map');
  if (vtd !== null && precinctState) {
    const currentByCounty = new Set<string>();
    const legacyByCounty = new Set<string>();
    for (const d of vtd.districts) {
      if (d.source_key.startsWith('tiger:vtd:')) {
        const county = d.source_key.slice('tiger:vtd:'.length, 'tiger:vtd:'.length + 5);
        if (/^\d{5}$/u.test(county)) legacyByCounty.add(county);
      } else {
        const parsed = parseStatePrecinctKey(d.source_key);
        if (parsed !== null && parsed.state === state) currentByCounty.add(parsed.county);
      }
    }
    for (const county of currentByCounty) {
      if (legacyByCounty.has(county)) {
        throw Error(`Mixed 2020 VTD and current precinct map in county ${county}`);
      }
    }
  }
  if (
    state === 'NY' &&
    vtd?.districts.some((d) => d.source_key.startsWith(NYC_ED.prefix)) &&
    (!precinctState ||
      !completeCityMap(vtd.districts) ||
      [...NYC_ED.counties].some((c) => !vtd.allActualCounties.has(c)))
  )
    throw Error('Unverified NYC election district map');
  const counties = input.districts
    .filter((d) => d.source_key.startsWith(COUNTY_PREFIX))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
  for (const county of counties) {
    const geoid = county.source_key.slice(COUNTY_PREFIX.length);
    const viaRow = input.geometry.get(county.source_key);
    if (viaRow === undefined) {
      throw new GeometryInputMissing(county.source_key);
    }
    const vtds =
      precinctState && vtd.allActualCounties.has(geoid)
        ? countyVtds(state, geoid, vtd.districts)
        : [];
    if (state === 'OR' && vtds.length && !completeOregonCounty(geoid, vtds))
      throw Error('Unverified Oregon precinct map');
    const sussex =
      state === 'NJ' && geoid === '34037'
        ? sussexPrecincts(vtds, input.ctx.today, input.ctx.now)
        : null;
    const allegheny =
      state === 'PA' && geoid === '42003'
        ? alleghenyPrecincts(vtds, input.ctx.today, input.ctx.now)
        : null;
    const divisions =
      state === 'PA' && geoid === '42101'
        ? philadelphiaDivisions(vtds, input.ctx.today, input.ctx.now)
        : null;
    const vtdNames = new Map(vtds.map((d) => [d.source_key, d.name]));
    for (const party of committee.parties) {
      const jurisdictionKey = `party:${state}:${geoid}:${party}`;
      const districtKey = `county_approx:${jurisdictionKey}`;
      const name = `${county.name} ${partyLabel(party)} Party`;
      out.jurisdictions.push(
        BJurisdictionSchema.parse({
          source_key: jurisdictionKey,
          kind: 'party',
          name,
          state,
          census_id: null,
          parent_key: null,
          population: null,
          website: null,
          timezone: input.countyZone?.(geoid) ?? null,
          budget_cents: null,
          budget_year: null,
          census_active: null,
          label_lng: null,
          label_lat: null,
          field_meta: {},
        }),
      );
      const geometry = await input.fallbackRow(districtKey, [viaRow]);
      out.geometry.push(geometry);
      out.districts.push(
        BDistrictSchema.parse({
          source_key: districtKey,
          jurisdiction_key: jurisdictionKey,
          name,
          level: 'special',
          geometry_quality: 'county_approx',
          geom_hash: geometry.geom_hash,
          population: null,
          population_18: null,
          lean: null,
          lean_basis: null,
          field_meta: {},
        }),
      );
      out.fallbacks.push(
        BDistrictFallbackSchema.parse({
          source_key: `${districtKey}|${county.source_key}`,
          district_key: districtKey,
          via_district_key: county.source_key,
        }),
      );
      const target: EntryTarget = {
        jurisdictionKey,
        jurisdictionName: name,
        jurisdictionKind: 'party',
        ownDistrictKey: districtKey,
        exactViaKeys: [county.source_key],
        placeGeoid: null,
        countyGeoid: geoid,
        population: null,
        party: { key: party, selection, meta: selectionMeta },
        statewide: false,
      };
      committee.offices.forEach((entry, j) => {
        if (partyEntryScope(entry) !== 'county') {
          return;
        }
        const path = `party_committee.offices.${String(j)}`;
        if (!appliesTo(entry, path, name, null)) {
          return;
        }
        const made = entryOffices(input.template, entry, path, target, input.ctx, {
          atLargeOnly: true,
          // A precinct-committee entry kept as one office for the whole county stands for all
          // precincts in that county rather than one single seat; per-precinct offices keep 1.
          ...(entry.office_type === PRECINCT_OFFICE_TYPE ? { seatCountUnknown: true } : {}),
        });
        // Only an entry the template marks as elected precinct by precinct: a convention delegate
        // or a committee member elected by ward or township keeps its one office per county.
        if (
          vtds.length === 0 ||
          entry.office_type !== PRECINCT_OFFICE_TYPE ||
          !electedPerPrecinct(entry, path, name)
        ) {
          out.drafts.push(...made.drafts);
          return;
        }
        out.standIns.push(...made.drafts.map((d): PartyDraft => ({ ...d, ramp: 'county' })));
        const seats = precinctSeats(input.ctx, committee, entry);
        const targets = precinctTargets({
          state,
          county: geoid,
          party,
          vtdDistricts: vtds,
          jurisdictionKey,
          jurisdictionName: name,
          selection,
          meta: selectionMeta,
        });
        for (const precinct of targets) {
          const texasCode = texasPrecinct(precinct.ownDistrictKey)?.code;
          const localCode = oregonPrecinct(precinct.ownDistrictKey)?.code;
          const name20 =
            texasCode ?? localCode ?? vtdName20(vtdNames.get(precinct.ownDistrictKey) ?? '');
          const quota = cityEd(precinct.ownDistrictKey)
            ? manhattanQuota(entry, precinct, input.ctx.today)
            : localCode
              ? oregonQuota(entry, precinct)
              : divisions
                ? divisionQuota(entry, precinct, divisions)
                : allegheny
                  ? alleghenyQuota(entry, precinct, allegheny)
                  : sussex
                    ? sussexQuota(entry, precinct, sussex)
                    : null;
          const one = entryOffices(
            input.template,
            quota?.entry ?? entry,
            path,
            precinct,
            input.ctx,
            {
              atLargeOnly: true,
            },
          );
          out.drafts.push(
            ...one.drafts.map((d) => precinctDraft(d, name20, quota?.seats ?? seats)),
          );
        }
      });
    }
  }
  const stateEntries = committee.offices
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => partyEntryScope(entry) === 'state');
  const slduEntries = committee.offices
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => partyEntryScope(entry) === 'sldu');
  if (stateEntries.length > 0 || slduEntries.length > 0) {
    const stateDistrict =
      input.districts.find((d) => d.source_key.startsWith(STATE_PREFIX)) ?? null;
    const slduDistricts = input.districts
      .filter((d) => d.source_key.startsWith(SLDU_PREFIX))
      .sort((a, b) => byteOrder(a.source_key, b.source_key));
    const stateBaseName = stateDistrict?.name ?? input.template.name;
    for (const party of committee.parties) {
      const jurisdictionKey = `party:${state}:state:${party}`;
      const name = `${stateBaseName} ${partyLabel(party)} Party`;
      const partyDrafts: PartyDraft[] = [];

      if (stateDistrict !== null) {
        for (const { entry, index } of stateEntries) {
          const path = `party_committee.offices.${String(index)}`;
          if (!appliesTo(entry, path, name, stateDistrict.population)) {
            continue;
          }
          const target: EntryTarget = {
            jurisdictionKey,
            jurisdictionName: name,
            jurisdictionKind: 'party',
            ownDistrictKey: stateDistrict.source_key,
            exactViaKeys: [stateDistrict.source_key],
            placeGeoid: null,
            countyGeoid: null,
            population: stateDistrict.population,
            party: { key: party, selection, meta: selectionMeta },
            statewide: false,
          };
          const made = entryOffices(input.template, entry, path, target, input.ctx, {
            atLargeOnly: true,
          });
          partyDrafts.push(...made.drafts);
        }
      }

      if (slduDistricts.length > 0) {
        for (const { entry, index } of slduEntries) {
          const path = `party_committee.offices.${String(index)}`;
          if (!appliesTo(entry, path, name, null)) {
            continue;
          }
          for (const sldu of slduDistricts) {
            const target: EntryTarget = {
              jurisdictionKey,
              jurisdictionName: name,
              jurisdictionKind: 'party',
              ownDistrictKey: sldu.source_key,
              exactViaKeys: [sldu.source_key],
              placeGeoid: null,
              countyGeoid: null,
              population: sldu.population,
              party: { key: party, selection, meta: selectionMeta },
              statewide: false,
            };
            const made = entryOffices(input.template, entry, path, target, input.ctx, {
              atLargeOnly: true,
            });
            partyDrafts.push(
              ...made.drafts.map((draft): PartyDraft => ({
                ...draft,
                office: {
                  ...draft.office,
                  title: districtPartyTitle(draft.office.title, sldu.name),
                },
              })),
            );
          }
        }
      }

      if (partyDrafts.length > 0) {
        out.jurisdictions.push(
          BJurisdictionSchema.parse({
            source_key: jurisdictionKey,
            kind: 'party',
            name,
            state,
            census_id: null,
            parent_key: null,
            population: null,
            website: null,
            timezone: null,
            budget_cents: null,
            budget_year: null,
            census_active: null,
            label_lng: null,
            label_lat: null,
            field_meta: {},
          }),
        );
        out.drafts.push(...partyDrafts);
      }
    }
  }
  if ((state === 'MA' || state === 'CT') && input.units !== undefined && input.units.length > 0) {
    const localCommittee: PartyCommittee = {
      ...committee,
      offices: committee.offices.filter((entry) => partyEntryScope(entry) === 'county'),
    };
    const local = await maCtLocalPartyCommittees({
      state,
      stateFips: input.stateFips,
      template: input.template,
      committee: localCommittee,
      selection,
      selectionMeta,
      ctx: input.ctx,
      units: input.units,
      geometry: input.geometry,
      countyZone: input.countyZone,
      fallbackRow: input.fallbackRow,
      unionRow: input.unionRow,
    });
    out.jurisdictions.push(...local.jurisdictions);
    out.districts.push(...local.districts);
    out.fallbacks.push(...local.fallbacks);
    out.geometry.push(...local.geometry);
    out.drafts.push(...local.drafts);
  }
  const extra = await stateAndDistrictPartyCommittees({
    state,
    stateFips: input.stateFips,
    stateName: input.stateName,
    template: input.template,
    committee,
    ctx: input.ctx,
    districts: input.districts,
    geometry: input.geometry,
    countyZone: input.countyZone,
    fallbackRow: input.fallbackRow,
    unionRow: input.unionRow,
    units: input.units,
  });
  out.jurisdictions.push(...extra.jurisdictions);
  out.districts.push(...extra.districts);
  out.fallbacks.push(...extra.fallbacks);
  out.geometry.push(...extra.geometry);
  out.drafts.push(...extra.drafts);
  return out;
}
