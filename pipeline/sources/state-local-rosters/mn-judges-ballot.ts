// Minnesota judicial ballot parser and CFB official-list joiner.
//
// Combines the Minnesota Campaign Finance Board official list (`mn-cfb-officials`) with the
// Secretary of State's 2022, 2024, and 2026 judicial ballot result files (`judicialdst.txt` or
// `allracesbycounty.txt` — strictly ONE file per election date, never both, to prevent double
// vote totals). Matches each listed judge to their ballot seat by court and full name to supply
// seat number, vote total, and statutory six-year term end (Minn. Const. art. VI, § 7:
// 2022 -> 2029-01-01, 2024 -> 2031-01-06, 2026 -> 2033-01-03 starting 2027-01-04).
// Appointed judges with no ballot match remain seated without a seat number or term end.
// Never stores any personal contact information for a judge.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { firstWeekdayOnOrAfter } from '@citizenrun/rules';
import type { RunContext } from '../../lib/runner.ts';
import { parseMnMediaFile } from '../state-results/mn.ts';
import type { MnResultsFileKind } from '../state-results/mn.ts';
import { byteOrder, isBlockedJudgeText } from './judicial-helpers-batch2.ts';
import { directoryRow, fetchBody, holderName, words } from './types.ts';
import type { DirectoryRow } from './types.ts';

export const MN_JUDICIAL_BALLOT_DATES: Readonly<Record<number, string>> = Object.freeze({
  2022: '2022-11-08',
  2024: '2024-11-05',
  2026: '2026-11-03',
});

export const MN_JUDICIAL_BALLOT_URLS: Readonly<Record<number, string>> = Object.freeze({
  2022: 'https://electionresultsfiles.sos.mn.gov/20221108/judicialdst.txt',
  2024: 'https://electionresultsfiles.sos.mn.gov/20241105/judicialdst.txt',
  2026: 'https://electionresultsfiles.sos.mn.gov/20261103/judicialdst.txt',
});

/** Disjoint statewide judicial results files (Supreme Court and Court of Appeals). */
export const MN_STATEWIDE_JUDICIAL_BALLOT_URLS: Readonly<Record<number, string>> = Object.freeze({
  2022: 'https://electionresultsfiles.sos.mn.gov/20221108/judicial.txt',
  2024: 'https://electionresultsfiles.sos.mn.gov/20241105/judicial.txt',
  2026: 'https://electionresultsfiles.sos.mn.gov/20261103/judicial.txt',
});

export type MnJudicialBallotFileKind = 'judicialdst' | 'judicial' | 'allracesbycounty';

export type MnJudicialBallotWinner = {
  readonly officeTitle: string;
  readonly seatNumber: number | null;
  readonly seatLabel: string | null;
  readonly winnerName: string;
  readonly votes: number;
  readonly totalVotes: number;
  readonly electionDate: string;
  readonly electionYear: number;
  readonly termStart: string;
  readonly termEnd: string;
  readonly sourceUrl: string;
};

export type MnJoinedJudge = {
  readonly officeTitle: string;
  readonly holderName: string;
  readonly seatNumber: number | null;
  readonly seatLabel: string | null;
  readonly votes: number | null;
  readonly lastElectionDate: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly status: 'seated' | 'elect';
  readonly takesOfficeOn: string | null;
  readonly basis: 'cfb_and_ballot' | 'cfb_appointed_only' | 'ballot_2026_turnover';
  readonly sourceUrl: string;
  readonly quote: string;
};

const ORDINAL_WORDS: Readonly<Record<string, string>> = {
  '1': 'First',
  '2': 'Second',
  '3': 'Third',
  '4': 'Fourth',
  '5': 'Fifth',
  '6': 'Sixth',
  '7': 'Seventh',
  '8': 'Eighth',
  '9': 'Ninth',
  '10': 'Tenth',
  first: 'First',
  second: 'Second',
  third: 'Third',
  fourth: 'Fourth',
  fifth: 'Fifth',
  sixth: 'Sixth',
  seventh: 'Seventh',
  eighth: 'Eighth',
  ninth: 'Ninth',
  tenth: 'Tenth',
};

const WRITEIN_NAME_RE = /^write[- ]?in/iu;
const CONTACT_RE =
  /(?:\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b)/iu;

