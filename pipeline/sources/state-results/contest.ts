// A results contest placed on an office through the state's filing contest map (the same maps
// serve PIPE-results-state) or, for a source with none, through the contest inventory's resolver
// (PIPE-contest-inventory), and its election from the state's stage outputs or, when the date has
// none, from what the source says.
import { novemberElectionDay } from '@citizenrun/rules';
import { assertNever } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { resolveOffice as resolveNc } from '../../filings/adapters/nc-sbe/contest-map.ts';
import { resolveLaElection } from '../../filings/adapters/la-sos/elections.ts';
import { resolveOffice as resolveVa } from '../../filings/adapters/va-elections/contest-map.ts';
import { resolveOffice as resolveWa } from '../../filings/adapters/wa-sos/contest-map.ts';
import { filingParty } from '../../filings/status-map.ts';
import type { ParseContext } from '../../filings/types.ts';
import {
  foldUnitName,
  parseInventoryKey,
  resolveInventoryContest,
} from '../../stages/contests/resolve.ts';
import type {
  InventoryOfficeRef,
  PlaceableGroup,
  UnitIndexEntry,
} from '../../stages/contests/resolve.ts';
import type { LocalContestRule } from '../../stages/contests/rules.ts';
import { resolveOffice as resolveAk } from './contest-maps/ak.ts';
import { resolveOffice as resolveAl } from './contest-maps/al.ts';
import { resolveOffice as resolveAr } from './contest-maps/ar.ts';
import { resolveOffice as resolveAz } from './contest-maps/az.ts';
import { resolveOffice as resolveCa } from './contest-maps/ca.ts';
import { resolveOffice as resolveCo } from './contest-maps/co.ts';
import { resolveOffice as resolveCt } from './contest-maps/ct.ts';
import { resolveOffice as resolveDc } from './contest-maps/dc.ts';
import { resolveOffice as resolveDe } from './contest-maps/de.ts';
import { resolveOffice as resolveFl } from './contest-maps/fl.ts';
import { resolveOffice as resolveGa } from './contest-maps/ga.ts';
import { resolveOffice as resolveHi } from './contest-maps/hi.ts';
import { resolveOffice as resolveIa } from './contest-maps/ia.ts';
import { resolveOffice as resolveId } from './contest-maps/id.ts';
import { resolveOffice as resolveIl } from './contest-maps/il.ts';
import { resolveOffice as resolveIn } from './contest-maps/in.ts';
import { resolveOffice as resolveKs } from './contest-maps/ks.ts';
import { resolveOffice as resolveKy } from './contest-maps/ky.ts';
import { resolveOffice as resolveLa } from './contest-maps/la.ts';
import { resolveOffice as resolveMa } from './contest-maps/ma.ts';
import { resolveOffice as resolveMd } from './contest-maps/md.ts';
import { resolveOffice as resolveMe } from './contest-maps/me.ts';
import { resolveOffice as resolveMi } from './contest-maps/mi.ts';
import { resolveOffice as resolveMn } from './contest-maps/mn.ts';
import { resolveOffice as resolveMo } from './contest-maps/mo.ts';
import { resolveOffice as resolveMs } from './contest-maps/ms.ts';
import { resolveOffice as resolveMt } from './contest-maps/mt.ts';
import { resolveNcBoardPrimary } from './contest-maps/nc.ts';
import { resolveOffice as resolveNd } from './contest-maps/nd.ts';
import { resolveOffice as resolveNe } from './contest-maps/ne.ts';
import { resolveOffice as resolveNh } from './contest-maps/nh.ts';
import { resolveOffice as resolveNj } from './contest-maps/nj.ts';
import { resolveOffice as resolveNm } from './contest-maps/nm.ts';
import { resolveOffice as resolveNv } from './contest-maps/nv.ts';
import { resolveOffice as resolveNy } from './contest-maps/ny.ts';
import { resolveOffice as resolveOh } from './contest-maps/oh.ts';
import { resolveOffice as resolveOk } from './contest-maps/ok.ts';
import { resolveOffice as resolveOr } from './contest-maps/or.ts';
import { resolveOffice as resolvePa } from './contest-maps/pa.ts';
import { resolveOffice as resolveSc } from './contest-maps/sc.ts';
import { resolveOffice as resolveSd } from './contest-maps/sd.ts';
import { resolveOffice as resolveTn } from './contest-maps/tn.ts';
import { resolveOffice as resolveTx } from './contest-maps/tx.ts';
import { resolveOffice as resolveUt } from './contest-maps/ut.ts';
import { resolveOffice as resolveVt } from './contest-maps/vt.ts';
import { resolveOffice as resolveWi } from './contest-maps/wi.ts';
import { resolveOffice as resolveWv } from './contest-maps/wv.ts';
import { resolveOffice as resolveWy } from './contest-maps/wy.ts';
import { resolveCaCounty } from './ca-county.ts';
import { resolveEnhancedCounty } from './enhanced-county.ts';
import { resolveNycRecap } from './nyc.ts';
import { resolvePaTownship } from './pa-township.ts';
import { resolveSouthernContest } from './southern-contest.ts';
import { districtPrimary } from './district-primary.ts';
import { resolveVaGeneral } from './contest-maps/va.ts';
import { resolveNdMayor } from './whole-place.ts';
import { resolveCtGeneral } from './ct-map.ts';
import { resolveOffice as resolveRi, resolveRiGeneral } from './contest-maps/ri.ts';
import { hiElectionOf } from './hi.ts';
import { resolveLegislativeContest } from './legislative-contest.ts';
import type { ContestTally, ResultsState, StateResultsSource } from './types.ts';

