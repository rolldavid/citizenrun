// New Mexico Legislature PDF roll-call parser (`nm-votes`): reads the session votes directory
// (`https://www.nmlegis.gov/Sessions/<YY>%20Regular/votes/`) and parses official House and Senate
// roll-call PDF sheets handed over as `pdfPositionedLines` (`<x>@<text>` tab-separated lines) so
// each member's `X` mark resolves accurately against the column headers and verifies stated tallies.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const NM_VOTES_PARSER_ID = 'nm-votes';
export const NM_VOTES_HOST = 'www.nmlegis.gov';

const NM_OFFICIAL_HOSTS: ReadonlySet<string> = new Set(['www.nmlegis.gov', 'nmlegis.gov']);

/** Derives New Mexico's session folder name (`2027` -> `27 Regular`, `2025S1` -> `25 Special`). */
export function nmSessionFolder(sessionId: string): string | null {
  const regular = /^20(\d{2})$/u.exec(sessionId.trim());
  if (regular?.[1] !== undefined) return `${regular[1]} Regular`;
  const special = /^20(\d{2})S(\d)$/iu.exec(sessionId.trim());
  if (special?.[1] !== undefined && special[2] !== undefined) {
    return special[2] === '1' ? `${special[1]} Special` : `${special[1]} Special${special[2]}`;
  }
  return null;
}

/** Official New Mexico session votes directory URL. */
export function nmVotesDirectoryUrl(sessionFolder: string): string {
  return `https://${NM_VOTES_HOST}/Sessions/${encodeURIComponent(sessionFolder)}/votes/`;
}

export type NmVotePdfLink = {
  readonly url: string;
  readonly fileName: string;
  readonly postedDate: string | null;
};

type PositionedToken = { readonly x: number; readonly text: string };
type ColumnSpec = { readonly x: number; readonly option: string };

const TOKEN_RE = /^(-?\d+)@(.*)$/u;
const VOTE_FILE_RE = /(?:HVOTE|SVOTE|FS\d+|FH\d+)\.PDF$/iu;
const DIR_LINE_DATE_RE = /\b(\d{1,2}\/\d{1,2}\/\d{4})\b/u;
const SHORT_TWO_DIGIT_DATE_RE = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/u;
const HOUSE_BILL_RE = /\b(HB|SB|HJR|SJR|HJM|SJM|HM|SM|HR|SR)\s*0*(\d+)\b/iu;
const SENATE_LONG_BILL_RE =
  /\b(HOUSE|SENATE)\s+(BILL|JOINT RESOLUTION|JOINT MEMORIAL|MEMORIAL|RESOLUTION)\s+0*(\d+)\b/iu;

function isOfficialNmUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && NM_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Parses an IIS votes directory listing HTML for roll-call PDF links posted on or after `from`. */
export function parseNmVotesDirectory(
  html: string,
  baseUrl: string,
  from?: string,
): NmVotePdfLink[] {
  const seen = new Set<string>();
  const out: NmVotePdfLink[] = [];
  const rawChunks = html.split(/<br\s*\/?>/iu);
  for (const chunk of rawChunks) {
    const $ = load(`<div>${chunk}</div>`);
    const anchor = $('a[href]').first();
    if (anchor.length === 0) continue;
    const href = anchor.attr('href') ?? '';
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), baseUrl);
    } catch {
      continue;
    }
    if (!isOfficialNmUrl(resolved.href)) continue;
    const fileName = decodeURIComponent(resolved.pathname.split('/').at(-1) ?? '');
    if (!VOTE_FILE_RE.test(fileName)) continue;
    const lineText = squash($('div').text());
    const dateMatch = DIR_LINE_DATE_RE.exec(lineText);
    const postedDate = dateMatch?.[1] !== undefined ? usDate(dateMatch[1]) : null;
    if (from !== undefined && postedDate !== null && postedDate < from) continue;
    if (seen.has(resolved.href)) continue;
    seen.add(resolved.href);
    out.push({ url: resolved.href, fileName, postedDate });
  }
  return out;
}

function parsePositionedLine(line: string): PositionedToken[] {
  const out: PositionedToken[] = [];
  for (const raw of line.split('\t')) {
    const m = TOKEN_RE.exec(raw.trim());
    if (m === null) continue;
    const text = squash(m[2] ?? '');
    if (text !== '') out.push({ x: Number(m[1]), text });
  }
  return out;
}

function plainText(tokens: readonly PositionedToken[]): string {
  return squash(tokens.map((t) => t.text).join(' '));
}

function parseNmDate(raw: string): string | null {
  const m = SHORT_TWO_DIGIT_DATE_RE.exec(raw);
  if (m === null) return null;
  const yearRaw = Number(m[3]);
  const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
  return isoDay(year, Number(m[1]), Number(m[2]));
}