/**
 * Computes the statutory term start (first Monday in January next after the election) and six-year
 * term end (first Monday in January six years later) for a Minnesota judge (Minn. Const. art. VI, § 7).
 * - 2022 -> start `2023-01-02`, end `2029-01-01`
 * - 2024 -> start `2025-01-06`, end `2031-01-06`
 * - 2026 -> start `2027-01-04`, end `2033-01-03`
 */
export function mnJudicialTermDates(electionYear: number): {
  readonly termStart: string;
  readonly termEnd: string;
} {
  return {
    termStart: firstWeekdayOnOrAfter(`${String(electionYear + 1)}-01-01`, 1),
    termEnd: firstWeekdayOnOrAfter(`${String(electionYear + 7)}-01-01`, 1),
  };
}

/**
 * Guard against reading both `allracesbycounty.txt` and another overlapping Minnesota results file
 * (`cntyRaces.txt` or `judicialdst.txt`) for the same election date, which would double-count votes.
 */
export function assertSingleMnJudicialSource(
  filesForDate: readonly (MnResultsFileKind | MnJudicialBallotFileKind)[],
): void {
  const kinds = new Set<string>(filesForDate);
  if (
    kinds.has('allracesbycounty') &&
    (kinds.has('cntyRaces') || kinds.has('judicialdst') || kinds.has('judicial'))
  ) {
    throw new Error(
      'Minnesota results guard: never read both allracesbycounty.txt and cntyRaces.txt/judicialdst.txt/judicial.txt for the same election date',
    );
  }
}

/** Parses a Minnesota judicial contest title into its canonical template office title and seat number. */
export function parseMnJudicialContestTitle(rawTitle: string): {
  readonly officeTitle: string;
  readonly seatNumber: number | null;
} | null {
  const cleaned = words(rawTitle)
    .replace(/\s*\(Elect\s+\d+\)\s*$/iu, '')
    .trim();
  if (cleaned === '') return null;

  if (/\bChief\s+Justice\b/iu.test(cleaned) && /\bSupreme\s+Court\b/iu.test(cleaned)) {
    return {
      officeTitle: 'Chief Justice of the Minnesota Supreme Court',
      seatNumber: null,
    };
  }

  if (/\bAssociate\s+Justice\b/iu.test(cleaned) && /\bSupreme\s+Court\b/iu.test(cleaned)) {
    const seatMatch = /\b(?:Seat\s+)?([1-6])\s*$/iu.exec(cleaned);
    return {
      officeTitle: 'Associate Justice of the Minnesota Supreme Court',
      seatNumber: seatMatch?.[1] ? Number(seatMatch[1]) : null,
    };
  }

  if (/\bCourt\s+of\s+Appeals\b/iu.test(cleaned) && /\bJudge\b/iu.test(cleaned)) {
    const seatMatch = /\b(?:Seat\s+)?([1-9]\d?)\s*$/iu.exec(cleaned);
    return {
      officeTitle: 'Judge of the Minnesota Court of Appeals',
      seatNumber: seatMatch?.[1] ? Number(seatMatch[1]) : null,
    };
  }

  const distMatch =
    /\bJudge\b.*?\b(10|[1-9]|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:st|nd|rd|th)?\s+(?:Judicial\s+)?District(?:\s+Court)?(?:\s+(?:Seat\s+)?([1-9]\d?))?\s*$/iu.exec(
      cleaned,
    );
  if (distMatch?.[1]) {
    const wordOrd = ORDINAL_WORDS[distMatch[1].toLowerCase()];
    if (wordOrd !== undefined) {
      const seatNumber = distMatch[2] ? Number(distMatch[2]) : null;
      return {
        officeTitle: `Judge of the District Court, ${wordOrd} Judicial District`,
        seatNumber,
      };
    }
  }

  return null;
}

/**
 * Parses a single Minnesota judicial ballot text file (`judicialdst.txt` or `allracesbycounty.txt`)
 * for one general election date into winning judicial seats with exact six-year term dates.
 */