export type ResolvedResultContest = {
  readonly officeSlug: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly electionKey: string | null;
};

/** What the inventory resolver reads: the state's placing rules, units and offices (stage 2 and stage 4 refs). */
export type InventoryResolveContext = {
  readonly rules: readonly LocalContestRule[];
  readonly units: readonly UnitIndexEntry[];
  readonly offices: readonly InventoryOfficeRef[];
};

/** The source fields the dispatch reads; a source without `resolver` uses its state's filing map. */
export type ResultContestSource = Pick<StateResultsSource, 'id' | 'resolver' | 'severalPerDate'>;

const MARYLAND_BALLOTS = new Map<
  StateResultsSource['id'],
  { kind: ElectionKind; party: string | null }
>([
  ['md-sbe-results', { kind: 'general', party: null }],
  ['md-sbe-results-dem', { kind: 'primary', party: 'democratic' }],
  ['md-sbe-results-rep', { kind: 'primary', party: 'republican' }],
  ['md-sbe-results-np', { kind: 'primary', party: null }],
]);

export const CONTEST_MAPS: Readonly<
  Partial<Record<ResultsState, (row: AllowedFilingRow, parse: ParseContext) => string | null>>
> = {
  AK: resolveAk,
  AL: resolveAl,
  AR: resolveAr,
  AZ: resolveAz,
  CA: resolveCa,
  CO: resolveCo,
  CT: resolveCt,
  DC: resolveDc,
  DE: resolveDe,
  FL: resolveFl,
  GA: resolveGa,
  HI: resolveHi,
  IA: resolveIa,
  ID: resolveId,
  IL: resolveIl,
  IN: resolveIn,
  KS: resolveKs,
  KY: resolveKy,
  LA: resolveLa,
  MA: resolveMa,
  MD: resolveMd,
  ME: resolveMe,
  MI: resolveMi,
  MN: resolveMn,
  MO: resolveMo,
  MS: resolveMs,
  MT: resolveMt,
  NC: resolveNc,
  ND: resolveNd,
  NE: resolveNe,
  NH: resolveNh,
  NJ: resolveNj,
  NM: resolveNm,
  NV: resolveNv,
  NY: resolveNy,
  OH: resolveOh,
  OK: resolveOk,
  OR: resolveOr,
  PA: resolvePa,
  RI: resolveRi,
  SC: resolveSc,
  SD: resolveSd,
  TN: resolveTn,
  TX: resolveTx,
  UT: resolveUt,
  VA: resolveVa,
  VT: resolveVt,
  WA: resolveWa,
  WI: resolveWi,
  WV: resolveWv,
  WY: resolveWy,
};

