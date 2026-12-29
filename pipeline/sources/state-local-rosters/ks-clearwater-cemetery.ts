// Clearwater Cemetery District (Sedgwick County, Kansas; census:148704) board election reader.
//
// Under 2026 Session Laws of Kansas, Chapter 23 (Senate Bill No. 396, effective January 1, 2026),
// the reorganized Clearwater Cemetery District board has three members: the Mayor of Clearwater
// (ex officio), the Trustee of Ninnescah Township (ex officio), and one at-large member elected
// on a nonpartisan basis at the November 2026 general election and every four years thereafter.
//
// This module parses the official Sedgwick County November 3, 2026 General Election Summary PDF
// (`Cemetery Board of Trustee Clearwater Cemetery`, Vote For 1), aggregates verified write-in
// spelling variants of the leading candidate without merging distinct individuals, and emits the
// single at-large elected trustee row effective January 11, 2027 (next election November 2030).
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { parseWrittenCalendarDate } from '../dated-papers.ts';
import { KS_CLERK_NEXT_TERM_START } from './ks-townships.ts';
import {
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const KS_CLEARWATER_CEMETERY_UNIT_KEY = 'census:148704';
export const KS_CLEARWATER_CEMETERY_STATUTE_URL =
  'https://www.sos.ks.gov/publications/sessionlaws/2026/Chapter-23-SB-396.html';
export const KS_SEDGWICK_2026_RESULTS_URL =
  'https://www.sedgwickcounty.org/media/74722/2026-general-official-results-election-summary.pdf';

/** Term start (second Monday in January 2027) and four-year term end (January 2031). */
export const KS_CLEARWATER_TERM_START = KS_CLERK_NEXT_TERM_START;
export const KS_CLEARWATER_TERM_END = '2031-01-13';

export const KS_CLEARWATER_CEMETERY: DirectorySource = {
  key: 'ks-clearwater-cemetery',
  state: 'KS',
  name: 'Clearwater Cemetery District Official Election Results (Sedgwick County)',
  publisher: 'Sedgwick County Election Office',
  url: KS_SEDGWICK_2026_RESULTS_URL,
  hosts: ['www.sedgwickcounty.org'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: KS_SEDGWICK_2026_RESULTS_URL,
    sentence:
      'Official Sedgwick County November 3, 2026 General Election Summary Results PDF; robots.txt allows /media/.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'holder', 'termStart', 'termEnd', 'asOf'],
  notes:
    'Reads the official Sedgwick County November 3, 2026 write-in contest for Clearwater Cemetery District At-Large Trustee (L. 2026, ch. 23, SB 396: 3-member board with Clearwater Mayor, Ninnescah Township Trustee, and 1 elected at-large trustee; next election November 2030).',
};

const MAX_PDF_BYTES = 10_000_000;
const CONTEST_TITLE = 'Cemetery Board of Trustee Clearwater Cemetery';
const NON_PERSON_WRITE_IN =
  /^(?:blank|"blank"|none|nobody|anyone|n\.?a\.?|not\s+assigned|the\s+kyle\s+guy|the\s+other\s+kid)$/iu;

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0] ?? 0;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min((dp[j] ?? 0) + 1, (dp[j - 1] ?? 0) + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n] ?? 0;
}

/**
 * True when `variant` is an unambiguous spelling typo of `leader` (for example `Daltn Chambers`,
 * `Dalton Chamers`, `Dalton Chember`, `Dalton Chambors`, `Dalon Chambers`, or surname-only
 * `Chambers` for `Dalton Chambers`), while strictly excluding distinct people such as
 * `Jordan Chambers` or `Chris Chambers`.
 */
