// Pennsylvania county election board (Judges and Inspectors of Election) and local municipal
// write-in acceptance parser enforcing strict acceptance verification.
//
// Critical verification guards:
// 1. County official winner lists (e.g. Dauphin County) mark each write-in winner as `accepted`
//    or `declined`. ONLY regular ballot winners and write-in winners explicitly marked `accepted`
//    may be seated (`publishedAsHolder: true`).
// 2. Every `declined` write-in winner (whether Judge of Election, Majority/Minority Inspector,
//    Auditor, Tax Collector, or Council Member) is strictly excluded and represented as open/vacant
//    with `holder: null` — NEVER loaded as a sitting official.
// 3. Counties whose write-in list omits acceptance status (e.g. Bucks County) are held as
//    unconfirmed (`publishedAsHolder: false`, `acceptance: 'unknown'`).
// 4. Northumberland County write-in winner sheets contain both `Inspector` and the misprint
//    `Insepctor`; both spellings are matched cleanly (`(?:Inspectors?|Insepctors?)`), and any seat
//    where the county summary and write-in sheet name two different people (e.g. Little Mahanoy
//    Judge of Election) is held (`conflict: true`, `holder: null`).
// 5. Home addresses printed in county lists are stripped immediately on parse and never stored.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { cleanRows, directoryRow, holderName, words } from './types.ts';
import type { DirectoryRow, HolderName } from './types.ts';

export const PA_ELECTION_BOARD_SOURCE_ID = 'pa-county-election-boards' as const;

export type PaWriteInAcceptance =
  'ballot_winner' | 'accepted' | 'declined' | 'unknown' | 'no_winner';

export type PaElectionBoardRole =
  | 'Judge of Election'
  | 'Majority Inspector'
  | 'Minority Inspector'
  | 'Auditor'
  | 'Tax Collector'
  | 'Council Member';

export type PaAcceptanceRow = {
  readonly county: string;
  readonly precinct: string;
  readonly role: PaElectionBoardRole;
  readonly holder: HolderName | null;
  readonly acceptance: PaWriteInAcceptance;
  readonly publishedAsHolder: boolean;
  readonly vacant: boolean;
  readonly termEnd: string;
  readonly quote: string;
};

export type PaAcceptanceParseResult = {
  readonly county: string;
  readonly rows: readonly PaAcceptanceRow[];
  readonly seatedBallotWinners: number;
  readonly seatedAcceptedWriteIns: number;
  readonly excludedDeclinedWriteIns: number;
  readonly heldUnknownAcceptance: number;
  readonly noWinnerCount: number;
};

export type PaNorthumberlandWriteInRow = {
  readonly precinct: string;
  readonly role: 'Judge of Election' | 'Inspector of Election';
  readonly holder: HolderName;
  readonly votes: number;
};

export type PaSeatConflictResolution = {
  readonly precinct: string;
  readonly role: string;
  readonly holder: HolderName | null;
  readonly conflict: boolean;
  readonly publishedAsHolder: boolean;
};

const ROLE_PATTERNS: readonly { readonly re: RegExp; readonly role: PaElectionBoardRole }[] = [
  { re: /\bjudge\s+of\s+election\b/i, role: 'Judge of Election' },
  {
    re: /\bmajority\s+(?:inspector|insepctor)(?:\s+of\s+election)?\b/i,
    role: 'Majority Inspector',
  },
  {
    re: /\bminority\s+(?:inspector|insepctor)(?:\s+of\s+election)?\b/i,
    role: 'Minority Inspector',
  },
  { re: /\bauditor\b/i, role: 'Auditor' },
  { re: /\btax\s+collector\b/i, role: 'Tax Collector' },
  { re: /\b(?:borough\s+|city\s+)?council(?:\s+member)?\b/i, role: 'Council Member' },
];