const HI_PARTY_CODES: Readonly<Record<string, string | null>> = {
  D: 'democratic',
  R: 'republican',
  L: 'libertarian',
  G: 'green',
  N: null,
};

function contestPartyOf(state: ResultsState, partyText: string | null): string | null {
  if (state === 'HI' && partyText !== null) {
    const code = partyText.trim().toUpperCase();
    if (code in HI_PARTY_CODES) return HI_PARTY_CODES[code] ?? null;
  }
  return filingParty(partyText);
}

/** The AllowedFilingRow a state's contest map reads, built from a tally: office_text = contestName, district_text = districtText, jurisdiction_text = jurisdictionText, party = filingParty(partyText), name = the tally's first non-write-in candidate, status = 'filed' (any valid value; the maps never read it), election_date = the date, source_url = the export's URL, filed_on and name parts null. Only the office, district and jurisdiction fields are read by the maps. */
export function contestRow(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
): AllowedFilingRow {
  const first = tally.candidates.find((candidate) => !candidate.writeIn);
  return {
    name: first?.name ?? '',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: tally.contestName,
    district_text: tally.districtText,
    jurisdiction_text: tally.jurisdictionText,
    party: contestPartyOf(state, tally.partyText),
    filed_on: null,
    status: 'filed',
    election_date: electionDate,
    source_url: sourceUrl,
  };
}

/** A North Carolina contest of a runoff: `... RUNOFF` or `SECOND PRIMARY`. */
const NC_RUNOFF = /\b(?:runoff|second primary)\b/iu;

/** The kind of an election the source names (`Primary Election`, `General`, `Special Election`, `Runoff`); null for none. */
export function kindFromLabel(label: string | null): ElectionKind | null {
  if (label === null) {
    return null;
  }
  const text = label.toLowerCase();
  if (text.includes('runoff')) {
    return text.includes('primary') ? 'primary_runoff' : 'general_runoff';
  }
  if (text.includes('special')) return 'special';
  if (text.includes('primary')) return 'primary';
  // Virginia's database names its May town and city elections `Local Election`: generals of those offices.
  if (text.includes('general') || text.includes('local election')) return 'general';
  // An archive's regular election of local offices on its own date: a `Municipal` or `Municipal
  // Election`, `Town Meeting`, `School Election`, `Annual Election`, `Regular Election`,
  // `City/Town/Borough/Village/District Election`, Texas's `Uniform Election`, and Illinois's
  // `Consolidated Election` (`2023 Consolidated`).
  if (
    /\b(?:municipal|uniform election|consolidated|town meeting|(?:school(?: board| district)?|annual|regular|district|city|town|borough|village) election)\b/u.test(
      text,
    )
  ) {
    return 'general';
  }
  return null;
}

/**
 * Statutory fallback for Louisiana workbook dates whose elections sit outside the current expand
 * window or mix party-primary and open-primary offices on the same date (`La. R.S. 18:402`;
 * `Acts 2026, No. 7`). Only consulted when `parse.elections` yields no unique office election and
 * `resolveLaElection` finds no single shared kind on the date.
 */
function laStatutoryKind(electionDate: string, hasParty: boolean): ElectionKind | null {
  const year = Number(electionDate.slice(0, 4));
  const month = electionDate.slice(5, 7);
  if (!Number.isInteger(year)) return null;
  if (year < 2026) {
    if (year % 2 === 0 && electionDate === novemberElectionDay(year)) return 'primary';
    if (year % 2 === 1 && month === '10') return 'primary';
    if (
      (year % 2 === 1 && (month === '11' || month === '12')) ||
      (year % 2 === 0 && month === '12')
    ) {
      return 'general';
    }
    if (month === '03' || month === '04') return 'primary';
    if (month === '05' || month === '06') return 'general';
    return null;
  }
  if (electionDate === '2026-05-16') return 'primary';
  if (electionDate === '2026-06-27') return hasParty ? 'primary_runoff' : 'general';
  if (year % 2 === 0 && electionDate === novemberElectionDay(year)) return 'primary';
  if (year % 2 === 0 && month === '12') return 'general';
  if (year % 2 === 1 && month === '10') return 'primary';
  if (year % 2 === 1 && (month === '11' || month === '12')) return 'general';
  if (month === '03' || month === '04') return 'primary';
  if (month === '05' || month === '06') return 'general';
  return null;
}