export function isWriteInSpellingVariant(variant: string, leader: string): boolean {
  const vNorm = words(variant).toLowerCase();
  const lNorm = words(leader).toLowerCase();
  if (vNorm === lNorm) return true;
  const lTokens = lNorm.split(' ');
  const vTokens = vNorm.split(' ');
  const lFirst = lTokens[0] ?? '';
  const lLast = lTokens.at(-1) ?? '';
  if (lFirst === '' || lLast === '') return false;

  // Surname-only write-in matching the leader's exact surname ("Chambers").
  if (vTokens.length === 1 && vTokens[0] === lLast) return true;
  if (vTokens.length !== 2) return false;

  const vFirst = vTokens[0] ?? '';
  const vLast = vTokens[1] ?? '';
  // Both first and last names must share the initial letter and stay within small edit distance
  // so distinct people sharing a surname ("Jordan Chambers", "Chris Chambers") never merge.
  if (vFirst[0] !== lFirst[0] || vLast[0] !== lLast[0]) return false;
  const dFirst = levenshtein(vFirst, lFirst);
  const dLast = levenshtein(vLast, lLast);
  return dFirst <= 2 && dLast <= 2 && dFirst + dLast <= 3;
}

export type ClearwaterWriteInResult = {
  readonly contest: string;
  readonly winnerName: string;
  readonly exactVotes: number;
  readonly combinedVotes: number;
  readonly runnerUpVotes: number;
  readonly totalVotesCast: number;
  readonly summaryDate: string;
  readonly official: boolean;
  readonly variantCount: number;
};

function pageLines(items: readonly PdfItem[]): string[] {
  const groups = new Map<number, PdfItem[]>();
  for (const item of items) {
    const bucket = Math.round(item.y / 3) * 3;
    const list = groups.get(bucket) ?? [];
    list.push(item);
    groups.set(bucket, list);
  }
  return [...groups.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, row]) =>
      words(
        row
          .sort((a, b) => a.x - b.x)
          .map((it) => it.str)
          .join(' '),
      ),
    )
    .filter(Boolean);
}

/**
 * Parses the official Sedgwick County Election Summary PDF pages for the Clearwater Cemetery
 * District At-Large Trustee write-in contest (`Vote For 1`). Rejects unofficial reports or
 * incomplete precinct counts.
 */
export function parseClearwaterCemeteryResult(
  pages: readonly (readonly PdfItem[])[],
): ClearwaterWriteInResult | null {
  let official = false;
  let summaryDate: string | null = null;
  let voteFor: number | null = null;
  let totalVotesCast: number | null = null;
  let precinctsComplete = false;
  const writeIns: { readonly name: string; readonly votes: number }[] = [];

  for (const page of pages) {
    const lines = pageLines(page);
    const joined = lines.join('\n');
    if (!/Cemetery\s+Board\s+of\s+Trustee\s+Clearwater\s+Cemetery/iu.test(joined)) continue;
    if (/\bOFFICIAL\s+RESULTS\b/u.test(joined) && !/\bUNOFFICIAL\b/iu.test(joined)) {
      official = true;
    }
    const dateMatch = /Election\s+Summary\s*-\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(joined);
    if (dateMatch?.[1]) {
      summaryDate = parseWrittenCalendarDate(dateMatch[1]);
    }

    for (const line of lines) {
      const vf = /^Vote\s+For\s+(\d+)$/iu.exec(line);
      if (vf?.[1]) voteFor = Number(vf[1]);

      const total = /^Total\s+Votes\s+Cast\s+([\d,]+)$/iu.exec(line);
      if (total?.[1]) totalVotesCast = Number(total[1].replace(/,/gu, ''));

      const pct = /^Precincts\s+Reporting\s+(\d+)\s+of\s+(\d+)$/iu.exec(line);
      if (pct?.[1] && pct[2] && Number(pct[1]) > 0 && pct[1] === pct[2]) {
        precinctsComplete = true;
      }

      const wi = /^Write-?In:\s*(.+?)\s+([\d,]+)$/iu.exec(line);
      if (wi?.[1] && wi[2]) {
        const rawName = words(wi[1]);
        const votes = Number(wi[2].replace(/,/gu, ''));
        if (
          rawName !== '' &&
          Number.isFinite(votes) &&
          votes > 0 &&
          !NON_PERSON_WRITE_IN.test(rawName)
        ) {
          writeIns.push({ name: rawName, votes });
        }
      }
    }
  }

  if (!official || summaryDate === null || voteFor !== 1 || !precinctsComplete) return null;
  if (writeIns.length === 0 || totalVotesCast === null || totalVotesCast <= 0) return null;

  // Identify the leading valid full-name write-in candidate.
  const rankedFull = [...writeIns]
    .filter((entry) => {
      const h = holderName(entry.name);
      return h !== null && h.first !== null && h.last !== null;
    })
    .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
  const leader = rankedFull[0];
  if (!leader) return null;

  let combinedVotes = 0;
  let variantCount = 0;
  const remaining: { readonly name: string; readonly votes: number }[] = [];
  for (const entry of writeIns) {
    if (isWriteInSpellingVariant(entry.name, leader.name)) {
      combinedVotes += entry.votes;
      variantCount += 1;
    } else {
      remaining.push(entry);
    }
  }

  // Group remaining candidates by spelling variants of the strongest non-leader to verify a clear margin.
  const runnerUpBase = remaining.sort((a, b) => b.votes - a.votes)[0];
  const runnerUpVotes = runnerUpBase
    ? remaining
        .filter((e) => isWriteInSpellingVariant(e.name, runnerUpBase.name))
        .reduce((acc, e) => acc + e.votes, 0)
    : 0;

  if (combinedVotes <= runnerUpVotes || combinedVotes < 3) return null;

  return {
    contest: CONTEST_TITLE,
    winnerName: leader.name,
    exactVotes: leader.votes,
    combinedVotes,
    runnerUpVotes,
    totalVotesCast,
    summaryDate,
    official,
    variantCount,
  };
}

