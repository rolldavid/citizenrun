// Town of Foster, Rhode Island Board of Canvassers certified write-in winners from the Rhode Island
// Department of State Open Meetings portal (`opengov.sos.ri.gov`). When statewide Enhanced Voting
// results report write-in votes as a single aggregate total that exceeds the printed-ballot cutoff
// (as in the November 2026 Foster Town Council election, where three of five winners were
// write-ins), the local Board of Canvassers minutes publish the individual certified write-in
// candidate totals.
//
// Reads only the meeting detail page to discover the minutes PDF path (`DownloadMeetingFiles`) and
// extracts certified write-in winner lines from the final tally section of the minutes PDF. Never
// reads or retains attendance contact details or addresses.
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ri-foster-canvassers'] as const;

export const RI_FOSTER_CANVASSERS_MEETING_URL =
  'https://opengov.sos.ri.gov/OpenMeetingsPublic/ViewMeetingDetailByID?MeetingID=1096185';
const RI_OPENGOV_DOWNLOAD_BASE = 'https://opengov.sos.ri.gov/Common/DownloadMeetingFiles?FilePath=';

export const RI_FOSTER_CANVASSERS: DirectorySource = {
  key: 'ri-foster-canvassers',
  state: 'RI',
  name: 'Town of Foster Board of Canvassers Open Meetings Minutes',
  publisher: 'Rhode Island Department of State / Town of Foster Board of Canvassers',
  url: RI_FOSTER_CANVASSERS_MEETING_URL,
  hosts: ['opengov.sos.ri.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ri.gov/policies/copyright/',
    sentence:
      'Published on the Rhode Island Department of State Open Meetings portal; public election canvass minutes with zero personal contact data retained.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Reads certified local write-in election totals from the Foster Board of Canvassers minutes PDF when state election files pool write-in votes.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const MINUTES_FILE_RE = /DownloadMeetingFiles\(\s*['"]([^'"]*\\Minutes\\[^'"]+\.pdf)['"]\s*\)/iu;

/**
 * Discovers the Open Meetings minutes PDF download URL from a Rhode Island `ViewMeetingDetailByID`
 * HTML page.
 */
export function extractRiOpenMeetingsMinutesUrl(html: string): string | null {
  const match = MINUTES_FILE_RE.exec(html);
  if (match?.[1] === undefined) return null;
  const rawPath = match[1].replace(/\\\\/gu, '\\').trim();
  if (!/^\\Minutes\\[\w\\.-]+\.pdf$/iu.test(rawPath)) return null;
  return `${RI_OPENGOV_DOWNLOAD_BASE}${encodeURIComponent(rawPath)}`;
}

/**
 * Matches one certified write-in tally line in the Foster Board of Canvassers minutes PDF, e.g.:
 * - `Alex Rivera – Total ballot Count 958 (includes 25 Mail-in ballots)`
 * - `Alex Rivera – 933 ballots + 25 Mail-in ballots = Total 958`
 */
const FINAL_TALLY_LINE_RE =
  /^(?<name>[A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,4})\s*[-–—]\s*(?:Total\s+ballot\s+Count\s+(?<total1>\d+)|(?:\d+\s+ballots?\s*\+\s*\d+\s+Mail-in\s+ballots?\s*(?:=|[-–—])\s*Total(?:\s+ballot)?\s+(?<total2>\d+)))/iu;

const BLOCKED_NAME_RE =
  /\b(?:motion|meeting|board|canvass|ballot|mail|clerk|moderator|minutes|adjourn|total|dismiss)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses certified write-in winners from the extracted text of Foster Board of Canvassers minutes.
 * Only lines carrying a certified total tally (after `Final Write-in Ballot counts` or `All Write
 * In Ballot counts`) are accepted, so dismissed 1-vote or 3-vote review items are never emitted.
 */
export function parseRiFosterCanvassersMinutesText(
  pdfText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const lines = pdfText
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
  if (lines.length === 0) return null;

  const totalsByPerson = new Map<string, { readonly name: string; readonly total: number }>();
  const unread: string[] = [];

  for (const line of lines) {
    const match = FINAL_TALLY_LINE_RE.exec(line);
    if (match?.groups === undefined) continue;
    const rawName = words(match.groups['name'] ?? '');
    const total = Number(match.groups['total1'] ?? match.groups['total2'] ?? '0');
    if (rawName === '' || !Number.isFinite(total) || total <= 0) continue;
    if (BLOCKED_NAME_RE.test(rawName)) {
      unread.push(line);
      continue;
    }
    const parsed = holderName(rawName);
    if (parsed === null || hasUnsafeComma(rawName, parsed)) {
      unread.push(line);
      continue;
    }
    const key = parsed.full.toLowerCase();
    const existing = totalsByPerson.get(key);
    if (existing === undefined || total > existing.total) {
      totalsByPerson.set(key, { name: parsed.full, total });
    }
  }

  if (totalsByPerson.size === 0) return null;

  const rows: DirectoryRow[] = [];
  for (const entry of totalsByPerson.values()) {
    const parsed = holderName(entry.name);
    if (parsed === null) continue;
    rows.push(
      directoryRow({
        directory: RI_FOSTER_CANVASSERS.key,
        unit: { state: 'RI', name: 'Foster', kind: 'township', county: 'Providence County' },
        officeTitle: 'Town Council member',
        bodyName: 'Town Council',
        seat: null,
        holder: parsed,
        role: null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${parsed.full} – Total ballot count ${String(entry.total)}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread };
}

export type FosterPdfTextReader = (bytes: Uint8Array) => Promise<string>;
const defaultPdfText: FosterPdfTextReader = async (bytes) => (await extractPdfText(bytes)).text;

/** Fetches the Foster Board of Canvassers meeting page, downloads its minutes PDF, and parses write-in winners. */
export async function readRiFosterCanvassers(
  ctx: RunContext,
  deps: { readonly pdfText?: FosterPdfTextReader } = {},
): Promise<DirectoryRead> {
  const directory = RI_FOSTER_CANVASSERS.key;
  const meeting = await fetchBody(ctx, RI_FOSTER_CANVASSERS_MEETING_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'RI',
  });
  if (meeting.kind !== 'ok') return readFailure(directory, meeting);

  const html = new TextDecoder('utf-8').decode(meeting.bytes);
  const minutesUrl = extractRiOpenMeetingsMinutesUrl(html);
  if (minutesUrl === null) {
    return { kind: 'format', directory, url: meeting.finalUrl };
  }

  const pdf = await fetchBody(ctx, minutesUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'RI',
  });
  if (pdf.kind !== 'ok') return readFailure(directory, pdf);

  const readText = deps.pdfText ?? defaultPdfText;
  let pdfText: string;
  try {
    pdfText = await readText(pdf.bytes);
  } catch {
    return { kind: 'format', directory, url: pdf.finalUrl };
  }

  const parsed = parseRiFosterCanvassersMinutesText(pdfText, {
    sourceUrl: pdf.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: pdf.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