/**
 * The kind the source gives a contest whose date has no election in the stage outputs; null when it
 * gives none. Louisiana's workbook names no election type, so a Louisiana contest without a label
 * takes the Louisiana adapter's own date rule first, then Louisiana's statutory calendar.
 */
export function kindFromSource(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ElectionKind | null {
  if (state === 'NC') {
    if (NC_RUNOFF.test(tally.contestName)) return 'primary_runoff';
    return tally.partyText === null ? 'general' : 'primary';
  }
  // Washington's and Alaska's exports name no election: the August date is the state's top-two or
  // top-four primary, the November date its general, and any other date a special election.
  if (state === 'WA' || state === 'AK') {
    const month = electionDate.slice(5, 7);
    if (month === '08') return 'primary';
    if (month === '11') return 'general';
    return 'special';
  }
  if (state === 'LA') {
    const labelled = kindFromLabel(tally.electionLabel);
    if (labelled !== null || tally.electionLabel !== null) return labelled;
    const [year, month, day] = electionDate.split('-');
    const resolved = resolveLaElection(
      `${month ?? ''}/${day ?? ''}/${year ?? ''}`,
      null,
      null,
      parse,
    );
    return resolved?.kind ?? laStatutoryKind(electionDate, tally.partyText !== null);
  }
  if (state === 'HI') {
    const labelled = kindFromLabel(tally.electionLabel);
    if (labelled !== null || tally.electionLabel !== null) return labelled;
    return hiElectionOf(electionDate);
  }
  // Virginia and every other source name the election, or the kind is not known.
  return kindFromLabel(tally.electionLabel);
}

/**
 * The contest a tally is to the inventory resolver: its office, district and place texts as
 * written, and its county's code when known (`countyFips`, a county site's own county), which
 * tells apart units of one name in several counties.
 */
export function inventoryGroup(
  source: ResultContestSource,
  tally: ContestTally,
  countyFips: string | null = null,
): PlaceableGroup {
  return {
    source: source.id,
    officeText: tally.contestName,
    districtText: tally.districtText,
    jurisdictionText: tally.jurisdictionText,
    countyFips,
  };
}

/** Per unit list: each county unit's folded name to its county codes. */
const countiesByName = new WeakMap<
  InventoryResolveContext['units'],
  Map<string, readonly string[]>
>();

const COUNTY_STRIP_WORDS = ['county of', 'parish of', 'borough of', 'county', 'parish', 'borough'];

/**
 * The county code of a county site's export: the one county unit its place text names (`Oakland`,
 * `Volusia County`, `Orleans Parish`), when that unit has one county code; null otherwise.
 */
export function siteCountyFips(
  jurisdictionText: string | null,
  units: InventoryResolveContext['units'],
): string | null {
  if (jurisdictionText === null) return null;
  const folded = foldUnitName(jurisdictionText, COUNTY_STRIP_WORDS);
  if (folded === '') return null;
  let byName = countiesByName.get(units);
  if (byName === undefined) {
    byName = new Map();
    for (const unit of units) {
      if (!unit.active || unit.kind !== 'county' || unit.countyGeoids.length !== 1) continue;
      const name = foldUnitName(unit.name, COUNTY_STRIP_WORDS);
      byName.set(name, [...(byName.get(name) ?? []), unit.countyGeoids[0] ?? '']);
    }
    countiesByName.set(units, byName);
  }
  const found = byName.get(folded) ?? [];
  const [only] = found;
  return found.length === 1 && only !== undefined && only !== '' ? only : null;
}

/** Per unit list: each unit by its key. */
const unitsByKey = new WeakMap<
  InventoryResolveContext['units'],
  Map<string, InventoryResolveContext['units'][number]>
>();

/** False when the inventory key's unit is listed in counties other than `county`; true otherwise. */
function inCounty(key: string, county: string, units: InventoryResolveContext['units']): boolean {
  let byKey = unitsByKey.get(units);
  if (byKey === undefined) {
    byKey = new Map(units.map((unit) => [unit.key, unit]));
    unitsByKey.set(units, byKey);
  }
  const unitKey = parseInventoryKey(key)?.unitKey;
  const unit = unitKey === undefined ? undefined : byKey.get(unitKey);
  return unit === undefined || unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county);
}

