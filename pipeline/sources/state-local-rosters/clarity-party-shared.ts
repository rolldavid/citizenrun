// Shared helpers for county-level party-office rosters extracted from certified
// Clarity election-night reporting archives (results.enr.clarityelections.com).
// Reads only contest labels, candidate ballot names, party codes, vote-for seat
// counts, and vote totals; zero personal contact fields exist in these archives.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { parseXml } from '../../lib/xml.ts';
import { decodeText, withZip } from '../state-results/read.ts';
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

export const CLARITY_HOST = 'results.enr.clarityelections.com';
export const CLARITY_SEP = ' … ';
const MAX_VER_BYTES = 2_048;
const MAX_ZIP_BYTES = 5_000_000;

const NON_INCUMBENT =
  /\b(?:no candidates?|no petition|vacan\w*|unfilled|none|open|pending|deceased|resigned|write[- ]?in|cast votes|undervotes|overvotes|invalid votes|ballots cast|registered voters|turnout|totals?|times cast|unresolved|withdrawn|contest totals|precincts reporting)\b/iu;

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

export function parseClarityUsDate(raw: string): string | null {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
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
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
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
      // Also normalize standalone ALL-CAPS surname tokens (e.g. "T. Carl HEMPLE, Sr.").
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
  // Retry once with quoted ballot nicknames (e.g. `Lauren "Laurie" Nowak` or `Leticia 'Letty' Garcia`) removed.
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
  // Retry once stripping an unquoted middle nickname token after normalizing commas around suffixes.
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

export type ClarityChoice = {
  readonly text: string;
  readonly party: string;
  readonly totalVotes: number;
};

export type ClarityContest = {
  readonly text: string;
  readonly voteFor: number;
  readonly precinctsReporting: number | null;
  readonly precinctsParticipating: number | null;
  readonly choices: readonly ClarityChoice[];
};

export type ClarityDocument = {
  readonly electionName: string;
  readonly electionDate: string | null;
  readonly asOf: string | null;
  readonly contests: readonly ClarityContest[];
};

function asRecordArray(val: unknown): readonly Record<string, unknown>[] {
  if (val === undefined || val === null) return [];
  const list = Array.isArray(val) ? val : [val];
  return list.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );
}

function asInt(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d{1,12}$/u.test(trimmed)) return null;
  return Number(trimmed);
}