/** Converts a parsed Clearwater Cemetery District result into a contact-free `DirectoryRow`. */
export function clearwaterCemeteryRow(
  result: ClearwaterWriteInResult,
  readOn: string,
  today: string,
  sourceUrl: string = KS_SEDGWICK_2026_RESULTS_URL,
): DirectoryRow | null {
  if (today < KS_CLEARWATER_TERM_START || today > KS_CLEARWATER_TERM_END) return null;
  if (result.summaryDate > readOn || readOn > today) return null;
  const holder = holderName(result.winnerName);
  if (!holder?.first || !holder.last || !nameKey(holder.first, holder.last)) return null;

  const row = directoryRow({
    directory: KS_CLEARWATER_CEMETERY.key,
    unit: {
      kind: 'special_district',
      state: 'KS',
      name: 'Clearwater Cemetery District',
      county: 'Sedgwick',
    },
    holder,
    officeTitle: 'At-Large Trustee',
    termStart: KS_CLEARWATER_TERM_START,
    termEnd: KS_CLEARWATER_TERM_END,
    termYears: 4,
    bodySize: 3,
    asOf: result.summaryDate,
    readOn,
    sourceUrl,
    quote: [
      `Sedgwick County Official Results (${result.summaryDate})`,
      result.contest,
      `${holder.full} (${String(result.exactVotes)} exact, ${String(result.combinedVotes)} combined of ${String(result.totalVotesCast)} write-in votes)`,
      'L. 2026, ch. 23, § 1(b)',
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

/** Fetches and parses the official Sedgwick County November 2026 results PDF for Clearwater Cemetery District. */
export async function readKsClearwaterCemetery(
  ctx: RunContext,
  options: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const directory = KS_CLEARWATER_CEMETERY.key;
  const url = options.url ?? KS_SEDGWICK_2026_RESULTS_URL;
  if (ctx.today < KS_CLEARWATER_TERM_START || ctx.today > KS_CLEARWATER_TERM_END) {
    return {
      kind: 'ok',
      directory,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'KS',
  });
  if (body.kind !== 'ok') return readFailure(directory, body);
  try {
    const pages = await pdfItems(Buffer.from(body.bytes));
    const parsed = parseClearwaterCemeteryResult(pages);
    if (parsed === null) return { kind: 'format', directory, url };
    const row = clearwaterCemeteryRow(parsed, ctx.today, ctx.today, url);
    if (row === null) return { kind: 'format', directory, url };
    return {
      kind: 'ok',
      directory,
      rows: [row],
      counts: countsOf([row], 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  } catch {
    return { kind: 'format', directory, url };
  }
}