/** The office slug of a tally through the source's resolver; null when it places none. */
function officeOf(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource | undefined,
  inventory: InventoryResolveContext | null,
): string | null {
  // A sole reporting county is not the jurisdiction of a legislative district.
  // These two state files have their own district and seat grammar.
  if (source?.id === 'mi-sos-results' || source?.id === 'ok-sos-results') {
    if (source.severalPerDate === true || parse.state !== state) return null;
    const row = contestRow(state, tally, electionDate, sourceUrl);
    if (state === 'MI' && source.id === 'mi-sos-results') return resolveMi(row, parse);
    if (state === 'OK' && source.id === 'ok-sos-results') return resolveOk(row, parse);
    return null;
  }
  const resolver = source?.resolver ?? 'filing_map';
  switch (resolver) {
    case 'filing_map': {
      const map = CONTEST_MAPS[state];
      return map === undefined
        ? null
        : map(contestRow(state, tally, electionDate, sourceUrl), parse);
    }
    case 'inventory': {
      if (source === undefined) return null;
      if (inventory !== null) {
        const county =
          source.severalPerDate === true
            ? siteCountyFips(tally.jurisdictionText, inventory.units)
            : null;
        const found = resolveInventoryContest(inventoryGroup(source, tally, county), {
          ...inventory,
          state,
        });
        if ('officeSlug' in found) {
          // A county site holds only its county's votes: a unit the Census lists in another county
          // (a city or school district reaching over the county line) gets no partial result.
          return county === null || inCounty(found.key, county, inventory.units)
            ? found.officeSlug
            : null;
        }
      } else if (state !== 'NC' && state !== 'WA' && state !== 'LA' && state !== 'VA') {
        return null;
      }
      // A contest the inventory does not place (or when no inventory context is passed for a
      // statewide source) goes to the state's results contest map, when the state has one. A county
      // site's export holds only its county's votes of such a contest, so a several-per-date
      // source's is left unplaced.
      const map = source.severalPerDate === true ? undefined : CONTEST_MAPS[state];
      return map === undefined
        ? null
        : map(contestRow(state, tally, electionDate, sourceUrl), parse);
    }
    default:
      return assertNever(resolver);
  }
}

/**
 * The office, kind, party and election key of a tally; null when the source's resolver places it
 * on no office or on a placeholder. `source` picks the resolver (absent: the state's filing contest
 * map); an `inventory` source needs `inventory`, and places nothing without it.
 */