const ADDRESS_TAIL_RE =
  /\s+\d{1,6}\s+[A-Za-z0-9.'-]+\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Way|Cir(?:cle)?|Pl(?:ace)?|Pike|Hwy|Rte|Route|Trl|Trail|Terr?(?:ace)?|Pkwy)\b.*$/i;

function stripHomeAddress(raw: string): string {
  return words(raw.replace(ADDRESS_TAIL_RE, '').replace(/,\s*PA\s+\d{5}(?:-\d{4})?$/i, ''));
}

function classifyRole(raw: string): PaElectionBoardRole | null {
  for (const { re, role } of ROLE_PATTERNS) {
    if (re.test(raw)) return role;
  }
  return null;
}

function classifyAcceptance(rawStatus: string, isWriteIn: boolean): PaWriteInAcceptance {
  const norm = words(rawStatus).toLowerCase();
  if (/\bno\s+winner\b|\bnone\b|\bvacant\b/.test(norm)) return 'no_winner';
  if (/\bdeclined\b|\brefused\b|\bnot\s+accepted\b/.test(norm)) return 'declined';
  if (/\baccepted\b/.test(norm)) return 'accepted';
  if (/\bno\s+mark\b|\bon\s+the\s+ballot\b|\bballot\b/.test(norm)) return 'ballot_winner';
  return isWriteIn ? 'unknown' : 'ballot_winner';
}

export type PaCountyWinnerInputRow = {
  readonly precinct: string;
  readonly roleText: string;
  readonly winnerName: string | null;
  readonly statusText: string;
  readonly isWriteIn?: boolean;
};

/**
 * Filters and normalizes Pennsylvania county official winner rows (e.g. Dauphin County acceptance
 * table and Bucks County write-in list), enforcing the strict accepted-only rule:
 * - Ballot winners -> seated (`publishedAsHolder: true`)
 * - Write-in winners marked `accepted` -> seated (`publishedAsHolder: true`)
 * - Write-in winners marked `declined` -> excluded and marked vacant (`holder: null`, `vacant: true`)
 * - Write-in winners with unknown acceptance -> held (`publishedAsHolder: false`)
 * - All home addresses stripped before name parsing or quote formatting.
 */
export function parsePaCountyAcceptanceRows(
  county: string,
  inputs: readonly PaCountyWinnerInputRow[],
  opts: { readonly termEnd?: string } = {},
): PaAcceptanceParseResult {
  const termEnd = opts.termEnd ?? '2030-01';
  const rows: PaAcceptanceRow[] = [];
  let seatedBallotWinners = 0;
  let seatedAcceptedWriteIns = 0;
  let excludedDeclinedWriteIns = 0;
  let heldUnknownAcceptance = 0;
  let noWinnerCount = 0;

  for (const input of inputs) {
    const role = classifyRole(input.roleText);
    const precinct = words(input.precinct);
    if (role === null || precinct === '') continue;

    const acceptance = classifyAcceptance(input.statusText, input.isWriteIn ?? false);
    const cleanedName = input.winnerName !== null ? stripHomeAddress(input.winnerName) : '';
    const parsed =
      cleanedName !== '' && !looksPersonal(cleanedName) ? holderName(cleanedName) : null;

    if (acceptance === 'declined') {
      excludedDeclinedWriteIns += 1;
      rows.push({
        county,
        precinct,
        role,
        holder: null,
        acceptance: 'declined',
        publishedAsHolder: false,
        vacant: true,
        termEnd,
        quote: `${county} | ${precinct} | ${role} | open (write-in declined)`,
      });
      continue;
    }

    if (acceptance === 'no_winner' || parsed === null) {
      noWinnerCount += 1;
      rows.push({
        county,
        precinct,
        role,
        holder: null,
        acceptance: 'no_winner',
        publishedAsHolder: false,
        vacant: true,
        termEnd,
        quote: `${county} | ${precinct} | ${role} | no winner`,
      });
      continue;
    }

    if (acceptance === 'unknown') {
      heldUnknownAcceptance += 1;
      rows.push({
        county,
        precinct,
        role,
        holder: parsed,
        acceptance: 'unknown',
        publishedAsHolder: false,
        vacant: false,
        termEnd,
        quote: `${county} | ${precinct} | ${role} | ${parsed.full} (elected, acceptance not confirmed)`,
      });
      continue;
    }

    if (acceptance === 'accepted') {
      seatedAcceptedWriteIns += 1;
    } else {
      seatedBallotWinners += 1;
    }

    rows.push({
      county,
      precinct,
      role,
      holder: parsed,
      acceptance,
      publishedAsHolder: true,
      vacant: false,
      termEnd,
      quote: `${county} | ${precinct} | ${role} | ${parsed.full}`,
    });
  }

  return {
    county,
    rows,
    seatedBallotWinners,
    seatedAcceptedWriteIns,
    excludedDeclinedWriteIns,
    heldUnknownAcceptance,
    noWinnerCount,
  };
}

const NORTHUMBERLAND_CONTEST_RE =
  /^(Judge\s+of\s+Election|(?:Inspectors?|Insepctors?)\s+of\s+Election)\s*[-–—:]\s*(.+)$/i;
const NORTHUMBERLAND_WINNER_RE = /^([A-Za-z][A-Za-z .'-]+?)\s+(\d{1,5})\s*(?:votes?)?$/i;

/**
 * Parses Northumberland County write-in winner lines, matching BOTH the correct spelling
 * `Inspector(s)` and the published sheet misprint `Insepctor(s)` (`(?:Inspectors?|Insepctors?)`).
 */
export function parseNorthumberlandWriteInWinnersLines(
  lines: readonly string[],
): readonly PaNorthumberlandWriteInRow[] {
  const out: PaNorthumberlandWriteInRow[] = [];
  let current: {
    role: 'Judge of Election' | 'Inspector of Election';
    precinct: string;
  } | null = null;

  for (const raw of lines) {
    const line = words(raw);
    if (line === '') continue;

    const heading = NORTHUMBERLAND_CONTEST_RE.exec(line);
    if (heading?.[1] && heading[2]) {
      const role = /^judge/i.test(heading[1]) ? 'Judge of Election' : 'Inspector of Election';
      current = { role, precinct: words(heading[2]) };
      continue;
    }

    if (current === null) continue;
    const winner = NORTHUMBERLAND_WINNER_RE.exec(line);
    if (!winner?.[1] || !winner[2]) continue;

    const cleanedName = stripHomeAddress(winner[1]);
    if (cleanedName === '' || looksPersonal(cleanedName)) continue;
    const parsed = holderName(cleanedName);
    const votes = Number(winner[2]);
    if (parsed === null || !Number.isSafeInteger(votes) || votes < 2) continue;

    out.push({
      precinct: current.precinct,
      role: current.role,
      holder: parsed,
      votes,
    });
  }

  return out;
}

/**
 * Reconciles a summary-sheet winner against a write-in-sheet winner for the same precinct seat.
 * Holds the seat (`conflict: true`, `holder: null`) whenever the two official sheets name
 * different people (e.g. Little Mahanoy Judge of Election).
 */
export function reconcilePaSummaryAndWriteInWinner(
  precinct: string,
  role: string,
  summaryWinner: string | null,
  writeInWinner: string | null,
): PaSeatConflictResolution {
  const sHolder = summaryWinner !== null ? holderName(stripHomeAddress(summaryWinner)) : null;
  const wHolder = writeInWinner !== null ? holderName(stripHomeAddress(writeInWinner)) : null;

  if (sHolder !== null && wHolder !== null) {
    if (nameKey(sHolder.first, sHolder.last) !== nameKey(wHolder.first, wHolder.last)) {
      return {
        precinct,
        role,
        holder: null,
        conflict: true,
        publishedAsHolder: false,
      };
    }
    return {
      precinct,
      role,
      holder: sHolder,
      conflict: false,
      publishedAsHolder: true,
    };
  }

  const chosen = sHolder ?? wHolder;
  return {
    precinct,
    role,
    holder: chosen,
    conflict: false,
    publishedAsHolder: chosen !== null,
  };
}

/** Emits clean DirectoryRows ONLY for accepted / ballot-won PA election board seats. */
export function toPaAcceptedDirectoryRows(
  parsed: PaAcceptanceParseResult,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = parsed.rows
    .filter((row) => row.publishedAsHolder && row.holder !== null)
    .map((row) =>
      directoryRow({
        directory: 'pa-county-election-boards',
        unit: {
          state: 'PA',
          name: row.precinct,
          kind: 'township',
          county: `${parsed.county} County`,
        },
        officeTitle: row.role,
        bodyName: `${row.precinct} Election Board`,
        seat: row.precinct,
        holder: row.holder,
        selection: 'elected',
        termEnd: row.termEnd,
        sourceUrl: opts.sourceUrl,
        quote: row.quote,
        readOn: opts.readOn,
      }),
    );

  return cleanRows(rows).rows;
}