function parseNmBill(text: string): string | null {
  const short = HOUSE_BILL_RE.exec(text);
  if (short !== null) return measureId(short[1] ?? '', short[2] ?? '');
  const long = SENATE_LONG_BILL_RE.exec(text);
  if (long === null) return null;
  const ch = (long[1] ?? '').toUpperCase() === 'HOUSE' ? 'H' : 'S';
  const kindRaw = (long[2] ?? '').toUpperCase();
  const kind =
    kindRaw === 'BILL'
      ? 'B'
      : kindRaw === 'JOINT RESOLUTION'
        ? 'JR'
        : kindRaw === 'JOINT MEMORIAL'
          ? 'JM'
          : kindRaw === 'MEMORIAL'
            ? 'M'
            : 'R';
  return measureId(`${ch}${kind}`, long[3] ?? '');
}

function nearestColumn(x: number, cols: readonly ColumnSpec[]): string | null {
  let best: ColumnSpec | null = null;
  let bestDist = Infinity;
  for (const col of cols) {
    const d = Math.abs(x - col.x);
    if (d < bestDist) {
      bestDist = d;
      best = col;
    }
  }
  return bestDist <= 28 ? (best?.option ?? null) : null;
}

function collapseSpacedLetters(text: string): string {
  return text.replace(/\b(?:[A-Z]\s+){3,}[A-Z]\b/gu, (seg) => seg.replace(/\s+/gu, ''));
}

function parseNmHouseDoc(
  doc: NativeDocument,
  rows: readonly PositionedToken[][],
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const headerIdx = rows.findIndex((r) => r.some((t) => t.text === 'REPRESENTATIVE'));
  if (headerIdx < 1) {
    throw new OwnSiteFormatError('nm-votes House PDF missing REPRESENTATIVE header');
  }
  const headerRow = rows[headerIdx] ?? [];
  const repXs = headerRow.filter((t) => t.text === 'REPRESENTATIVE').map((t) => t.x);
  const splitX = repXs.length >= 2 ? (repXs[1] ?? 300) - 10 : Infinity;

  const buildHalfCols = (halfTokens: readonly PositionedToken[]): ColumnSpec[] => {
    const cols: ColumnSpec[] = [];
    const ynp = halfTokens.find((t) => /^YEA\s+NAY\s+PNV$/iu.test(t.text));
    const exc = halfTokens.find((t) => /^EXC$/iu.test(t.text));
    const abs = halfTokens.find((t) => /^ABSENT$/iu.test(t.text));
    if (ynp !== undefined) {
      // `YEA NAY PNV` spans ~73pt; X marks sit at +7, +33, +59 from its left edge.
      cols.push({ x: ynp.x + 7, option: 'yes' });
      cols.push({ x: ynp.x + 33, option: 'no' });
      cols.push({ x: ynp.x + 59, option: 'abstain' });
    } else {
      const yea = halfTokens.find((t) => /^YEA$/iu.test(t.text));
      const nay = halfTokens.find((t) => /^NAY$/iu.test(t.text));
      const pnv = halfTokens.find((t) => /^PNV$/iu.test(t.text));
      if (yea !== undefined) cols.push({ x: yea.x + 7, option: 'yes' });
      if (nay !== undefined) cols.push({ x: nay.x + 7, option: 'no' });
      if (pnv !== undefined) cols.push({ x: pnv.x + 7, option: 'abstain' });
    }
    if (exc !== undefined) cols.push({ x: exc.x + 7, option: 'excused' });
    if (abs !== undefined) cols.push({ x: abs.x + 17, option: 'absent' });
    return cols;
  };

  const leftCols = buildHalfCols(headerRow.filter((t) => t.x < splitX));
  const rightCols = buildHalfCols(headerRow.filter((t) => t.x >= splitX));
  if (leftCols.length < 2) {
    throw new OwnSiteFormatError('nm-votes House PDF missing vote column headers');
  }

  const preamble = rows.slice(0, headerIdx).map(plainText);
  const fullPreamble = preamble.join('\n');
  const dateMatch = /DATE\s*:\s*([0-9/]+)/iu.exec(fullPreamble);
  const date = dateMatch?.[1] !== undefined ? parseNmDate(dateMatch[1]) : null;
  if (date === null) throw new OwnSiteFormatError('nm-votes House PDF missing DATE');
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }
  if (ctx.chambers['nm-house'] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }
  const year = date.slice(0, 4);
  const session = sessionFor(ctx.sessions, date, (s) => s.identifier.startsWith(year), year);
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const tallyLine = preamble.find((l) => /YEAS:\s*\d+/iu.test(l)) ?? '';
  const tallyMatch =
    /YEAS:\s*(\d+)\s+NAYS:\s*(\d+)\s+PNV:\s*(\d+)\s+EXCUSED:\s*(\d+)\s+ABSENT:\s*(\d+)/iu.exec(
      tallyLine,
    );
  if (tallyMatch === null) {
    throw new OwnSiteFormatError('nm-votes House PDF missing YEAS/NAYS/PNV/EXCUSED/ABSENT tally');
  }
  const statedYes = Number(tallyMatch[1]);
  const statedNo = Number(tallyMatch[2]);
  const statedPnv = Number(tallyMatch[3]);
  const statedExc = Number(tallyMatch[4]);
  const statedAbs = Number(tallyMatch[5]);

  const rcsMatch = /RCS#\s*(\d+)/iu.exec(fullPreamble);
  const rcsNum = rcsMatch?.[1] ?? '';
  let billIdentifier: string | null = null;
  let motionText = 'House Roll Call Vote';
  for (const line of preamble) {
    if (billIdentifier === null) {
      const b = parseNmBill(line);
      if (b !== null) billIdentifier = b;
    }
    if (/F\s*I\s*N\s*A\s*L|PASSAGE|CONCUR|AMENDMENT|ADOPT|MOTION/iu.test(line)) {
      motionText = collapseSpacedLetters(line);
    }
  }

  const votes: { readonly option: string; readonly name: string }[] = [];
  const listed: Record<string, number> = {};
  for (const row of rows.slice(headerIdx + 1)) {
    const halves: readonly (readonly [PositionedToken[], ColumnSpec[]])[] = [
      [row.filter((t) => t.x < splitX), leftCols],
      [row.filter((t) => t.x >= splitX), rightCols],
    ];
    for (const [tokens, cols] of halves) {
      if (tokens.length < 2 || cols.length === 0) continue;
      const mark = tokens.find((t) => /^X$/iu.test(t.text));
      const nameToken = tokens.find((t) => !/^X$/iu.test(t.text));
      if (mark === undefined || nameToken === undefined) continue;
      const option = nearestColumn(mark.x, cols);
      if (option === null) continue;
      votes.push({ option, name: nameToken.text });
      listed[option] = (listed[option] ?? 0) + 1;
    }
  }

  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  for (const [opt, stated] of [
    ['abstain', statedPnv],
    ['excused', statedExc],
    ['absent', statedAbs],
  ] as const) {
    const listedCount = listed[opt] ?? 0;
    if (stated > 0 || listedCount > 0) {
      countPairs.push([opt, stated]);
      tallies.push({ option: opt, stated, listed: listedCount });
    }
  }

  const fileSlug = new URL(doc.url).pathname.split('/').at(-1) ?? '';
  return {
    key: `${NM_VOTES_PARSER_ID}|${year}|nm-house|${rcsNum || fileSlug}`,
    bodyKey: 'nm-house',
    sessionId: session.id,
    motionText,
    motionClassification: /\b(?:passage|concur|adopt|override)\b/iu.test(motionText)
      ? '{passage}'
      : '{}',
    startDate: date,
    result: statedYes > statedNo ? 'pass' : 'fail',
    billIdentifier,
    counts: countPairs,
    votes,
    tallies,
    sourceUrl: doc.url,
    dedupeKey: null,
    venue: 'floor',
  };
}