export function resolveResultContest(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source?: ResultContestSource,
  inventory: InventoryResolveContext | null = null,
): ResolvedResultContest | null {
  if (!tally.candidates.some((candidate) => !candidate.writeIn)) {
    return null;
  }
  if (source && (state === 'CO' || state === 'CT' || state === 'RI')) {
    const primary = districtPrimary(state, tally, electionDate, sourceUrl, parse, source);
    if (primary !== undefined) return primary;
  }
  if (source?.id === 'va-results' && state === 'VA') {
    const result = resolveVaGeneral(tally, electionDate, parse, source);
    if (result !== undefined) return result;
  }
  if (
    (source?.id === 'nd-results' || source?.id === 'nd-enr-results') &&
    tally.contestName === 'Mayor'
  ) {
    return state === 'ND' &&
      source.severalPerDate !== true &&
      (source.resolver ?? 'filing_map') === 'filing_map'
      ? resolveNdMayor(tally, electionDate, parse, source.id)
      : null;
  }
  if (source?.id === 'ny-nyc-boe-results') {
    return state === 'NY' && source.severalPerDate === true && source.resolver === 'inventory'
      ? resolveNycRecap(tally, electionDate, sourceUrl, parse)
      : null;
  }
  const county = resolveEnhancedCounty(
    state,
    tally,
    electionDate,
    sourceUrl,
    parse,
    source,
    inventory,
  );
  if (county !== undefined) return county;
  const southern = resolveSouthernContest(state, tally, electionDate, parse, source, inventory);
  if (southern !== undefined) return southern;
  const legislative = resolveLegislativeContest(state, tally, electionDate, parse, source);
  if (legislative !== undefined) return legislative;
  if (source?.id === 'ct-sots-results' || source?.id === 'ri-boe-results') {
    const expected = source.id === 'ct-sots-results' ? 'CT' : 'RI';
    if (state !== expected || parse.state !== state || source.severalPerDate === true) return null;
    const resolved =
      expected === 'CT'
        ? resolveCtGeneral(tally, electionDate, parse)
        : resolveRiGeneral(tally, electionDate, parse);
    if (resolved) return resolved;
  }
  const officeSlug = officeOf(state, tally, electionDate, sourceUrl, parse, source, inventory);
  if (
    officeSlug === null &&
    state === 'NC' &&
    source?.id === 'nc-enrs' &&
    source.severalPerDate !== true
  ) {
    return resolveNcBoardPrimary(tally, contestRow(state, tally, electionDate, sourceUrl), parse);
  }
  if (
    officeSlug === null &&
    state === 'PA' &&
    source?.id === 'clarity-enr' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolvePaTownship(tally, electionDate, sourceUrl, parse, inventory);
  if (
    officeSlug === null &&
    state === 'CA' &&
    (source?.id === 'ca-county-results' || source?.id === 'enhanced-voting') &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveCaCounty(tally, electionDate, parse, source, inventory);
  // A placeholder office stands for a body whose seats are not known yet: no result is placed on it.
  if (officeSlug === null || parse.offices.some((o) => o.slug === officeSlug && o.placeholder)) {
    return null;
  }
  const party = contestPartyOf(state, tally.partyText);
  const elections = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
  if (source?.id === 'mi-sos-results' || source?.id === 'ok-sos-results') {
    const year = Number(electionDate.slice(0, 4));
    if (
      party !== null ||
      !/^20\d{2}-11-\d{2}$/u.test(electionDate) ||
      year % 2 !== 0 ||
      electionDate !== novemberElectionDay(year)
    )
      return null;
    // An unexpired seat on the same ballot needs independent special-election evidence.
    const partial = /\b(?:unexpired|partial) term\b/iu.test(tally.contestName);
    const kind = partial ? 'special' : 'general';
    const compatible = elections.filter((e) => e.kind === kind && e.party === null);
    if ((partial || elections.length > 0) && compatible.length !== 1) return null;
    return { officeSlug, kind, party: null, electionKey: compatible[0]?.key ?? null };
  }
  // Maryland publishes the general election and each primary ballot as separate
  // exports. Older returns predate the calendar window. The ballot still identifies
  // the contest kind, but must never inherit a different party's election key.
  if (state === 'MD' && source !== undefined) {
    const ballot = MARYLAND_BALLOTS.get(source.id);
    if (ballot !== undefined) {
      if (party !== ballot.party) return null;
      const compatible = elections.filter(
        (e) => e.kind === ballot.kind && e.party === ballot.party,
      );
      if (elections.length > 0 && compatible.length !== 1) return null;
      return { officeSlug, ...ballot, electionKey: compatible[0]?.key ?? null };
    }
  }
  const [only] = elections;
  const chosen =
    elections.length === 1 ? only : elections.find((election) => election.party === party);
  if (chosen !== undefined) {
    return { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key };
  }
  // A date outside the expand window, or a special election: the source says what it was.
  const kind = kindFromSource(state, tally, electionDate, parse);
  if (kind === null) {
    return null;
  }
  const partyKind = kind === 'primary' || kind === 'primary_runoff';
  return {
    officeSlug,
    kind,
    party: partyKind && state !== 'WA' ? party : null,
    electionKey: null,
  };
}