export function parseMnJudicialBallotFile(input: {
  readonly content: string;
  readonly electionDate: string;
  readonly fileKind: MnJudicialBallotFileKind;
  readonly sourceUrl?: string;
}): readonly MnJudicialBallotWinner[] {
  const electionYear = Number(input.electionDate.slice(0, 4));
  if (!Number.isInteger(electionYear)) return [];
  const sourceUrl =
    input.sourceUrl ??
    (input.fileKind === 'judicial'
      ? MN_STATEWIDE_JUDICIAL_BALLOT_URLS[electionYear]
      : MN_JUDICIAL_BALLOT_URLS[electionYear]) ??
    `https://electionresultsfiles.sos.mn.gov/${input.electionDate.replaceAll('-', '')}/${input.fileKind === 'judicial' ? 'judicial' : 'judicialdst'}.txt`;

  const tallies = parseMnMediaFile(input.content, {
    date: input.electionDate,
    fileKind: input.fileKind === 'allracesbycounty' ? 'allracesbycounty' : 'cntyRaces',
  });

  const { termStart, termEnd } = mnJudicialTermDates(electionYear);
  const winners: MnJudicialBallotWinner[] = [];

  for (const tally of tallies) {
    const parsedTitle = parseMnJudicialContestTitle(tally.contestName);
    if (parsedTitle === null) continue;

    const sorted = [...tally.candidates].sort((a, b) =>
      b.votes !== a.votes ? b.votes - a.votes : byteOrder(a.name, b.name),
    );
    const leader = sorted[0];
    if (leader === undefined || leader.votes <= 0) continue;
    // Refuse ties or write-in leads (named or aggregate write-ins).
    const second = sorted[1];
    if (second !== undefined && second.votes === leader.votes) continue;
    if (tally.writeInTotal >= leader.votes) continue;
    if (WRITEIN_NAME_RE.test(leader.name) || leader.writeIn) continue;
    if (
      isBlockedJudgeText(leader.name) ||
      looksPersonal(leader.name) ||
      CONTACT_RE.test(leader.name)
    ) {
      continue;
    }

    const totalVotes = tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    winners.push({
      officeTitle: parsedTitle.officeTitle,
      seatNumber: parsedTitle.seatNumber,
      seatLabel: parsedTitle.seatNumber === null ? null : `Seat ${String(parsedTitle.seatNumber)}`,
      winnerName: words(leader.name),
      votes: leader.votes,
      totalVotes,
      electionDate: input.electionDate,
      electionYear,
      termStart,
      termEnd,
      sourceUrl,
    });
  }

  return winners.sort((a, b) => {
    const byOffice = byteOrder(a.officeTitle, b.officeTitle);
    if (byOffice !== 0) return byOffice;
    return (a.seatNumber ?? 0) - (b.seatNumber ?? 0);
  });
}

function judgePersonKey(rawName: string): string | null {
  const parsed = holderName(rawName);
  if (parsed === null) return null;
  return nameKey(parsed.first, parsed.last);
}

/**
 * Joins sitting Minnesota judges from the Campaign Finance Board official list with 2022/2024/2026
 * judicial ballot winners by court and full name:
 * - Joined judge: receives seat number, last vote total, and exact term end (`2029-01-01`,
 *   `2031-01-06`, or `2033-01-03`).
 * - Listed judge without a ballot match (appointed): stays seated with `seatNumber: null` and
 *   `termEnd: null`.
 * - 2026 ballot winner: on or after `2027-01-04`, replaces any lagging CFB incumbent for that
 *   seat; before `2027-01-04`, a new 2026 winner is emitted as `status: 'elect'` with
 *   `takesOfficeOn: '2027-01-04'`.
 * - Never includes any personal contact info.
 */
