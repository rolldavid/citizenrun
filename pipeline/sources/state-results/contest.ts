// A results contest placed on an office through the state's filing contest map (the same maps
// serve PIPE-results-state) or, for a source with none, through the contest inventory's resolver
// (PIPE-contest-inventory), and its election from the state's stage outputs or, when the date has
// none, from what the source says.
import { assertNever } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { resolveOffice as resolveLa } from '../../filings/adapters/la-sos/contest-map.ts';
import { resolveLaElection } from '../../filings/adapters/la-sos/elections.ts';
import { resolveOffice as resolveNc } from '../../filings/adapters/nc-sbe/contest-map.ts';
import { resolveOffice as resolveVa } from '../../filings/adapters/va-elections/contest-map.ts';
import { resolveOffice as resolveWa } from '../../filings/adapters/wa-sos/contest-map.ts';
import { filingParty } from '../../filings/status-map.ts';
import type { ParseContext } from '../../filings/types.ts';
import { resolveInventoryContest } from '../../stages/contests/resolve.ts';
import type {
  InventoryOfficeRef,
  PlaceableGroup,
  UnitIndexEntry,
} from '../../stages/contests/resolve.ts';
import type { LocalContestRule } from '../../stages/contests/rules.ts';
import { resolveOffice as resolveAk } from './contest-maps/ak.ts';
import { resolveOffice as resolveAr } from './contest-maps/ar.ts';
import { resolveOffice as resolveCo } from './contest-maps/co.ts';
import { resolveOffice as resolveId } from './contest-maps/id.ts';
import { resolveOffice as resolveKs } from './contest-maps/ks.ts';
import { resolveOffice as resolveMd } from './contest-maps/md.ts';
import { resolveOffice as resolveNd } from './contest-maps/nd.ts';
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

const CONTEST_MAPS: Readonly<
  Partial<Record<ResultsState, (row: AllowedFilingRow, parse: ParseContext) => string | null>>
> = {
  AK: resolveAk,
  AR: resolveAr,
  CO: resolveCo,
  ID: resolveId,
  KS: resolveKs,
  LA: resolveLa,
  MD: resolveMd,
  NC: resolveNc,
  ND: resolveNd,
  VA: resolveVa,
  WA: resolveWa,
};

/** The AllowedFilingRow a state's contest map reads, built from a tally: office_text = contestName, district_text = districtText, jurisdiction_text = jurisdictionText, party = filingParty(partyText), name = the tally's first non-write-in candidate, status = 'filed' (any valid value; the maps never read it), election_date = the date, source_url = the export's URL, filed_on and name parts null. Only the office, district and jurisdiction fields are read by the maps. */
export function contestRow(
  _state: ResultsState,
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
    party: filingParty(tally.partyText),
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
  // An archive's regular election of local offices on its own date: a `Municipal Election`, Texas's
  // `Uniform Election` (its uniform election dates) and Illinois's `Consolidated Election`.
  if (/\b(?:municipal|uniform|consolidated) election\b/u.test(text)) return 'general';
  return null;
}

/**
 * The kind the source gives a contest whose date has no election in the stage outputs; null when it
 * gives none. Louisiana's workbook names no election type, so a Louisiana contest without a label
 * takes the Louisiana adapter's own date rule: the kind every election of the state on the date shares.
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
    return (
      resolveLaElection(`${month ?? ''}/${day ?? ''}/${year ?? ''}`, null, null, parse)?.kind ??
      null
    );
  }
  // Virginia and every other source name the election, or the kind is not known.
  return kindFromLabel(tally.electionLabel);
}

/** The contest a tally is to the inventory resolver: its office, district and place texts as written. */
export function inventoryGroup(source: ResultContestSource, tally: ContestTally): PlaceableGroup {
  return {
    source: source.id,
    officeText: tally.contestName,
    districtText: tally.districtText,
    jurisdictionText: tally.jurisdictionText,
    countyFips: null,
  };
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
  const resolver = source?.resolver ?? 'filing_map';
  switch (resolver) {
    case 'filing_map': {
      const map = CONTEST_MAPS[state];
      return map === undefined
        ? null
        : map(contestRow(state, tally, electionDate, sourceUrl), parse);
    }
    case 'inventory': {
      if (source === undefined || inventory === null) return null;
      const found = resolveInventoryContest(inventoryGroup(source, tally), {
        ...inventory,
        state,
      });
      if ('officeSlug' in found) return found.officeSlug;
      // A contest the inventory does not place (a statewide or legislative office) goes to the
      // state's results contest map, when the state has one. A county site's export holds only its
      // county's votes of such a contest, so a several-per-date source's is left unplaced.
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
  const officeSlug = officeOf(state, tally, electionDate, sourceUrl, parse, source, inventory);
  // A placeholder office stands for a body whose seats are not known yet: no result is placed on it.
  if (officeSlug === null || parse.offices.some((o) => o.slug === officeSlug && o.placeholder)) {
    return null;
  }
  const party = filingParty(tally.partyText);
  const elections = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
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
