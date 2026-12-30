// What a load's change to a known candidacy says to the people who follow it (D-1180). The history of
// the candidacy is the source: a notice is named by the step a list stated, never by the load, so a list
// read again tells nothing new.
import type { CandidacyNews } from '@citizenrun/shared';

/** One candidacy of a person in an election as it stands; a person on two party lines has two. */
export type CandidacyLine = { id: string; status: string; history: unknown };

export type CandidacyChange = {
  /** The candidacy the news is true of. */
  candidacyId: string;
  /** Names the person's candidacies in the election together, whichever line the news came by. */
  contestId: string;
  news: CandidacyNews;
  /** How often it has come to this. */
  step: number;
};

// The statuses of somebody who stands, each further than the one before it.
const STANDING = ['committee_registered', 'filed', 'qualified', 'on_ballot', 'advanced'] as const;
const FILED = STANDING.indexOf('filed');
const CLOSED = ['won', 'lost'];

function rank(status: string): number {
  return STANDING.findIndex((known) => known === status);
}

function isEnd(status: string): status is 'withdrawn' | 'disqualified' {
  return status === 'withdrawn' || status === 'disqualified';
}

/** The statuses a source stated, in order: a withdrawal that is only an absence is none. */
function stated(history: unknown): readonly string[] {
  if (!Array.isArray(history)) {
    return [];
  }
  return history.flatMap((step: unknown) => {
    if (typeof step !== 'object' || step === null || !('status' in step)) {
      return [];
    }
    const absent = 'absent' in step && step.absent === true;
    return typeof step.status === 'string' && !absent ? [step.status] : [];
  });
}

/** The news each step brought, null for one that brought none. */
function newsOfSteps(statuses: readonly string[]): readonly (CandidacyNews | null)[] {
  // The furthest status since the person last stood; -1 before the first.
  let furthest = -1;
  let filed = false;
  let left = false;
  return statuses.map((status) => {
    if (isEnd(status)) {
      const news = filed ? status : null;
      left = filed;
      furthest = -1;
      return news;
    }
    const now = rank(status);
    if (now < FILED) {
      return null;
    }
    const first = !filed;
    const back = left;
    const further = now > furthest;
    filed = true;
    left = false;
    furthest = Math.max(furthest, now);
    if (first) {
      return null; // The filing has a notice of its own.
    }
    if (back) {
      return 'again';
    }
    return further && (status === 'qualified' || status === 'on_ballot' || status === 'advanced')
      ? status
      : null;
  });
}

type Read = { id: string; status: string; news: readonly (CandidacyNews | null)[] };

/** What the line says now: the news of its last step, when its status is that step's. */
function presentNews(line: Read): CandidacyNews | null {
  return line.news.at(-1) ?? null;
}

/**
 * What a change of a load to `changed` says now, or null when it says nothing: `before` is the history
 * the load found, `lines` are all candidacies of the person in the election as they stand. A step that a
 * later one has passed is not told, and neither is what holds of one party line only: who withdrew from
 * one line still stands on the other.
 */
export function candidacyNews(
  changed: { id: string; before: unknown },
  lines: readonly CandidacyLine[],
): CandidacyChange | null {
  const own = lines.find((line) => line.id === changed.id);
  if (own === undefined || !Array.isArray(changed.before)) {
    return null;
  }
  const now = stated(own.history);
  // A later step tells of itself; the same number of steps is no change a source stated.
  if (now.length !== stated(changed.before).length + 1 || now.at(-1) !== own.status) {
    return null;
  }
  const read = lines
    .map((line) => ({
      id: line.id,
      status: line.status,
      news: newsOfSteps(stated(line.history)),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const news = newsOfSteps(now).at(-1) ?? null;
  if (news === null) {
    return null;
  }
  const others = read.filter((line) => line.id !== own.id);
  const stands = (line: Read): boolean => rank(line.status) >= 0 || CLOSED.includes(line.status);
  if (isEnd(news) && others.some(stands)) {
    return null;
  }
  if (news === 'again' && others.some((line) => stands(line) && !line.news.includes('again'))) {
    return null;
  }
  const same = read.find((line) => presentNews(line) === news) ?? own;
  return {
    candidacyId: same.id,
    contestId: read[0]?.id ?? own.id,
    news,
    step: Math.max(...read.map((line) => line.news.filter((step) => step === news).length)),
  };
}

/**
 * What the candidacy's own last stated step says now, by the same rules: a notice that was waiting is
 * sent only while this is still its news.
 */
export function standingCandidacyNews(
  candidacyId: string,
  lines: readonly CandidacyLine[],
): CandidacyChange | null {
  const own = lines.find((line) => line.id === candidacyId);
  const before = stated(own?.history).slice(0, -1);
  return candidacyNews({ id: candidacyId, before: before.map((status) => ({ status })) }, lines);
}
