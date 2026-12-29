// Which election a declaration's reminders follow (L-ballot-line). Pure functions.

/** The facts of one election that choosing a declaration's election needs. */
export type ElectionFacts = {
  id: string;
  kind: string;
  party: string | null;
  filingDeadline: string | null;
};

const PARTY_PREFIX = 'party:';

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Elections still open to filing on `today`, earliest deadline first, then by id. Calendar dates
// compare as YYYY-MM-DD strings.
function fileable(elections: readonly ElectionFacts[], today: string): ElectionFacts[] {
  return elections
    .filter(
      (election): election is ElectionFacts & { filingDeadline: string } =>
        election.filingDeadline !== null && election.filingDeadline >= today,
    )
    .sort((a, b) => compareText(a.filingDeadline, b.filingDeadline) || compareText(a.id, b.id));
}

/**
 * The election a declaration's reminders follow: its stored election, else the one its ballot line
 * selects among the office's elections whose filing deadline is today or later. Null when none.
 */
export function reminderElectionId(
  declaration: { electionId: string | null; ballotLine: string | null },
  office: { nextElectionId: string | null },
  elections: readonly ElectionFacts[],
  today: string,
): string | null {
  if (declaration.electionId !== null) {
    return declaration.electionId;
  }
  const line = declaration.ballotLine;
  if (line === null) {
    return office.nextElectionId;
  }
  const open = fileable(elections, today);
  if (line.startsWith(PARTY_PREFIX)) {
    const party = line.slice(PARTY_PREFIX.length);
    return (
      open.find((election) => election.kind === 'primary' && election.party === party)?.id ?? null
    );
  }
  if (line === 'independent' || line === 'write_in') {
    return open.find((election) => election.kind === 'general')?.id ?? null;
  }
  return null;
}

/** An election of an office that is still to come and will be held. */
export type UpcomingElection = {
  id: string;
  kind: string;
  party: string | null;
  electionDate: string;
};

/**
 * The election a ballot line selects among the office's upcoming ones, whatever is known of its
 * filing (L-ballot-line): `party:<k>` that party's earliest primary, `independent` and `write_in`
 * the earliest general, no line the office's next election, else the earliest. Null when none.
 */
export function lineElectionId(
  line: string | null,
  nextElectionId: string | null,
  elections: readonly UpcomingElection[],
): string | null {
  const upcoming = [...elections].sort(
    (a, b) => compareText(a.electionDate, b.electionDate) || compareText(a.id, b.id),
  );
  if (line === null) {
    return (upcoming.find((election) => election.id === nextElectionId) ?? upcoming[0])?.id ?? null;
  }
  if (line.startsWith(PARTY_PREFIX)) {
    const party = line.slice(PARTY_PREFIX.length);
    return (
      upcoming.find((election) => election.kind === 'primary' && election.party === party)?.id ??
      null
    );
  }
  if (line === 'independent' || line === 'write_in') {
    return upcoming.find((election) => election.kind === 'general')?.id ?? null;
  }
  return null;
}