export function joinMnJudgesWithBallots(input: {
  readonly cfbRows: readonly DirectoryRow[];
  readonly ballotFiles: readonly {
    readonly electionDate: string;
    readonly fileKind: MnJudicialBallotFileKind;
    readonly winners: readonly MnJudicialBallotWinner[];
  }[];
  readonly today: string;
}): readonly MnJoinedJudge[] {
  // Enforce single-file-per-election-date invariant (never combine allracesbycounty + judicialdst).
  const kindsByDate = new Map<string, MnJudicialBallotFileKind[]>();
  for (const file of input.ballotFiles) {
    const list = kindsByDate.get(file.electionDate) ?? [];
    list.push(file.fileKind);
    kindsByDate.set(file.electionDate, list);
  }
  for (const kinds of kindsByDate.values()) {
    assertSingleMnJudicialSource(kinds);
  }

  const allBallots = input.ballotFiles.flatMap((file) => file.winners);

  // Latest ballot per (court, seat) and latest ballot per (court, personKey).
  const latestBySeat = new Map<string, MnJudicialBallotWinner>();
  const latestByPerson = new Map<string, MnJudicialBallotWinner>();

  for (const winner of allBallots) {
    if (winner.electionDate > input.today) continue;
    const seatKey =
      winner.seatNumber === null
        ? `${winner.officeTitle}|single`
        : `${winner.officeTitle}|seat:${String(winner.seatNumber)}`;
    const prevSeat = latestBySeat.get(seatKey);
    if (prevSeat === undefined || winner.electionDate > prevSeat.electionDate) {
      latestBySeat.set(seatKey, winner);
    }

    const pKey = judgePersonKey(winner.winnerName);
    if (pKey !== null) {
      const personLookup = `${winner.officeTitle}|${pKey}`;
      const prevPerson = latestByPerson.get(personLookup);
      if (prevPerson === undefined || winner.electionDate > prevPerson.electionDate) {
        latestByPerson.set(personLookup, winner);
      }
    }
  }

  // Track seats whose 2026 winner took office on or after 2027-01-04 so a lagging CFB incumbent
  // from an earlier election in that exact seat is replaced cleanly.
  const replaced2026Seats = new Map<string, MnJudicialBallotWinner>();
  for (const [seatKey, winner] of latestBySeat.entries()) {
    if (winner.electionYear === 2026 && input.today >= winner.termStart) {
      replaced2026Seats.set(seatKey, winner);
    }
  }

  const joined: MnJoinedJudge[] = [];
  const emittedPersons = new Set<string>();

  for (const row of input.cfbRows) {
    if (row.unit.kind !== null || row.officeTitle === null || row.holder === null) continue;
    if (looksPersonal(row.holder.full) || CONTACT_RE.test(row.holder.full)) continue;
    const pKey = nameKey(row.holder.first, row.holder.last);
    if (pKey === null) continue;

    const personLookup = `${row.officeTitle}|${pKey}`;
    const matchedBallot = latestByPerson.get(personLookup);

    if (matchedBallot !== undefined) {
      // If a newer 2026 winner already took office for this seat, skip the displaced CFB incumbent.
      const seatKey =
        matchedBallot.seatNumber === null
          ? `${matchedBallot.officeTitle}|single`
          : `${matchedBallot.officeTitle}|seat:${String(matchedBallot.seatNumber)}`;
      const turnover2026 = replaced2026Seats.get(seatKey);
      if (turnover2026 !== undefined) {
        const winnerKey = judgePersonKey(turnover2026.winnerName);
        if (winnerKey !== null && winnerKey !== pKey) {
          continue;
        }
      }

      emittedPersons.add(personLookup);
      joined.push({
        officeTitle: row.officeTitle,
        holderName: row.holder.full,
        seatNumber: matchedBallot.seatNumber,
        seatLabel: matchedBallot.seatLabel,
        votes: matchedBallot.votes,
        lastElectionDate: matchedBallot.electionDate,
        termStart: matchedBallot.termStart,
        termEnd: matchedBallot.termEnd,
        status: 'seated',
        takesOfficeOn: null,
        basis: 'cfb_and_ballot',
        sourceUrl: matchedBallot.sourceUrl,
        quote: `${row.officeTitle}${matchedBallot.seatLabel ? ` (${matchedBallot.seatLabel})` : ''} | ${row.holder.full} | ${String(matchedBallot.votes)} votes`,
      });
    } else {
      // Appointed judge listed on CFB without a ballot appearance: no seat number, no term end.
      emittedPersons.add(personLookup);
      joined.push({
        officeTitle: row.officeTitle,
        holderName: row.holder.full,
        seatNumber: null,
        seatLabel: null,
        votes: null,
        lastElectionDate: null,
        termStart: null,
        termEnd: null,
        status: 'seated',
        takesOfficeOn: null,
        basis: 'cfb_appointed_only',
        sourceUrl: row.sourceUrl,
        quote: `${row.officeTitle} | ${row.holder.full}`,
      });
    }
  }

  // Add 2026 ballot winners not yet on the lagging CFB list:
  // seated from `2027-01-04`, or `elect` before `2027-01-04`.
  for (const winner of latestBySeat.values()) {
    if (winner.electionYear !== 2026) continue;
    const pKey = judgePersonKey(winner.winnerName);
    if (pKey === null) continue;
    const personLookup = `${winner.officeTitle}|${pKey}`;
    if (emittedPersons.has(personLookup)) continue;
    emittedPersons.add(personLookup);

    const seated = input.today >= winner.termStart;
    joined.push({
      officeTitle: winner.officeTitle,
      holderName: winner.winnerName,
      seatNumber: winner.seatNumber,
      seatLabel: winner.seatLabel,
      votes: winner.votes,
      lastElectionDate: winner.electionDate,
      termStart: winner.termStart,
      termEnd: winner.termEnd,
      status: seated ? 'seated' : 'elect',
      takesOfficeOn: seated ? null : winner.termStart,
      basis: 'ballot_2026_turnover',
      sourceUrl: winner.sourceUrl,
      quote: `${winner.officeTitle}${winner.seatLabel ? ` (${winner.seatLabel})` : ''} | ${winner.winnerName} | ${String(winner.votes)} votes`,
    });
  }

  return joined.sort((a, b) => {
    const byOffice = byteOrder(a.officeTitle, b.officeTitle);
    if (byOffice !== 0) return byOffice;
    return byteOrder(a.holderName, b.holderName);
  });
}

