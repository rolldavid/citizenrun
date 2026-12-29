import { electionStandsSql, officeZoneSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import {
  ApiError,
  localDateTimeIn,
  nonpartisanTrackServesLine,
  onlyNonpartisanTrack,
} from '@citizenrun/shared';
import type { BallotLine, ElectionKind, TrackKind } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// L-ballot-select: which ballot lines an office offers, whether a line is valid, and which
// election and filing track a line selects. A ballot line is private: it never reaches a log line
// or an error message.

/** An upcoming election of an office with the kinds of its filing tracks. */
export type UpcomingElection = {
  id: string;
  kind: ElectionKind;
  party: string | null;
  electionDate: string;
  trackKinds: readonly TrackKind[];
};

/** What the rules read of one office. */
export type BallotContext = {
  officeId: string;
  partisan: boolean | null;
  nextElectionId: string | null;
  timezone: string | null;
  /** Ordered: electionDate asc, then kind, then party (nulls first), then id. */
  upcoming: readonly UpcomingElection[];
};

/** One choice the ballot-line picker offers (rule 1). */
export type BallotOption = {
  line: BallotLine | null;
  electionId: string | null;
  available: boolean;
};

/** The election and track a line selects (rules 3 and 4). */
export type BallotSelection = {
  electionId: string | null;
  trackKind: TrackKind | null;
  hasIncumbentTrack: boolean;
};

// The earliest "today" of any US zone: every election still upcoming anywhere is on or after it.
const PREFILTER_ZONE = 'Pacific/Pago_Pago';

// The kind order of OfficeDetail.upcomingElections.
const KIND_ORDER: Readonly<Record<ElectionKind, number>> = {
  primary: 0,
  primary_runoff: 1,
  general: 2,
  general_runoff: 3,
  special: 4,
  retention: 5,
};

type BallotRow = {
  office_id: string;
  partisan: boolean | null;
  next_election_id: string | null;
  timezone: string | null;
  election_id: string | null;
  kind: ElectionKind | null;
  party: string | null;
  election_date: string | null;
  track_kinds: TrackKind[] | null;
};

function compareText(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

function compareElections(a: UpcomingElection, b: UpcomingElection): number {
  if (a.electionDate !== b.electionDate) {
    return compareText(a.electionDate, b.electionDate);
  }
  if (a.kind !== b.kind) {
    return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  }
  if (a.party !== b.party) {
    if (a.party === null) {
      return -1;
    }
    if (b.party === null) {
      return 1;
    }
    return compareText(a.party, b.party);
  }
  return compareText(a.id, b.id);
}

/** The ballot context of each office, in one statement; an id with no office is absent. */
export async function loadBallotContexts(
  db: Db | Tx,
  officeIds: readonly string[],
  now: Date,
): Promise<Map<string, BallotContext>> {
  const result = new Map<string, BallotContext>();
  const ids = [...new Set(officeIds)];
  if (ids.length === 0) {
    return result;
  }
  const earliestToday = localDateTimeIn(PREFILTER_ZONE, now).date;
  // index: offices primary key; elections_contest_key (office_id prefix); filing_tracks_track_key
  const rows = await db.execute<BallotRow>(
    sql`select o.id as office_id, o.partisan, o.next_election_id, ${officeZoneSql('j')} as timezone,
               e.id as election_id, e.kind, e.party, e.election_date::text as election_date,
               coalesce((select array_agg(ft.track order by ft.track) from filing_tracks ft
                         where ft.election_id = e.id), '{}') as track_kinds
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id
        left join elections e on e.office_id = o.id and e.retired_at is null
                              and e.election_date >= ${earliestToday}::date
                              and ${electionStandsSql('e', 'j')}
        where o.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  const upcoming = new Map<string, UpcomingElection[]>();
  for (const row of rows) {
    let context = result.get(row.office_id);
    if (context === undefined) {
      context = {
        officeId: row.office_id,
        partisan: row.partisan,
        nextElectionId: row.next_election_id,
        timezone: row.timezone,
        upcoming: [],
      };
      result.set(row.office_id, context);
      upcoming.set(row.office_id, []);
    }
    // A left join that finds no election gives one row with null election columns.
    if (row.election_id === null || row.kind === null || row.election_date === null) {
      continue;
    }
    // Upcoming means on or after today in the jurisdiction's zone. YYYY-MM-DD strings compare as dates.
    if (row.election_date < localDateTimeIn(row.timezone, now).date) {
      continue;
    }
    upcoming.get(row.office_id)?.push({
      id: row.election_id,
      kind: row.kind,
      party: row.party,
      electionDate: row.election_date,
      trackKinds: row.track_kinds ?? [],
    });
  }
  for (const [officeId, context] of result) {
    const list = upcoming.get(officeId) ?? [];
    result.set(officeId, { ...context, upcoming: list.sort(compareElections) });
  }
  return result;
}

/** The ballot context of one office; ApiError('not_found') for an unknown office. */
export async function loadBallotContext(
  db: Db | Tx,
  officeId: string,
  now: Date,
): Promise<BallotContext> {
  const context = (await loadBallotContexts(db, [officeId], now)).get(officeId);
  if (context === undefined) {
    throw new ApiError('not_found');
  }
  return context;
}

function hasTrack(election: UpcomingElection | null | undefined, kind: TrackKind): boolean {
  return election?.trackKinds.includes(kind) ?? false;
}

/** next_election_id's election when it is upcoming, else the first upcoming election, else null (rule 3). */
function nullLineElection(ctx: BallotContext): UpcomingElection | null {
  const stored =
    ctx.nextElectionId === null
      ? undefined
      : ctx.upcoming.find((election) => election.id === ctx.nextElectionId);
  return stored ?? ctx.upcoming[0] ?? null;
}

function writeInOption(ctx: BallotContext): BallotOption[] {
  const election = ctx.upcoming.find((item) => hasTrack(item, 'write_in'));
  return election === undefined
    ? []
    : [{ line: 'write_in', electionId: election.id, available: true }];
}

/** The lines the office offers, ordered by party key, then independent, write_in, null (rule 1). */
export function ballotOptions(ctx: BallotContext): BallotOption[] {
  if (ctx.partisan === true) {
    const firstPrimary = new Map<string, string>();
    for (const election of ctx.upcoming) {
      if (
        election.kind === 'primary' &&
        election.party !== null &&
        !firstPrimary.has(election.party)
      ) {
        firstPrimary.set(election.party, election.id);
      }
    }
    const parties = [...firstPrimary.keys()].sort(compareText);
    const general = ctx.upcoming.find((election) => election.kind === 'general');
    return [
      ...parties.map((party) => ({
        line: `party:${party}`,
        electionId: firstPrimary.get(party) ?? null,
        available: true,
      })),
      {
        line: 'independent',
        electionId: general?.id ?? null,
        // A general whose only filing track is nonpartisan serves the line with it (D-959).
        available:
          hasTrack(general, 'independent') || onlyNonpartisanTrack(general?.trackKinds ?? []),
      },
      ...writeInOption(ctx),
    ];
  }
  // partisan false or null: the nonpartisan branch; only true is partisan.
  const election = nullLineElection(ctx);
  return [
    ...writeInOption(ctx),
    { line: null, electionId: election?.id ?? null, available: election !== null },
  ];
}

/** True when the line is null or is the line of an option, available or not (rule 2). */
export function isValidBallotLine(ctx: BallotContext, line: BallotLine | null): boolean {
  return line === null || ballotOptions(ctx).some((option) => option.line === line);
}

/** Throws ApiError('ballot_line_invalid') for a line the office does not offer; the message never holds the line. */
export function assertBallotLine(ctx: BallotContext, line: BallotLine | null): void {
  if (!isValidBallotLine(ctx, line)) {
    throw new ApiError('ballot_line_invalid');
  }
}

function nothingSelected(): BallotSelection {
  return { electionId: null, trackKind: null, hasIncumbentTrack: false };
}

function selectionOf(election: UpcomingElection | null, kind: TrackKind | null): BallotSelection {
  if (election === null) {
    return nothingSelected();
  }
  return {
    electionId: election.id,
    trackKind: kind !== null && hasTrack(election, kind) ? kind : null,
    hasIncumbentTrack: hasTrack(election, 'incumbent'),
  };
}

/**
 * The election and track a line selects (rules 3 and 4, as amended by D-959: on an election whose
 * only filing track is nonpartisan, a null line, `party:<k>` and `independent` select that track); a
 * line that is no longer an option selects nothing. Never throws.
 */
export function selectBallot(ctx: BallotContext, line: BallotLine | null): BallotSelection {
  if (line === null) {
    const election = nullLineElection(ctx);
    if (election !== null && nonpartisanTrackServesLine(line, election.trackKinds)) {
      return selectionOf(election, 'nonpartisan');
    }
    // Null on a partisan office: the line is not chosen yet, so no track.
    return selectionOf(election, ctx.partisan === true ? null : 'nonpartisan');
  }
  const option = ballotOptions(ctx).find((item) => item.line === line);
  if (option === undefined || option.electionId === null) {
    return nothingSelected();
  }
  const election = ctx.upcoming.find((item) => item.id === option.electionId) ?? null;
  let kind: TrackKind;
  if (election !== null && nonpartisanTrackServesLine(line, election.trackKinds)) {
    kind = 'nonpartisan';
  } else if (line === 'independent') {
    kind = 'independent';
  } else if (line === 'write_in') {
    kind = 'write_in';
  } else {
    kind = 'party_primary';
  }
  return selectionOf(election, kind);
}
