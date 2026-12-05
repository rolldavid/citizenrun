// A results contest placed on an office through the state's filing contest map (the same maps
// serve PIPE-results-state), and its election from the state's stage outputs or, when the date has
// none, from what the source says.
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { resolveOffice as resolveLa } from '../../filings/adapters/la-sos/contest-map.ts';
import { resolveLaElection } from '../../filings/adapters/la-sos/elections.ts';
import { resolveOffice as resolveNc } from '../../filings/adapters/nc-sbe/contest-map.ts';
import { resolveOffice as resolveVa } from '../../filings/adapters/va-elections/contest-map.ts';
import { resolveOffice as resolveWa } from '../../filings/adapters/wa-sos/contest-map.ts';
import { filingParty } from '../../filings/status-map.ts';
import type { ParseContext } from '../../filings/types.ts';
import type { ContestTally, ResultsState } from './types.ts';

export type ResolvedResultContest = {
  readonly officeSlug: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly electionKey: string | null;
};

const CONTEST_MAPS: Readonly<
  Record<ResultsState, (row: AllowedFilingRow, parse: ParseContext) => string | null>
> = {
  NC: resolveNc,
  WA: resolveWa,
  LA: resolveLa,
  VA: resolveVa,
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
  switch (state) {
    case 'NC':
      if (NC_RUNOFF.test(tally.contestName)) return 'primary_runoff';
      return tally.partyText === null ? 'general' : 'primary';
    case 'WA': {
      const month = electionDate.slice(5, 7);
      if (month === '08') return 'primary';
      if (month === '11') return 'general';
      return 'special';
    }
    case 'LA': {
      const labelled = kindFromLabel(tally.electionLabel);
      if (labelled !== null || tally.electionLabel !== null) return labelled;
      const [year, month, day] = electionDate.split('-');
      return (
        resolveLaElection(`${month ?? ''}/${day ?? ''}/${year ?? ''}`, null, null, parse)?.kind ??
        null
      );
    }
    case 'VA':
      return kindFromLabel(tally.electionLabel);
  }
}

/** The office, kind, party and election key of a tally; null when the contest map places it on no office or on a placeholder. */
export function resolveResultContest(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  if (!tally.candidates.some((candidate) => !candidate.writeIn)) {
    return null;
  }
  const officeSlug = CONTEST_MAPS[state](contestRow(state, tally, electionDate, sourceUrl), parse);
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