const MAX_BALLOT_BYTES = 8 * 1024 * 1024;

export type MnFetchedBallotFile = {
  readonly electionDate: string;
  readonly fileKind: MnJudicialBallotFileKind;
  readonly winners: readonly MnJudicialBallotWinner[];
};

/**
 * Fetches the disjoint Minnesota Secretary of State district (`judicialdst.txt`) and statewide
 * (`judicial.txt`) ballot result files for 2022, 2024, and 2026 (strictly never combining
 * `allracesbycounty.txt`) to enrich sitting CFB judges with seat numbers and six-year term ends.
 */
export async function readMnJudicialBallotFiles(ctx: RunContext): Promise<{
  readonly files: readonly MnFetchedBallotFile[];
  readonly pagesRead: number;
  readonly failed: readonly string[];
}> {
  const files: MnFetchedBallotFile[] = [];
  const failed: string[] = [];
  let pagesRead = 0;

  for (const year of [2022, 2024, 2026] as const) {
    const electionDate = MN_JUDICIAL_BALLOT_DATES[year];
    if (electionDate === undefined || electionDate > ctx.today) continue;

    const specs: readonly {
      readonly fileKind: 'judicialdst' | 'judicial';
      readonly url: string;
    }[] = [
      { fileKind: 'judicialdst', url: MN_JUDICIAL_BALLOT_URLS[year] ?? '' },
      { fileKind: 'judicial', url: MN_STATEWIDE_JUDICIAL_BALLOT_URLS[year] ?? '' },
    ];

    for (const spec of specs) {
      if (spec.url === '') continue;
      const res = await fetchBody(ctx, spec.url, {
        class: 'adapter',
        maxBytes: MAX_BALLOT_BYTES,
        state: 'MN',
      });
      if (res.kind !== 'ok') {
        failed.push(spec.url);
        continue;
      }
      pagesRead += 1;
      const content = new TextDecoder('utf-8').decode(res.bytes);
      const winners = parseMnJudicialBallotFile({
        content,
        electionDate,
        fileKind: spec.fileKind,
        sourceUrl: spec.url,
      });
      if (winners.length > 0) {
        files.push({ electionDate, fileKind: spec.fileKind, winners });
      }
    }
  }

  return { files, pagesRead, failed };
}

function mnCourtBodyName(officeTitle: string): string {
  if (/Supreme\s+Court/iu.test(officeTitle)) return 'Minnesota Supreme Court';
  if (/Court\s+of\s+Appeals/iu.test(officeTitle)) return 'Minnesota Court of Appeals';
  const dist = /Judge\s+of\s+the\s+District\s+Court,\s+([A-Za-z]+)\s+Judicial\s+District/iu.exec(
    officeTitle,
  );
  if (dist?.[1]) return `${dist[1]} Judicial District Court`;
  return officeTitle;
}

/** Converts joined sitting Minnesota judges into `DirectoryRow` records with seat & term end. */
export function mnJoinedJudgesToDirectoryRows(
  joined: readonly MnJoinedJudge[],
  directory: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  for (const judge of joined) {
    if (judge.status !== 'seated') continue;
    const parsedHolder = holderName(judge.holderName);
    if (parsedHolder === null) continue;
    rows.push(
      directoryRow({
        directory,
        unit: { state: 'MN', name: 'Minnesota', kind: null, county: null },
        officeTitle: judge.officeTitle,
        bodyName: mnCourtBodyName(judge.officeTitle),
        seat: judge.seatLabel,
        holder: parsedHolder,
        termStart: judge.termStart,
        termEnd: judge.termEnd,
        termYears: 6,
        selection: 'elected',
        sourceUrl: judge.sourceUrl,
        quote: judge.quote,
        readOn,
      }),
    );
  }
  return rows;
}
