// Shared helpers for non-Clarity official county election summary reports and
// statutory party committee rosters (ES&S official PDF summaries, plain-text
// official canvasses, and county clerk roster PDFs).
// Reads only contest labels, candidate ballot names, vote-for seat counts, and
// vote totals; drops any contact fields before emitting rows.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const PARTY_SEP = ' … ';
const MAX_DOC_BYTES = 8_000_000;

const NON_INCUMBENT =
  /\b(?:no candidates?|no petition|vacan\w*|unfilled|none|open|pending|deceased|resigned|write[- ]?in|not assigned|cast votes|undervotes|overvotes|over votes|under votes|invalid votes|ballots cast|registered voters|turnout|totals?|times cast|unresolved|withdrawn|contest totals|precincts reporting)\b/iu;

const SUFFIX_CANON: Readonly<Record<string, string>> = {
  'JR.': 'Jr.',
  JR: 'Jr.',
  'SR.': 'Sr.',
  SR: 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
  VI: 'VI',
};

const NAME_PARTICLES = new Set([
  'da',
  'das',
  'de',
  'del',
  'della',
  'der',
  'di',
  'dos',
  'du',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
]);

const PLACE_ABBREV: Readonly<Record<string, string>> = {
  PCT: 'Pct',
  'PCT.': 'Pct',
  TWP: 'Twp',
  'TWP.': 'Twp',
  TWSP: 'Twp',
  'TWSP.': 'Twp',
  BOR: 'Boro',
  'BOR.': 'Boro',
  BORO: 'Boro',
  'ST.': 'St.',
  'MT.': 'Mt.',
  'P.': 'Pct',
  'W.': 'Ward',
  DIST: 'Dist',
  'DIST.': 'Dist',
  WD: 'Ward',
  'WD.': 'Ward',
  N: 'N',
  S: 'S',
  E: 'E',
  W: 'W',
  NE: 'NE',
  NW: 'NW',
  SE: 'SE',
  SW: 'SW',
};

export function validIsoDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function parseUsDate(raw: string): string | null {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return validIsoDay(iso) ? iso : null;
}

