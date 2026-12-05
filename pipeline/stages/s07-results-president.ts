// Stage 7, presidential electors by state (PIPE-results-money step 8, D-943): each State's popular
// vote for President from the MEDSL precinct rows of `dataverse = PRESIDENT`, summed under the marker
// rules of step 5, joined with the electoral votes the National Archives records for President and
// for Vice President. The electoral college is the contest, so no national popular row is ever made
// (D-943); the Vice President's contests carry electoral votes only.
import { novemberElectionDay } from '@citizenrun/rules';
import { BElectorContestSchema, electionKey, nameKey, parseName } from '@citizenrun/shared';
import type { BElectorContest, FieldMetaMap } from '@citizenrun/shared';
import type { ConflictRow } from '../lib/conflicts.ts';
import { resolve } from '../lib/confidence.ts';
import type { Evidence } from '../lib/confidence.ts';
import type { ElectoralVotesFile, PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { archivesElectoralUrl } from '../sources/archives-electoral.ts';
import type {
  ElectoralResults,
  ElectoralStateResult,
  ElectoralVote,
} from '../sources/archives-electoral.ts';
import type { MedslRow } from '../sources/medsl.ts';
import { DISTRICT_ALLOCATION } from './presidency.ts';
import { ContestTally, buildResult } from './s07-results-aggregate.ts';

/** The two offices' slugs (PIPE-known-bodies step 4b). */
export const PRESIDENT_SLUG = 'president-of-the-united-states';
export const VICE_PRESIDENT_SLUG = 'vice-president-of-the-united-states';

/** The MEDSL dataverse of the presidential rows. */
export const PRESIDENT_DATAVERSE = 'PRESIDENT';

/** The file of stage 7's `US` run, keyed by elector contest source key (B-elector_contests). */
export const ELECTOR_RESULTS_FILE = 'elector_results';

/** The electors a State chooses at large where it chooses the others by district. */
const AT_LARGE_ELECTORS = 2;

export type Counts = Map<string, number>;

function bump(counts: Counts, name: string, by = 1): void {
  counts.set(name, (counts.get(name) ?? 0) + by);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The name key of a person's name as either source writes it: first and last name only. */
export function candidateKey(name: string): string | null {
  const parts = parseName(name, 'first_last');
  return nameKey(parts.first, parts.last);
}

/** A party_simplified label as a party key; OTHER and an empty value are null. */
function partyKey(label: string, parties: PartiesFile): string | null {
  const trimmed = label.trim();
  return trimmed === '' || trimmed.toUpperCase() === 'OTHER'
    ? null
    : normaliseParty(trimmed, parties);
}

/** One candidate of a State's popular vote for President. */
export type PopularCandidate = {
  readonly name: string;
  readonly party: string | null;
  readonly votes: number;
  readonly winner: boolean;
};

/** A State's popular vote for President, as step 5 builds a contest's values. */
export type PopularContest = {
  readonly state: string;
  readonly totalVotes: number;
  readonly winnerVotes: number | null;
  readonly marginVotes: number | null;
  /** Every candidate not a write-in, and a write-in who won, by votes descending, then name. */
  readonly candidates: readonly PopularCandidate[];
  readonly sourceUrl: string;
  readonly checkedAt: string;
};

/** One State's presidential rows of one year's file, already past the precinct rules. */
export type PresidentRows = {
  readonly rows: Iterable<MedslRow> | AsyncIterable<MedslRow>;
  readonly sourceUrl: string;
};

/**
 * Each State's popular vote for President in `year`'s general election: the State's
 * `dataverse = PRESIDENT` rows of that general (`stage = GEN`, not special, dated the election day)
 * summed per candidate over precincts and modes under the marker rules of step 5. A row of another
 * date, stage or a special is counted `president_rows_skipped`; a contest step 5 skips (a tie, a
 * magnitude that differs, a marker or personal name) gives the State no popular figures and is
 * counted `president_skipped:<reason>`. Never a national row (D-943).
 */
export async function aggregatePresident(
  rowsByState: ReadonlyMap<string, PresidentRows>,
  year: number,
  x: { readonly parties: PartiesFile; readonly checkedAt: string },
): Promise<{ popular: Map<string, PopularContest>; counts: Counts }> {
  const date = novemberElectionDay(year);
  const popular = new Map<string, PopularContest>();
  const counts: Counts = new Map();
  for (const [state, input] of rowsByState) {
    const tally = new ContestTally(PRESIDENT_SLUG, date, 'general', null);
    for await (const row of input.rows) {
      if (row.dataverse !== PRESIDENT_DATAVERSE) {
        continue;
      }
      if (row.stage !== 'GEN' || row.special || row.date !== date) {
        bump(counts, 'president_rows_skipped');
        continue;
      }
      tally.add({
        candidate: row.candidate,
        votes: row.votes,
        writein: row.writein,
        magnitude: row.magnitude,
        party: partyKey(row.partySimplified, x.parties),
      });
    }
    if (tally.rows === 0) {
      continue;
    }
    const built = buildResult(tally.input(), {
      turnoutClass: 'presidential_general',
      sourceUrl: input.sourceUrl,
      checkedAt: x.checkedAt,
      electionKeys: new Set(),
    });
    if ('skip' in built) {
      bump(counts, `president_skipped:${built.skip}`);
      continue;
    }
    const row = built.row;
    popular.set(state, {
      state,
      totalVotes: row.total_votes ?? 0,
      winnerVotes: row.winner_votes,
      marginVotes: row.margin_votes,
      candidates: (row.candidates ?? []).map((candidate) => ({
        name: candidate.name,
        party: candidate.party,
        votes: candidate.votes,
        winner: candidate.winner,
      })),
      sourceUrl: input.sourceUrl,
      checkedAt: x.checkedAt,
    });
  }
  return { popular, counts };
}

/** The Archives' table of one year with the time it was read. */
export type ArchivesRead = { readonly results: ElectoralResults; readonly checkedAt: string };

/** The columns of an elector contest that do not depend on its result. */
export type ElectorContestFrame = Pick<
  BElectorContest,
  | 'source_key'
  | 'office_key'
  | 'election_key'
  | 'election_date'
  | 'state'
  | 'unit'
  | 'allocation'
  | 'electoral_votes'
  | 'field_meta'
>;

/** True when the register's apportionment chooses the electors of `year`'s election. */
export function registerApplies(register: ElectoralVotesFile, year: number): boolean {
  const census = register.apportionment.census_year;
  return year >= census + 2 && year <= census + 10;
}

function stateName(code: string): string {
  return PIPELINE_STATES.find((row) => row.code === code)?.name ?? code;
}

function votesText(votes: readonly ElectoralVote[]): string {
  return votes.map((vote) => `${vote.name} ${String(vote.votes)}`).join(', ');
}

/** The Archives row as text: the State, its electoral votes and the votes cast for each office. */
function archivesQuote(row: ElectoralStateResult): string {
  return `${stateName(row.state)} ${String(row.electoralVotes)}; President: ${votesText(row.president)}; Vice President: ${votesText(row.vicePresident)}`;
}

function datasetEvidence(
  value: unknown,
  sourceUrl: string,
  quote: string,
  checkedAt: string,
): Evidence {
  return {
    kind: 'dataset',
    value,
    source_url: sourceUrl,
    quote,
    rule_citation: null,
    checked_at: checkedAt,
  };
}

/**
 * The elector contests of `year`'s election for both offices: each State's electors from the
 * Archives row and, when its apportionment applies to the year, the register, resolved with
 * `keepSources`; Maine and Nebraska split into the two at-large electors (the `state` unit) and one
 * contest per congressional district, by their statutes. A State neither source gives is left out.
 */
export function electorContests(input: {
  readonly year: number;
  readonly register: ElectoralVotesFile;
  readonly archives: ArchivesRead | null;
  readonly electionKeys: ReadonlySet<string>;
  readonly now: Date;
}): { contests: ElectorContestFrame[]; counts: Counts } {
  const date = novemberElectionDay(input.year);
  const counts: Counts = new Map();
  const nowIso = input.now.toISOString();
  const archivesByState = new Map(input.archives?.results.states.map((row) => [row.state, row]));
  const register = new Map(
    registerApplies(input.register, input.year)
      ? input.register.states.map((row) => [row.state, row])
      : [],
  );
  const contests: ElectorContestFrame[] = [];
  for (const { code: state } of PIPELINE_STATES) {
    const archived = archivesByState.get(state);
    const registered = register.get(state);
    const evidence: Evidence[] = [];
    if (archived !== undefined && input.archives !== null) {
      evidence.push(
        datasetEvidence(
          archived.electoralVotes,
          archivesElectoralUrl(input.year),
          archivesQuote(archived),
          input.archives.checkedAt,
        ),
      );
    }
    if (registered !== undefined) {
      evidence.push(
        datasetEvidence(
          registered.electoral_votes,
          input.register.apportionment.source_url,
          `${state} house_seats ${String(registered.house_seats)} electoral_votes ${String(registered.electoral_votes)}`,
          nowIso,
        ),
      );
    }
    const resolved = resolve('electoral_votes', evidence, input.now, { keepSources: true });
    if (typeof resolved.value !== 'number' || resolved.meta === null) {
      bump(counts, 'elector_state_unknown');
      continue;
    }
    if (resolved.meta.conflict !== undefined) {
      bump(counts, 'electoral_votes_conflicts');
    }
    const stateElectors = resolved.value;
    const statute = state === 'ME' || state === 'NE' ? DISTRICT_ALLOCATION[state] : null;
    const units: { unit: string; electors: number }[] = [];
    if (statute === null) {
      units.push({ unit: 'state', electors: stateElectors });
    } else {
      units.push({ unit: 'state', electors: AT_LARGE_ELECTORS });
      for (let n = 1; n <= stateElectors - AT_LARGE_ELECTORS; n += 1) {
        units.push({ unit: `cd:${String(n)}`, electors: 1 });
      }
    }
    for (const office of [PRESIDENT_SLUG, VICE_PRESIDENT_SLUG]) {
      const key = electionKey(office, date, 'general', null);
      for (const { unit, electors } of units) {
        const fieldMeta: FieldMetaMap = {};
        if (statute === null) {
          fieldMeta['electoral_votes'] = resolved.meta;
        } else {
          // The unit's electors and the allocation follow from the State's statute.
          const computed = (value: unknown): Evidence => ({
            kind: 'computed',
            value,
            source_url: statute.source_url,
            quote: statute.quote,
            rule_citation: statute.citation,
            checked_at: nowIso,
          });
          const electorsMeta = resolve('electoral_votes', [computed(electors)], input.now).meta;
          const allocationMeta = resolve('allocation', [computed('district')], input.now).meta;
          if (electorsMeta !== null) {
            fieldMeta['electoral_votes'] = electorsMeta;
          }
          if (allocationMeta !== null) {
            fieldMeta['allocation'] = allocationMeta;
          }
        }
        contests.push({
          source_key: `${office}|${date}|${unit === 'state' ? state : `${state}-cd${unit.slice(3)}`}`,
          office_key: office,
          election_key: input.electionKeys.has(key) ? key : null,
          election_date: date,
          state,
          unit,
          allocation: statute === null ? 'statewide' : 'district',
          electoral_votes: electors,
          field_meta: fieldMeta,
        });
      }
    }
  }
  return { contests, counts };
}

/**
 * The candidate the Archives credits with the contest's electors: the one with the most votes in a
 * State that chooses all its electors statewide; in Maine and Nebraska, the one whose votes are more
 * than the State's district electors, which only the at-large two can make. Null when no one
 * candidate is so credited.
 */
export function creditedCandidate(
  votes: readonly ElectoralVote[],
  districtElectors: number,
): ElectoralVote | null {
  if (districtElectors === 0) {
    const top = Math.max(0, ...votes.map((vote) => vote.votes));
    const leaders = votes.filter((vote) => vote.votes === top && top > 0);
    return leaders.length === 1 ? (leaders[0] ?? null) : null;
  }
  const over = votes.filter((vote) => vote.votes > districtElectors);
  return over.length === 1 ? (over[0] ?? null) : null;
}

/** A disagreement of the two sources on a State's winner, as a conflicts row (D-944). */
export type ElectorConflictRow = Omit<ConflictRow, 'table'> & {
  readonly table: 'elector_contests';
};

/** How a State's two sources compared on its President's winner. */
export type ElectorOutcome = 'agree' | 'conflict' | 'unchecked';

type Candidate = NonNullable<BElectorContest['candidates']>[number];

/** Each key that names exactly one entry of the list, with that entry. */
function uniqueKeys<T>(items: readonly T[], nameOf: (item: T) => string): Map<string, T> {
  const seen = new Map<string, T | null>();
  for (const item of items) {
    const key = candidateKey(nameOf(item));
    if (key !== null) {
      seen.set(key, seen.has(key) ? null : item);
    }
  }
  const out = new Map<string, T>();
  for (const [key, item] of seen) {
    if (item !== null) {
      out.set(key, item);
    }
  }
  return out;
}

/**
 * Each elector contest with its result (PIPE-results-money step 8). A President's `state` contest
 * takes the State's popular figures and candidates, each with the electoral votes of the Archives
 * candidate of the
 * same name key (first and last name); an Archives candidate no popular candidate matches is kept
 * with `votes` null and counted `president_rows_unmatched` when the State has popular figures. The
 * State's plurality winner must be the candidate the Archives credits with the State's (at-large)
 * electors: agreement is high with `second_source_url`; a disagreement keeps both values, puts
 * `conflict` in `field_meta.candidates` and gives one conflicts row. The Archives table gives a
 * split State's votes for the State as a whole, so they stay on its `state` contest and a district
 * contest carries its electors with candidates and popular figures null. A Vice President's
 * contests carry the Archives' electoral votes only. A contest neither source speaks to is
 * left out.
 */
export function joinElectoral(
  popular: ReadonlyMap<string, PopularContest>,
  archives: ArchivesRead | null,
  contests: readonly ElectorContestFrame[],
  now: Date,
): {
  rows: BElectorContest[];
  conflicts: ElectorConflictRow[];
  outcomes: Map<string, ElectorOutcome>;
  counts: Counts;
} {
  const counts: Counts = new Map();
  const rows: BElectorContest[] = [];
  const conflicts: ElectorConflictRow[] = [];
  const outcomes = new Map<string, ElectorOutcome>();
  const archivesByState = new Map(archives?.results.states.map((row) => [row.state, row]));
  const archivesUrl = archives === null ? null : archivesElectoralUrl(archives.results.year);
  // The district electors of each office in each State: what the at-large two are told apart from.
  const officeState = (c: ElectorContestFrame): string => `${c.office_key}|${c.state}`;
  const districtsOf = new Map<string, number>();
  for (const contest of contests) {
    if (contest.unit !== 'state') {
      districtsOf.set(officeState(contest), (districtsOf.get(officeState(contest)) ?? 0) + 1);
    }
  }
  for (const contest of contests) {
    const president = contest.office_key === PRESIDENT_SLUG;
    const archived = archivesByState.get(contest.state) ?? null;
    const votesCast =
      archived === null ? null : president ? archived.president : archived.vicePresident;
    const pop = president && contest.unit === 'state' ? (popular.get(contest.state) ?? null) : null;
    const base = {
      ...contest,
      certified: true,
      ballot_tracks: null,
      source_url: archived !== null ? archivesUrl : (pop?.sourceUrl ?? null),
      checked_at: archived !== null ? (archives?.checkedAt ?? null) : (pop?.checkedAt ?? null),
    };
    if (contest.unit !== 'state') {
      if (archived === null) {
        bump(counts, 'elector_contest_no_result');
        continue;
      }
      rows.push(
        BElectorContestSchema.parse({
          ...base,
          total_votes: null,
          winner_votes: null,
          margin_votes: null,
          candidates: null,
        }),
      );
      continue;
    }
    if (votesCast === null && pop === null) {
      bump(counts, 'elector_contest_no_result');
      continue;
    }
    const credited =
      votesCast === null
        ? null
        : creditedCandidate(votesCast, districtsOf.get(officeState(contest)) ?? 0);
    const castByKey = uniqueKeys(votesCast ?? [], (vote) => vote.name);
    const popByKey = uniqueKeys(pop?.candidates ?? [], (candidate) => candidate.name);
    const candidates: Candidate[] = [];
    const matched = new Set<ElectoralVote>();
    for (const candidate of pop?.candidates ?? []) {
      const key = candidateKey(candidate.name);
      const vote = key === null || popByKey.get(key) !== candidate ? undefined : castByKey.get(key);
      if (vote !== undefined) {
        matched.add(vote);
      }
      candidates.push({
        name: candidate.name,
        party: candidate.party,
        votes: candidate.votes,
        electoral_votes: votesCast === null ? null : (vote?.votes ?? 0),
        winner: candidate.winner,
      });
    }
    for (const vote of votesCast ?? []) {
      if (matched.has(vote)) {
        continue;
      }
      if (pop !== null) {
        bump(counts, 'president_rows_unmatched');
      }
      candidates.push({
        name: vote.name,
        party: null,
        votes: null,
        electoral_votes: vote.votes,
        winner: pop === null && vote === credited,
      });
    }
    // The winner by each source, as name keys.
    const evidence: Evidence[] = [];
    const popularWinner = pop?.candidates.find((candidate) => candidate.winner) ?? null;
    const popularWinnerKey = popularWinner === null ? null : candidateKey(popularWinner.name);
    if (pop !== null && popularWinner !== null && popularWinnerKey !== null) {
      evidence.push(
        datasetEvidence(
          popularWinnerKey,
          pop.sourceUrl,
          `${contest.state} ${PRESIDENT_DATAVERSE} ${popularWinner.name} ${String(popularWinner.votes)} of ${String(pop.totalVotes)}`,
          pop.checkedAt,
        ),
      );
    }
    const creditedKey = credited === null ? null : candidateKey(credited.name);
    if (archived !== null && archives !== null && archivesUrl !== null && creditedKey !== null) {
      evidence.push(
        datasetEvidence(creditedKey, archivesUrl, archivesQuote(archived), archives.checkedAt),
      );
    }
    const fieldMeta: FieldMetaMap = { ...contest.field_meta };
    const resolved = resolve('candidates', evidence, now, { keepSources: true });
    if (resolved.meta !== null) {
      fieldMeta['candidates'] = resolved.meta;
    }
    if (president) {
      if (popularWinnerKey !== null && creditedKey !== null) {
        if (popularWinnerKey === creditedKey) {
          bump(counts, 'elector_agree');
          outcomes.set(contest.state, 'agree');
        } else {
          bump(counts, 'elector_conflicts');
          outcomes.set(contest.state, 'conflict');
          const conflict = pop === null ? null : conflictRow(contest.source_key, resolved, pop);
          if (conflict === null) {
            bump(counts, 'elector_conflicts_unreported');
          } else {
            conflicts.push(conflict);
          }
        }
      } else {
        bump(counts, 'elector_unchecked');
        outcomes.set(contest.state, 'unchecked');
      }
    }
    rows.push(
      BElectorContestSchema.parse({
        ...base,
        total_votes: pop?.totalVotes ?? null,
        winner_votes: pop?.winnerVotes ?? null,
        margin_votes: pop?.marginVotes ?? null,
        candidates: candidates.length === 0 ? null : candidates,
        field_meta: fieldMeta,
      }),
    );
  }
  rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { rows, conflicts, outcomes, counts };
}

/**
 * The conflicts row of a State whose two sources name different winners: the chosen and the other
 * winner each by their party key (a conflicts value is a date or a party key, never a name), from
 * the popular candidate of that name key; null when either has no party key or both share one.
 */
function conflictRow(
  rowKey: string,
  resolved: ReturnType<typeof resolve>,
  pop: PopularContest,
): ElectorConflictRow | null {
  const meta = resolved.meta;
  const other = meta?.conflict?.[0];
  if (meta === null || other === undefined || typeof resolved.value !== 'string') {
    return null;
  }
  const partyOf = (key: string): string | null =>
    pop.candidates.find((candidate) => candidateKey(candidate.name) === key)?.party ?? null;
  const chosenParty = partyOf(resolved.value);
  const otherParty = partyOf(other.value);
  if (chosenParty === null || otherParty === null || chosenParty === otherParty) {
    return null;
  }
  return {
    table: 'elector_contests',
    row_key: rowKey,
    field: 'candidates',
    chosen: { value: chosenParty, source_url: meta.source_url, checked_at: meta.checked_at },
    others: [
      {
        value: otherParty,
        source_url: other.source_url,
        quote: other.quote,
        checked_at: other.checked_at,
      },
    ],
  };
}

/** Per year: the States with popular figures, with electoral votes, agreeing and conflicting. */
export type ElectorYearSummary = {
  readonly year: number;
  readonly popular: readonly string[];
  readonly electoral: readonly string[];
  readonly agreeing: readonly string[];
  readonly conflicting: readonly string[];
};

/** The summary of one year: States by what their President's `state` contest carries. */
export function electorYearSummary(
  year: number,
  rows: readonly BElectorContest[],
  outcomes: ReadonlyMap<string, ElectorOutcome>,
): ElectorYearSummary {
  const statewide = rows.filter((row) => row.office_key === PRESIDENT_SLUG && row.unit === 'state');
  const states = (keep: (row: BElectorContest) => boolean): string[] =>
    statewide
      .filter(keep)
      .map((row) => row.state)
      .sort(byteOrder);
  return {
    year,
    popular: states((row) => row.total_votes !== null),
    electoral: states((row) =>
      (row.candidates ?? []).some((candidate) => candidate.electoral_votes !== null),
    ),
    agreeing: states((row) => outcomes.get(row.state) === 'agree'),
    conflicting: states((row) => outcomes.get(row.state) === 'conflict'),
  };
}