function parseNmSenateDoc(
  doc: NativeDocument,
  rows: readonly PositionedToken[][],
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const headerIdx = rows.findIndex(
    (r) => r.some((t) => t.text === 'YES') && r.some((t) => t.text === 'NO'),
  );
  if (headerIdx < 1) {
    throw new OwnSiteFormatError('nm-votes Senate PDF missing YES/NO column header');
  }
  const headerRow = rows[headerIdx] ?? [];
  const yesTokens = headerRow.filter((t) => t.text === 'YES');
  const splitX = yesTokens.length >= 2 ? (yesTokens[1]?.x ?? 400) - 120 : Infinity;

  const mapSenateCol = (label: string): string | null => {
    const up = label.toUpperCase();
    if (up === 'YES') return 'yes';
    if (up === 'NO') return 'no';
    if (up === 'ABS') return 'absent';
    if (up === 'EXC') return 'excused';
    if (up === 'REC') return 'abstain';
    return null;
  };
  const buildCols = (tokens: readonly PositionedToken[]): ColumnSpec[] =>
    tokens
      .map((t) => {
        const option = mapSenateCol(t.text);
        return option === null ? null : { x: t.x + 8, option };
      })
      .filter((c): c is ColumnSpec => c !== null);

  const leftCols = buildCols(headerRow.filter((t) => t.x < splitX));
  const rightCols = buildCols(headerRow.filter((t) => t.x >= splitX));
  if (leftCols.length < 2) {
    throw new OwnSiteFormatError('nm-votes Senate PDF missing column positions');
  }

  const preamble = rows.slice(0, headerIdx).map(plainText);
  const fullPreamble = preamble.join('\n');
  const dateMatch = /DATE\s*:\s*([0-9/]+)/iu.exec(fullPreamble);
  const date = dateMatch?.[1] !== undefined ? parseNmDate(dateMatch[1]) : null;
  if (date === null) throw new OwnSiteFormatError('nm-votes Senate PDF missing DATE');
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }
  if (ctx.chambers['nm-senate'] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }
  const year = date.slice(0, 4);
  const session = sessionFor(ctx.sessions, date, (s) => s.identifier.startsWith(year), year);
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const rcsMatch = /RCS#\s*(\d+)/iu.exec(fullPreamble);
  const rcsNum = rcsMatch?.[1] ?? '';
  let billIdentifier: string | null = null;
  let motionText = 'Senate Roll Call Vote';
  for (const line of preamble) {
    const b = parseNmBill(line);
    if (b !== null && billIdentifier === null) {
      billIdentifier = b;
      motionText = line;
    }
  }

  const totalIdx = rows.findIndex(
    (r, idx) => idx > headerIdx && /^TOTAL\s*=>/iu.test(plainText(r)),
  );
  if (totalIdx === -1) {
    throw new OwnSiteFormatError('nm-votes Senate PDF missing TOTAL => row');
  }
  const totalNums = (rows[totalIdx] ?? [])
    .map((t) => t.text)
    .filter((t) => /^\d+$/u.test(t))
    .map((t) => Number(t));
  if (totalNums.length < 5) {
    throw new OwnSiteFormatError('nm-votes Senate PDF TOTAL row has fewer than 5 numbers');
  }
  const [statedYes = 0, statedNo = 0, statedAbs = 0, statedExc = 0, statedRec = 0] = totalNums;

  const votes: { readonly option: string; readonly name: string }[] = [];
  const listed: Record<string, number> = {};
  for (const row of rows.slice(headerIdx + 1, totalIdx)) {
    const halves: readonly (readonly [PositionedToken[], ColumnSpec[]])[] = [
      [row.filter((t) => t.x < splitX), leftCols],
      [row.filter((t) => t.x >= splitX), rightCols],
    ];
    for (const [tokens, cols] of halves) {
      if (tokens.length < 2 || cols.length === 0) continue;
      const mark = tokens.find((t) => /^X$/iu.test(t.text));
      const nameToken = tokens.find((t) => !/^X$/iu.test(t.text));
      if (mark === undefined || nameToken === undefined) continue;
      const option = nearestColumn(mark.x, cols);
      if (option === null) continue;
      votes.push({ option, name: nameToken.text });
      listed[option] = (listed[option] ?? 0) + 1;
    }
  }

  const footerText = rows
    .slice(totalIdx + 1)
    .map(plainText)
    .join(' ');
  const result: 'pass' | 'fail' = /\bFAILED\b/iu.test(footerText)
    ? 'fail'
    : /\bPASSED\b/iu.test(footerText)
      ? 'pass'
      : statedYes > statedNo
        ? 'pass'
        : 'fail';

  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  for (const [opt, stated] of [
    ['absent', statedAbs],
    ['excused', statedExc],
    ['abstain', statedRec],
  ] as const) {
    const listedCount = listed[opt] ?? 0;
    if (stated > 0 || listedCount > 0) {
      countPairs.push([opt, stated]);
      tallies.push({ option: opt, stated, listed: listedCount });
    }
  }

  const fileSlug = new URL(doc.url).pathname.split('/').at(-1) ?? '';
  return {
    key: `${NM_VOTES_PARSER_ID}|${year}|nm-senate|${rcsNum || fileSlug}`,
    bodyKey: 'nm-senate',
    sessionId: session.id,
    motionText,
    motionClassification: '{passage}',
    startDate: date,
    result,
    billIdentifier,
    counts: countPairs,
    votes,
    tallies,
    sourceUrl: doc.url,
    dedupeKey: null,
    venue: 'floor',
  };
}

/**
 * Parses New Mexico House and Senate roll-call PDF documents (as `pdfPositionedLines` text) into
 * Open States dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialNmUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const rows = doc.body
      .split('\n')
      .map(parsePositionedLine)
      .filter((r) => r.length > 0);
    const full = rows.map(plainText).join('\n');
    const isHouse = /NEW MEXICO HOUSE OF REPRESENTATIVES/iu.test(full);
    const isSenate = /NEW MEXICO STATE SENATE/iu.test(full);
    if (!isHouse && !isSenate) {
      throw new OwnSiteFormatError('nm-votes PDF missing New Mexico chamber header');
    }
    const parsed = isHouse
      ? parseNmHouseDoc(doc, rows, ctx, counts)
      : parseNmSenateDoc(doc, rows, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? nmVotesDirectoryUrl('27 Regular') },
    counts,
  );
}
