// Maine Legislature House roll-call PDF parser (`me-rollcalls`): reads the House Roll Call PDFs
// index (`https://legislature.maine.gov/house/Documents/RollCallPDF`, allowed under robots.txt)
// and parses per-roll-call PDF sheets (`/house/Repository/Documents/<leg>/RollCalls/*.pdf`,
// handed over as `pdfItemLines` text) with stated vs listed tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const ME_ROLLCALLS_PARSER_ID = 'me-rollcalls';
export const ME_ROLLCALLS_HOST = 'legislature.maine.gov';

const ME_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'legislature.maine.gov',
  'www.legislature.maine.gov',
]);

export const ME_ROLLCALL_PDF_INDEX_URL = `https://${ME_ROLLCALLS_HOST}/house/Documents/RollCallPDF`;

/** Official Maine House roll-call PDF index URL, optionally filtered by Legislature number. */
export function meRollCallPdfIndexUrl(legislature?: string): string {
  if (legislature === undefined || legislature.trim() === '') return ME_ROLLCALL_PDF_INDEX_URL;
  return `${ME_ROLLCALL_PDF_INDEX_URL}?Legislature=${encodeURIComponent(legislature.trim())}`;
}

function isOfficialMeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ME_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Extracts official Maine House roll-call PDF links from `/house/Documents/RollCallPDF`.
 * Strictly keeps `/house/Repository/Documents/.../RollCalls/*.pdf` links on official hosts.
 */
export function parseMeRollCallPdfLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialMeUrl(resolved.href)) return;
      if (
        !/\/house\/Repository\/Documents\/\d+\/RollCalls\/[^/]+\.pdf$/iu.test(resolved.pathname)
      ) {
        return;
      }
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

const ROLL_NO_RE = /ROLL\s+CALL\s+NO\.\s*(\d+)/iu;
const LEG_NUM_RE = /\b(\d{3})(?:st|nd|rd|th)\s+LEGISLATURE\b/iu;
const DATE_RE = /\bDATE:\s*(\d{1,2}\/\d{1,2}\/\d{4})\b/iu;
const MOTION_LINE_RE = /^MOTION:\s*(.+?)(?:\t+VOTES\s+REQUIRED:.*)?$/iu;
const MEASURE_LINE_RE = /^(LD|HO|HP|SP|HR|SR|HC|SC|SO|IB)\s*0*(\d+)\b/iu;
const TALLY_LINE_RE =
  /YES:\s*(\d+)\s+NO:\s*(\d+)\s+NV:\s*(\d+)(?:\s+EXC\s+DAY:\s*(\d+))?(?:\s+EXC\s+VOTE:\s*(\d+))?(?:\s+RES:\s*(\d+))?(?:\s+VACANT:\s*(\d+))?.*?\bMOTION:\s*(PREVAILS|FAILS)\b/iu;
const VOTE_CODE_RE = /^(Y|N|X|E|NV|AB|P)$/iu;

function meOptionForCode(code: string): string | null {
  switch (code.toUpperCase()) {
    case 'Y':
      return 'yes';
    case 'N':
      return 'no';
    case 'X':
    case 'NV':
    case 'AB':
      return 'not voting';
    case 'E':
      return 'excused';
    case 'P':
      return 'other';
    default:
      return null;
  }
}

function isNameFragmentOnly(tokens: readonly string[]): boolean {
  if (tokens.length !== 1) return false;
  const tok = tokens[0] ?? '';
  if (VOTE_CODE_RE.test(tok)) return false;
  return /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)*$/u.test(tok) && !tok.includes(',');
}