export function parseShortUsDate(raw: string): string | null {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `20${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return validIsoDay(iso) ? iso : null;
}

function titleCaseWord(token: string, isFirst: boolean): string {
  const leadQuote = /^["'(]/u.exec(token)?.[0] ?? '';
  const withoutLead = leadQuote ? token.slice(leadQuote.length) : token;
  const trailPunct = /["'),]+$/u.exec(withoutLead)?.[0] ?? '';
  const core = trailPunct ? withoutLead.slice(0, -trailPunct.length) : withoutLead;
  if (!core) return token;
  const upper = core.toUpperCase();
  const suffix = SUFFIX_CANON[upper];
  if (suffix !== undefined) return leadQuote + suffix + trailPunct;
  if (/^[A-Z]\.?$/u.test(core)) return leadQuote + upper + trailPunct;
  if (/^MC[A-Z]{2,}$/u.test(upper)) {
    return leadQuote + 'Mc' + upper.slice(2, 3) + upper.slice(3).toLowerCase() + trailPunct;
  }
  const lower = core.toLowerCase();
  if (!isFirst && !leadQuote && NAME_PARTICLES.has(lower)) return lower + trailPunct;
  const normalized = core
    .split('-')
    .map((part) =>
      part
        .split("'")
        .map((sub) => (sub ? sub.slice(0, 1).toUpperCase() + sub.slice(1).toLowerCase() : ''))
        .join("'"),
    )
    .join('-');
  return leadQuote + normalized + trailPunct;
}

function normalizeMixedPrefix(token: string): string {
  const trailComma = token.endsWith(',') ? ',' : '';
  const core = trailComma ? token.slice(0, -1) : token;
  const m = /^(Mc|De|La|Le|Di|Da|Du|Van|Von)([A-Z]{2,})$/u.exec(core);
  if (m?.[1] && m[2]) {
    return m[1] + m[2].slice(0, 1) + m[2].slice(1).toLowerCase() + trailComma;
  }
  return token;
}

function normalizePersonText(raw: string): string {
  const base = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replaceAll('\u200b', '')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/^(?:Hon\.?|Honorable|Dr\.?|Rev\.?|Mr\.?|Ms\.?|Mrs\.?|Mx\.?)\s+/iu, '')
      .replace(/\s*\(W\)\s*$/iu, '')
      .replace(/\s*\*\s*$/u, ''),
  );
  if (!base) return '';
  const letters = base.replace(/[^\p{L}]/gu, '');
  const upperLetters = base.replace(/[^\p{Lu}]/gu, '');
  const isMostlyUpper =
    letters.length > 0 &&
    (base === base.toUpperCase() || upperLetters.length / letters.length >= 0.85);
  return base
    .split(' ')
    .map((tok, idx) => {
      const fixedPrefix = normalizeMixedPrefix(tok);
      if (fixedPrefix !== tok) return fixedPrefix;
      const core = tok.endsWith(',') ? tok.slice(0, -1) : tok;
      if (isMostlyUpper) {
        if (/^[A-Z][a-z]+[A-Z][a-z]+/u.test(core)) return tok;
        return titleCaseWord(tok, idx === 0);
      }
      if (/^[A-Z]{3,}(?:[-'][A-Z]{2,})*$/u.test(core) && !SUFFIX_CANON[core]) {
        return titleCaseWord(tok, idx === 0);
      }
      return tok;
    })
    .join(' ');
}

function tryHolder(cleaned: string): HolderName | null {
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  if (/@|https?:\/\/|www\.|\d{3}[-.)\s]\d{3}/iu.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

export function cleanPartyHolder(raw: string): HolderName | null {
  const normalized = normalizePersonText(raw);
  const direct = tryHolder(normalized);
  if (direct) return direct;
  const withoutNick = words(
    normalized
      .replace(/\s+"[^"]{1,30}"\s+/gu, ' ')
      .replace(/\s+'[^']{1,30}'\s+/gu, ' ')
      .replace(/\s+\([^)]{1,30}\)\s+/gu, ' '),
  );
  if (withoutNick !== normalized) {
    const stripped = tryHolder(withoutNick);
    if (stripped) return stripped;
  }
  const withoutSuffixComma = words(
    withoutNick.replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu, ' $1'),
  );
  if (withoutSuffixComma !== withoutNick) {
    return tryHolder(withoutSuffixComma);
  }
  return null;
}

export function partyPersonId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function titleCasePlace(raw: string): string {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/\s*,\s*/gu, ', '));
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((tok, idx) => {
      const trailComma = tok.endsWith(',') ? ',' : '';
      const core = trailComma ? tok.slice(0, -1) : tok;
      const upper = core.toUpperCase();
      const abbr = PLACE_ABBREV[upper];
      if (abbr !== undefined) return abbr + trailComma;
      if (/^[WD]\d+[A-Z]?$/iu.test(core)) return upper + trailComma;
      if (/^\d+[A-Z]?$/iu.test(core) || /^\d+-\d+$/u.test(core)) return upper + trailComma;
      if (/^(?:I|II|III|IV|V|VI|VII|VIII|IX|X)$/u.test(upper)) return upper + trailComma;
      if (idx > 0 && /^(?:of|and|the|at|in)$/iu.test(core)) return core.toLowerCase() + trailComma;
      return titleCaseWord(core, idx === 0) + trailComma;
    })
    .join(' ');
}

export type CandidateTally = {
  readonly holder: HolderName;
  readonly votes: number;
  readonly rawName: string;
};

export function pickDeterministicWinners(
  candidates: readonly CandidateTally[],
  seats: number,
  writeInCeiling = 0,
): CandidateTally[] {
  if (seats <= 0) return [];
  const positive = candidates.filter((c) => c.votes > 0);
  if (!positive.length) return [];
  const sorted = [...positive].sort((a, b) => b.votes - a.votes);
  const cutoffVotes = sorted.length > seats ? (sorted[seats]?.votes ?? 0) : 0;
  return sorted
    .slice(0, seats)
    .filter((c) => c.votes > cutoffVotes && (writeInCeiling <= 0 || c.votes > writeInCeiling));
}

export function finalizePartyRead(
  key: string,
  sourceUrl: string,
  candidates: readonly DirectoryRow[],
  vacant = 0,
): DirectoryRead {
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return { kind: 'format', directory: key, url: sourceUrl };
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, vacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function pdfPagesToLines(pages: readonly (readonly PdfItem[])[]): string[] {
  const lines: string[] = [];
  for (const pg of pages) {
    const byY = new Map<number, PdfItem[]>();
    for (const it of pg) {
      const yk = Math.round(it.y / 3) * 3;
      const bucket = byY.get(yk);
      if (bucket) bucket.push(it);
      else byY.set(yk, [it]);
    }
    for (const yk of [...byY.keys()].sort((a, b) => b - a)) {
      const row = byY.get(yk);
      if (!row) continue;
      const joined = words(
        row
          .sort((a, b) => a.x - b.x)
          .map((item) => item.str)
          .join(' '),
      );
      if (joined) lines.push(joined);
    }
  }
  return lines;
}

export async function streamDocumentBytes(
  ctx: RunContext,
  key: string,
  state: string,
  url: string,
  maxBytes = MAX_DOC_BYTES,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const res = await ctx.fetcher.stream(
    { url, class: 'adapter', state, transientStream: true, maxBytes },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        total += part.byteLength;
        if (total > maxBytes) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    return { ok: false, read: readFailure(key, failureOf(url, res)) };
  }
  if (res.aborted || res.status !== 200) {
    return { ok: false, read: { kind: 'fetch_error', directory: key, url } };
  }
  return { ok: true, bytes: Uint8Array.from(Buffer.concat(chunks)) };
}

export async function fetchPdfPages(
  ctx: RunContext,
  key: string,
  state: string,
  url: string,
  maxBytes = MAX_DOC_BYTES,
): Promise<
  | { readonly ok: true; readonly pages: readonly (readonly PdfItem[])[] }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const streamed = await streamDocumentBytes(ctx, key, state, url, maxBytes);
  if (!streamed.ok) return streamed;
  try {
    const pages = await pdfItems(streamed.bytes);
    if (!pages.length) return { ok: false, read: { kind: 'format', directory: key, url } };
    return { ok: true, pages };
  } catch {
    return { ok: false, read: { kind: 'format', directory: key, url } };
  }
}

export type EssContest = {
  readonly title: string;
  readonly voteFor: number;
  readonly candidates: readonly { readonly name: string; readonly totalVotes: number }[];
  readonly writeInCeiling: number;
};

const ESS_CHROME =
  /^(?:Summary Results Report|Election Summary\s*-|OFFICIAL RESULTS|UNOFFICIAL RESULTS|STATISTICS|Statistics|TOTAL\b|Election\b|Day\b|Mail\b|Provisional\b|Absentee\b|Counting\b|Early\b|Voting\b|Board\b|N DAY\b|Registered Voters|Ballots Cast|Voter Turnout|Precincts\b|Overvotes\b|Undervotes\b|Contest Totals|Total Votes Cast|Page \d+ of \d+)/iu;

function parseCount(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

/**
 * Parses standard ES&S "Summary Results Report OFFICIAL RESULTS" line arrays
 * into structured contests. Uses `Write-In Totals` (or the sum of individual
 * write-in lines plus `Not Assigned`) as a conservative upper bound so emitted
 * ballot candidates strictly outvote every possible write-in.
 */
export function parseEssSummaryLines(lines: readonly string[]): {
  readonly official: boolean;
  readonly asOf: string | null;
  readonly contests: readonly EssContest[];
} {
  const official =
    lines.some((l) => /\bOFFICIAL RESULTS\b/u.test(l)) &&
    !lines.some((l) => /\bUNOFFICIAL RESULTS\b/u.test(l));

  let asOf: string | null = null;
  for (const l of lines) {
    if (/Election Summary\s*-/iu.test(l)) {
      const parsed = parseUsDate(l);
      if (parsed) {
        asOf = parsed;
        break;
      }
    }
  }

  const contests: EssContest[] = [];
  let i = 0;
  while (i < lines.length) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(lines[i] ?? '');
    if (!vf?.[1] || i === 0) {
      i++;
      continue;
    }
    const title = words(lines[i - 1] ?? '');
    const voteFor = Number(vf[1]);
    if (!title || ESS_CHROME.test(title) || voteFor <= 0) {
      i++;
      continue;
    }

    const candidates: { readonly name: string; readonly totalVotes: number }[] = [];
    let writeInTotals = 0;
    let writeInSubSum = 0;
    let j = i + 1;

    while (j < lines.length) {
      const next = lines[j] ?? '';
      // Next contest starts when the following line is `Vote For N`.
      if (j + 1 < lines.length && /^Vote For\s+\d+$/iu.test(lines[j + 1] ?? '')) {
        break;
      }
      if (/^Vote For\s+\d+$/iu.test(next)) break;
      if (ESS_CHROME.test(next) || /^(?:202\d\b|May 19, 2026|August 4, 2026)/iu.test(next)) {
        j++;
        continue;
      }

      const rowMatch = /^(.+?)\s+(\d[\d,]*)(?:\s+\d[\d,]*){1,5}$/u.exec(next);
      if (rowMatch?.[1] && rowMatch[2]) {
        const label = words(rowMatch[1]);
        const totalVotes = parseCount(rowMatch[2]);
        if (/^Write-In Totals$/iu.test(label)) {
          writeInTotals = Math.max(writeInTotals, totalVotes);
        } else if (/^Write-In\s*:/iu.test(label) || /^Not Assigned$/iu.test(label)) {
          writeInSubSum += totalVotes;
        } else if (!/^Total Votes/iu.test(label) && !/^(?:Over|Under)votes/iu.test(label)) {
          candidates.push({ name: label, totalVotes });
        }
      }
      j++;
    }

    contests.push({
      title,
      voteFor,
      candidates,
      writeInCeiling: Math.max(writeInTotals, writeInSubSum),
    });
    i = j;
  }

  return { official, asOf, contests };
}