export function parseClarityDetailXml(xmlText: string): ClarityDocument | null {
  let doc: unknown;
  try {
    doc = parseXml(xmlText);
  } catch {
    return null;
  }
  if (!doc || typeof doc !== 'object') return null;
  const er = (doc as Record<string, unknown>)['ElectionResult'];
  if (!er || typeof er !== 'object') return null;
  const root = er as Record<string, unknown>;
  const electionName = typeof root['ElectionName'] === 'string' ? words(root['ElectionName']) : '';
  const electionDateRaw = typeof root['ElectionDate'] === 'string' ? root['ElectionDate'] : '';
  const timestampRaw = typeof root['Timestamp'] === 'string' ? root['Timestamp'] : '';
  const electionDate = parseClarityUsDate(electionDateRaw);
  const asOf = parseClarityUsDate(timestampRaw) ?? electionDate;

  const contests: ClarityContest[] = [];
  for (const rawContest of asRecordArray(root['Contest'])) {
    const text = typeof rawContest['@_text'] === 'string' ? words(rawContest['@_text']) : '';
    if (!text) continue;
    const voteFor = asInt(rawContest['@_voteFor']) ?? 1;
    const precinctsReporting = asInt(rawContest['@_precinctsReporting']);
    const precinctsParticipating = asInt(
      rawContest['@_precinctsParticipating'] ?? rawContest['@_precinctsReported'],
    );
    const choices: ClarityChoice[] = [];
    for (const rawChoice of asRecordArray(rawContest['Choice'])) {
      const choiceText = typeof rawChoice['@_text'] === 'string' ? words(rawChoice['@_text']) : '';
      if (!choiceText) continue;
      const party =
        typeof rawChoice['@_party'] === 'string' ? words(rawChoice['@_party']).toUpperCase() : '';
      const totalVotes = asInt(rawChoice['@_totalVotes']) ?? 0;
      choices.push({ text: choiceText, party, totalVotes });
    }
    contests.push({ text, voteFor, precinctsReporting, precinctsParticipating, choices });
  }
  return { electionName, electionDate, asOf, contests };
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseClaritySummaryCsv(csvText: string): readonly ClarityContest[] | null {
  const rows = parseCsvRows(csvText);
  const header = rows[0]?.map((h) => words(h).toLowerCase());
  if (!header) return null;
  const idxContest = header.indexOf('contest name');
  const idxChoice = header.indexOf('choice name');
  const idxParty = header.indexOf('party name');
  const idxVotes = header.indexOf('total votes');
  const idxTotalDist = header.indexOf('num district total');
  const idxRptgDist = header.indexOf('num district rptg');
  if (idxContest < 0 || idxChoice < 0 || idxVotes < 0) return null;

  const grouped = new Map<
    string,
    {
      voteFor: number;
      precinctsReporting: number | null;
      precinctsParticipating: number | null;
      choices: ClarityChoice[];
    }
  >();

  for (const r of rows.slice(1)) {
    const contestRaw = words(r[idxContest] ?? '');
    const choiceText = words(r[idxChoice] ?? '');
    if (!contestRaw || !choiceText) continue;
    const vfMatch = /\(Vote For (\d+)\)/iu.exec(contestRaw);
    const voteFor = vfMatch?.[1] ? Number(vfMatch[1]) : 1;
    const party = idxParty >= 0 ? words(r[idxParty] ?? '').toUpperCase() : '';
    const totalVotes = asInt(r[idxVotes] ?? '') ?? 0;
    const precinctsParticipating = idxTotalDist >= 0 ? asInt(r[idxTotalDist] ?? '') : null;
    const precinctsReporting = idxRptgDist >= 0 ? asInt(r[idxRptgDist] ?? '') : null;

    let entry = grouped.get(contestRaw);
    if (!entry) {
      entry = { voteFor, precinctsReporting, precinctsParticipating, choices: [] };
      grouped.set(contestRaw, entry);
    }
    entry.choices.push({ text: choiceText, party, totalVotes });
  }

  return [...grouped.entries()].map(([text, data]) => ({
    text,
    voteFor: data.voteFor,
    precinctsReporting: data.precinctsReporting,
    precinctsParticipating: data.precinctsParticipating,
    choices: data.choices,
  }));
}

export type CandidateTally = {
  readonly holder: HolderName;
  readonly votes: number;
  readonly rawName: string;
};

export function pickDeterministicWinners(
  candidates: readonly CandidateTally[],
  seats: number,
  unresolvedWriteIns = 0,
): CandidateTally[] {
  if (seats <= 0) return [];
  const positive = candidates.filter((c) => c.votes > 0);
  if (!positive.length) return [];
  const sorted = [...positive].sort((a, b) => b.votes - a.votes);
  const cutoffVotes = sorted.length > seats ? (sorted[seats]?.votes ?? 0) : 0;
  return sorted
    .slice(0, seats)
    .filter(
      (c) => c.votes > cutoffVotes && (unresolvedWriteIns <= 0 || c.votes > unresolvedWriteIns),
    );
}

export function isWriteInLabel(text: string): boolean {
  return /\bwrite[- ]?in\b/iu.test(text);
}

export function isNoCandidateLabel(text: string): boolean {
  return /\b(?:no candidates?|no petition|vacan\w*|unfilled|none filed)\b/iu.test(text);
}

export function finalizeClarityRead(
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
    counts: countsOf(rows, 2, droppedContact, vacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function streamBytes(
  ctx: RunContext,
  key: string,
  state: string,
  url: string,
  maxBytes: number,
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

export async function fetchClarityArchiveText(
  ctx: RunContext,
  input: {
    readonly key: string;
    readonly state: string;
    readonly siteUrl: string;
    readonly reportFile: 'detailxml.zip' | 'summary.zip';
    readonly innerSuffix: '.xml' | '.csv';
  },
): Promise<
  | { readonly ok: true; readonly text: string; readonly archiveUrl: string }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const verUrl = `${input.siteUrl}current_ver.txt`;
  const verRes = await streamBytes(ctx, input.key, input.state, verUrl, MAX_VER_BYTES);
  if (!verRes.ok) return verRes;
  const ver = decodeText(verRes.bytes).trim();
  if (!/^\d{1,12}$/u.test(ver)) {
    return { ok: false, read: { kind: 'format', directory: input.key, url: verUrl } };
  }

  const archiveUrl = `${input.siteUrl}${ver}/reports/${input.reportFile}`;
  const zipRes = await streamBytes(ctx, input.key, input.state, archiveUrl, MAX_ZIP_BYTES);
  if (!zipRes.ok) return zipRes;

  try {
    const text = await withZip(input.key, zipRes.bytes, async (zip) => {
      const target = zip.names.find((n) => n.toLowerCase().endsWith(input.innerSuffix));
      if (!target) return null;
      return decodeText(await zip.read(target));
    });
    if (text === null) {
      return { ok: false, read: { kind: 'format', directory: input.key, url: archiveUrl } };
    }
    return { ok: true, text, archiveUrl };
  } catch {
    return { ok: false, read: { kind: 'format', directory: input.key, url: archiveUrl } };
  }
}