function parseMePdf(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const rawLines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f');
  if (rawLines.length === 0) {
    throw new OwnSiteFormatError('me-rollcalls PDF contains no lines');
  }

  const headerWindow = rawLines.slice(0, 8).join('\n');
  if (!/MAINE\s+HOUSE\s+OF\s+REPRESENTATIVES/iu.test(headerWindow)) {
    throw new OwnSiteFormatError('me-rollcalls PDF missing Maine House header');
  }

  const bodyKey = 'me-house';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  let rollNumber = '';
  let legNumber: string | null = null;
  let billIdentifier: string | null = null;
  let date: string | null = null;
  let motionText = '';
  let result: 'pass' | 'fail' | null = null;
  let statedYes: number | null = null;
  let statedNo: number | null = null;
  let statedNv = 0;
  let statedExcused = 0;
  let tallyLineIdx = -1;

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';
    const flat = squash(line);
    if (rollNumber === '') {
      const rm = ROLL_NO_RE.exec(flat);
      if (rm?.[1] !== undefined) rollNumber = rm[1];
    }
    if (legNumber === null) {
      const lm = LEG_NUM_RE.exec(flat);
      if (lm?.[1] !== undefined) legNumber = lm[1];
    }
    if (date === null) {
      const dm = DATE_RE.exec(flat);
      if (dm?.[1] !== undefined) date = usDate(dm[1]);
    }
    if (motionText === '') {
      const mm = MOTION_LINE_RE.exec(line);
      if (mm?.[1] !== undefined) motionText = squash(mm[1]);
    }
    if (billIdentifier === null) {
      const firstCell = squash(line.split('\t')[0] ?? '');
      const bm = MEASURE_LINE_RE.exec(firstCell);
      if (bm !== null) {
        billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
      }
    }
    const tm = TALLY_LINE_RE.exec(flat);
    if (tm !== null) {
      statedYes = Number(tm[1]);
      statedNo = Number(tm[2]);
      statedNv = Number(tm[3]);
      statedExcused = Number(tm[4] ?? 0) + Number(tm[5] ?? 0);
      result = (tm[8] ?? '').toUpperCase() === 'PREVAILS' ? 'pass' : 'fail';
      tallyLineIdx = i;
      break;
    }
  }

  if (
    date === null ||
    rollNumber === '' ||
    statedYes === null ||
    statedNo === null ||
    result === null ||
    tallyLineIdx < 0
  ) {
    throw new OwnSiteFormatError('me-rollcalls PDF missing date, roll number, or tally header');
  }

  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => legNumber === null || s.identifier === legNumber,
    legNumber,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const votes: { option: string; name: string }[] = [];
  const listed: Record<string, number> = {
    yes: 0,
    no: 0,
    'not voting': 0,
    excused: 0,
    other: 0,
  };

  for (let i = tallyLineIdx + 1; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';
    if (/^(?:PAGE\s+\d|TOTAL|CLERK|SPEAKER\s+OF|LEGEND)/iu.test(line)) continue;
    const tokens = line
      .split('\t')
      .map((t) => squash(t))
      .filter((t) => t !== '');
    if (tokens.length === 0) continue;

    // Wrapped initials/surname continuation (e.g. `Schmersal-Burgess,` followed on next line by `T.L.`).
    if (isNameFragmentOnly(tokens) && votes.length > 0) {
      const last = votes.at(-1);
      if (last !== undefined && last.name.endsWith(',')) {
        last.name = `${last.name} ${tokens[0] ?? ''}`;
        continue;
      }
    }

    for (let j = 0; j < tokens.length; j += 1) {
      const codeTok = tokens[j] ?? '';
      if (!VOTE_CODE_RE.test(codeTok)) continue;
      const nameTok = tokens[j + 1];
      if (nameTok === undefined || VOTE_CODE_RE.test(nameTok)) continue;
      const opt = meOptionForCode(codeTok);
      if (opt === null) continue;
      votes.push({ option: opt, name: nameTok });
      listed[opt] = (listed[opt] ?? 0) + 1;
      j += 1;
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
  if (statedNv > 0 || (listed['not voting'] ?? 0) > 0) {
    countPairs.push(['not voting', statedNv]);
    tallies.push({ option: 'not voting', stated: statedNv, listed: listed['not voting'] ?? 0 });
  }
  if (statedExcused > 0 || (listed['excused'] ?? 0) > 0) {
    countPairs.push(['excused', statedExcused]);
    tallies.push({ option: 'excused', stated: statedExcused, listed: listed['excused'] ?? 0 });
  }

  return {
    key: `${ME_ROLLCALLS_PARSER_ID}|${session.identifier}|${bodyKey}|${rollNumber}`,
    bodyKey,
    sessionId: session.id,
    motionText: motionText || 'Passage',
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
 * Parses Maine House roll-call PDFs (handed over as `pdfItemLines` text) into Open States
 * dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialMeUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsed = parseMePdf(doc, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? ME_ROLLCALL_PDF_INDEX_URL },
    counts,
  );
}
