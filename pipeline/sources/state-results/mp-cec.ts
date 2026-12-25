// Northern Mariana Islands (MP) Commonwealth Election Commission certified results HTML parser
// (`https://www.votecnmi.gov.mp/general-election-2026.php`).
//
// The CEC page publishes the run-off block first when a run-off occurred, followed by the general
// election block. The run-off block decides any contest that appears in both blocks.
import { load } from 'cheerio';

export const SOURCE_IDS = ['mp-cec'] as const;

export type MpCandidateResult = {
  readonly name: string;
  readonly votes: number;
  readonly winner: boolean;
};

export type MpContestResult = {
  readonly block: string;
  readonly isRunoff: boolean;
  readonly contestName: string;
  readonly seats: number;
  readonly candidates: readonly MpCandidateResult[];
};

const BLOCK_HEADER_RE = /^official\s+.*election\s+results/i;
const SEATS_NEEDED_RE = /^(\d+)\s+seats?\s+needed\b/i;
const VOTE_COUNT_RE = /^[\d,]+$/;

function extractLines(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript').remove();
  const raw =
    $.root()
      .html()
      ?.replace(/<[^>]+>/g, '\n') ?? '';
  return load(`<div>${raw}</div>`)
    .root()
    .text()
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l !== '');
}

/**
 * Parses a Northern Mariana Islands CEC election results HTML page.
 * Returns all contests with run-off precedence resolved cleanly via `resolveMpDecisiveContests`.
 */
export function parseMpCecResultsHtml(html: string): readonly MpContestResult[] {
  const lines = extractLines(html);
  const contests: {
    block: string;
    isRunoff: boolean;
    contestName: string;
    seats: number;
    candidates: MpCandidateResult[];
  }[] = [];

  let currentBlock = 'Run-Off';
  let current: (typeof contests)[number] | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (BLOCK_HEADER_RE.test(line)) {
      currentBlock = line;
      current = null;
      continue;
    }

    const seatsMatch = SEATS_NEEDED_RE.exec(line);
    if (seatsMatch !== null) {
      const contestName = lines[i - 1] ?? '';
      const seats = Number(seatsMatch[1]);
      if (contestName !== '' && Number.isSafeInteger(seats) && seats >= 1) {
        current = {
          block: currentBlock,
          isRunoff: /run-?off/i.test(currentBlock),
          contestName,
          seats,
          candidates: [],
        };
        contests.push(current);
      }
      continue;
    }

    if (current === null) continue;

    // Candidate lines appear as Name followed by vote total (and optional "Winner" marker)
    if (line === 'Winner') {
      const last = current.candidates[current.candidates.length - 1];
      if (last !== undefined) {
        current.candidates[current.candidates.length - 1] = { ...last, winner: true };
      }
      continue;
    }

    const next = lines[i + 1] ?? '';
    if (
      VOTE_COUNT_RE.test(next) &&
      /[A-Za-z]{2,}/.test(line) &&
      !/^(?:total|votes|candidate|precinct|absentee|early|write-?ins?)$/i.test(line)
    ) {
      const votes = Number(next.replace(/,/g, ''));
      if (Number.isSafeInteger(votes)) {
        current.candidates.push({ name: line, votes, winner: false });
        i += 1;
      }
    }
  }

  return contests;
}

/**
 * Resolves the decisive contest outcome when a contest appears in both the run-off block (printed
 * first on the CEC page) and the general election block: the run-off block takes precedence.
 */
export function resolveMpDecisiveContests(
  contests: readonly MpContestResult[],
): readonly MpContestResult[] {
  const byKey = new Map<string, MpContestResult>();
  for (const contest of contests) {
    const key = contest.contestName.trim().toLowerCase();
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, contest);
    } else if (contest.isRunoff && !existing.isRunoff) {
      byKey.set(key, contest);
    }
  }
  return [...byKey.values()];
}
