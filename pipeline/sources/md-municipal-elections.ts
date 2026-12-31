// Maryland statewide municipal election portal reader (`DN-50`).
//
// Watches the Maryland State Board of Elections municipal elections portal
// (`https://elections.maryland.gov/elections/municipal/2027/index.html`) daily:
// - Compares PDF/notice filenames on the index against the prior snapshot.
// - Opens any newly added municipal notice to extract town election day and filing close day.
// - Opens any newly added `*Voting.pdf` file to extract municipal offices and candidate names.
// - PRIVACY: Strictly strips and drops clerk names, phone numbers, email addresses, and street
//   addresses from notices and `*Voting.pdf` files — never stores or emits contact details.
// - ALARM: Emits an overdue alarm whenever no `*Voting.pdf` has appeared for a town within
//   14 calendar days (2 weeks) / 10 business days after its filing close date.
import { load } from 'cheerio';
import { EMAIL, PHONE, STREET_ADDRESS } from '@citizenrun/shared';
import { extractCandidatePdfText } from '../filings/adapters/table/parse.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['md-sbe-municipal-elections-2027'] as const;

export const MD_MUNICIPAL_ELECTIONS_URL =
  'https://elections.maryland.gov/elections/municipal/2027/index.html';

export const MD_MUNICIPAL_ELECTIONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MD',
  name: 'Maryland State Board of Elections Municipal Elections 2027 Portal',
  publisher: 'Maryland State Board of Elections',
  url: MD_MUNICIPAL_ELECTIONS_URL,
  hosts: ['elections.maryland.gov'],
  form: 'html',
  cadence: 'daily',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'bodyName', 'bodySize', 'unitSite', 'bodyPage'],
  notes:
    'Daily monitor for Maryland municipal election notices and *Voting.pdf candidate files. Strictly drops clerk name, phone, email, and street addresses; alarms if no *Voting.pdf appears within 2 weeks (14 calendar days / 10 business days) after filing closes.',
};

const MAX_BYTES = 10_000_000;
const CALENDAR_DAYS_OVERDUE = 14;
const BUSINESS_DAYS_OVERDUE = 10;

export type MdMunicipalFileKind = 'voting' | 'notice' | 'other';

export interface MdMunicipalIndexEntry {
  readonly filename: string;
  readonly url: string;
  readonly label: string;
  readonly townKey: string;
  readonly townName: string;
  readonly kind: MdMunicipalFileKind;
}

export interface MdMunicipalSnapshotDiff {
  readonly addedNotices: readonly MdMunicipalIndexEntry[];
  readonly addedVotingPdfs: readonly MdMunicipalIndexEntry[];
  readonly addedOther: readonly MdMunicipalIndexEntry[];
  readonly removedFilenames: readonly string[];
}

export interface MdMunicipalNotice {
  readonly townName: string;
  readonly townKey: string;
  readonly electionDate: string | null;
  readonly filingOpenDate: string | null;
  readonly filingCloseDate: string | null;
  readonly officesUp: readonly string[];
  readonly sourceUrl: string;
}

export interface MdMunicipalCandidate {
  readonly townName: string;
  readonly townKey: string;
  readonly officeTitle: string;
  readonly seatCount: number | null;
  readonly candidateName: string;
  readonly electionDate: string | null;
  readonly sourceUrl: string;
}

export interface MdVotingFileOverdueAlarm {
  readonly townName: string;
  readonly townKey: string;
  readonly filingCloseDate: string;
  readonly asOfDate: string;
  readonly calendarDaysPastClose: number;
  readonly businessDaysPastClose: number;
  readonly overdue: boolean;
  readonly reason: 'missing_voting_pdf' | 'ok';
}

const MONTH_INDEX: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const CLERK_CONTACT_LINE_RE =
  /\b(?:town\s+clerk|city\s+clerk|clerk[-\s]?treasurer|municipal\s+clerk|election\s+supervisor|contact\s+person|for\s+(?:more|additional)\s+information|inquiries|telephone|phone|fax|e-?mail|office\s+address|mailing\s+address|street\s+address|p\.?\s*o\.?\s*box|town\s+hall\s+address|city\s+hall\s+address|call\s+\d|submit\s+to)\b/iu;

const BLOCKED_CANDIDATE_RE =
  /\b(?:write[\s-]?in|none|no\s+candidates?|vacant|vacancy|unfilled|tbd|blank|sample\s+ballot|vote\s+for|polling\s+place|polls\s+open|absentee|early\s+voting|municipal\s+election|board\s+of\s+supervisors|town\s+clerk|city\s+clerk|clerk[-\s]?treasurer|contact|telephone|phone|email|street|avenue|road|boulevard|maryland|md\s+\d{5})\b/iu;

const OFFICE_HEADING_RE =
  /^(?:for\s+)?(mayor(?:\s+and\s+(?:council|commissioner)s?)?|council(?:\s*member|\s*person|\s*man|\s*woman)?s?(?:\s*[-–—:,]?\s*(?:district|ward|at[\s-]?large)\s*[A-Za-z0-9-]+)?|city\s+council(?:\s*[-–—:,]?\s*(?:district|ward|at[\s-]?large)\s*[A-Za-z0-9-]+)?|town\s+council(?:\s*[-–—:,]?\s*(?:district|ward|at[\s-]?large)\s*[A-Za-z0-9-]+)?|commissioner(?:s)?(?:\s*[-–—:,]?\s*(?:district|ward|at[\s-]?large)\s*[A-Za-z0-9-]+)?|alder(?:man|men|person|persons)(?:\s*[-–—:,]?\s*(?:district|ward)\s*[A-Za-z0-9-]+)?|burgess|assistant\s+burgess|president\s+of\s+the\s+council|treasurer|clerk[-\s]?treasurer)\b/iu;

const VOTE_FOR_RE =
  /\b(?:vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?|elect\s+|(\d+)\s+seats?\s+open|(\d+)\s+openings?)(?:(\d+)|one|two|three|four|five|six|seven)\b/iu;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
};

/** Normalizes a Maryland town/city name to a stable comparison key. */
export function normalizeMdTownKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(?:town|city|village|municipality)\s+of\b/gu, '')
    .replace(/\b(?:town|city|village|maryland|md)\b/gu, '')
    .replace(/\b(?:20\d{2}|voting|notice|election|municipal|candidates?|ballot|pdf)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function titleCaseTown(raw: string): string {
  const cleaned = raw
    .replace(/\.pdf$/iu, '')
    .replace(/[_-]+/gu, ' ')
    .replace(/(?<=[a-z])(?=[A-Z])/gu, ' ')
    .replace(/\b(?:20\d{2}|voting|notice|election|municipal|candidates?|info|information)\b/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '') return 'Unknown Municipality';
  return cleaned
    .split(' ')
    .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
    .join(' ');
}

/** Classifies a portal filename into `voting` (`*Voting.pdf`), `notice`, or `other`. */
export function classifyMdPortalFilename(filename: string): MdMunicipalFileKind {
  const base = filename.split('/').pop() ?? filename;
  if (/voting\.pdf$/iu.test(base)) return 'voting';
  if (
    /\.pdf$/iu.test(base) &&
    /(?:notice|election|filing|calendar|info|schedule|20\d{2})/iu.test(base)
  ) {
    return 'notice';
  }
  return 'other';
}

/** Parses an ISO date or English month-day-year date into `YYYY-MM-DD`, or null. */
export function parseMdDate(raw: string): string | null {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(raw);
  if (iso?.[1] && iso[2] && iso[3]) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const named =
    /\b(January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sept|Sep|October|Oct|November|Nov|December|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (named?.[1] && named[2] && named[3]) {
    const month = MONTH_INDEX[named[1].toLowerCase()];
    if (month !== undefined) {
      return `${named[3]}-${String(month).padStart(2, '0')}-${named[2].padStart(2, '0')}`;
    }
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (slash?.[1] && slash[2] && slash[3]) {
    const m = Number.parseInt(slash[1], 10);
    const d = Number.parseInt(slash[2], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${slash[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Strips all clerk names, phone numbers, email addresses, and street addresses from Maryland
 * municipal election notice or `*Voting.pdf` text before any extraction or logging.
 */
export function stripMdClerkContacts(rawText: string): string {
  const kept: string[] = [];
  for (const rawLine of rawText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '') continue;
    if (CLERK_CONTACT_LINE_RE.test(line)) continue;
    if (EMAIL.test(line) || PHONE.test(line) || STREET_ADDRESS.test(line)) continue;
    // Also strip inline phone/email patterns that might appear without labels.
    const sanitized = line
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, '')
      .replace(/\b(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (
      sanitized !== '' &&
      !EMAIL.test(sanitized) &&
      !PHONE.test(sanitized) &&
      !STREET_ADDRESS.test(sanitized)
    ) {
      kept.push(sanitized);
    }
  }
  return kept.join('\n');
}

/**
 * Parses the Maryland State Board of Elections municipal elections index HTML into normalized
 * file entries (notices and `*Voting.pdf` files).
 */
export function parseMdMunicipalIndexHtml(
  html: string,
  baseUrl: string = MD_MUNICIPAL_ELECTIONS_URL,
): readonly MdMunicipalIndexEntry[] {
  const $ = load(html);
  const seen = new Set<string>();
  const entries: MdMunicipalIndexEntry[] = [];

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || !/\.pdf(?:[?#].*)?$/iu.test(href)) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const pathname = new URL(resolved).pathname;
    const filename = decodeURIComponent(pathname.split('/').pop() ?? '').trim();
    if (filename === '') return;
    const dedupKey = filename.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    const label = words($(el).text());
    const kind = classifyMdPortalFilename(filename);
    const townCandidate =
      label !== '' && !/^(?:voting|notice|pdf|download|view)$/iu.test(label) ? label : filename;
    const townName = titleCaseTown(townCandidate);
    const townKey = normalizeMdTownKey(townName) || normalizeMdTownKey(filename);

    entries.push({
      filename,
      url: resolved,
      label: label || filename,
      townKey,
      townName,
      kind,
    });
  });

  return entries.sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
}

/** Compares current index entries against a previous list of filenames. */
export function diffMdMunicipalSnapshots(
  previousFilenames: readonly string[],
  currentEntries: readonly MdMunicipalIndexEntry[],
): MdMunicipalSnapshotDiff {
  const prevSet = new Set(previousFilenames.map((f) => f.trim().toLowerCase()));
  const currSet = new Set(currentEntries.map((e) => e.filename.toLowerCase()));

  const addedNotices: MdMunicipalIndexEntry[] = [];
  const addedVotingPdfs: MdMunicipalIndexEntry[] = [];
  const addedOther: MdMunicipalIndexEntry[] = [];

  for (const entry of currentEntries) {
    if (prevSet.has(entry.filename.toLowerCase())) continue;
    if (entry.kind === 'voting') addedVotingPdfs.push(entry);
    else if (entry.kind === 'notice') addedNotices.push(entry);
    else addedOther.push(entry);
  }

  const removedFilenames = previousFilenames
    .filter((f) => !currSet.has(f.trim().toLowerCase()))
    .sort();

  return {
    addedNotices,
    addedVotingPdfs,
    addedOther,
    removedFilenames,
  };
}

/**
 * Extracts town vote day, filing closing day, and offices up from a Maryland municipal election
 * notice while strictly dropping clerk name, phone, email, and street address.
 */
export function parseMdMunicipalNoticeText(
  rawText: string,
  meta: { readonly townName: string; readonly sourceUrl: string },
): MdMunicipalNotice {
  const safeText = stripMdClerkContacts(rawText);
  const lines = safeText.split('\n');

  let electionDate: string | null = null;
  let filingOpenDate: string | null = null;
  let filingCloseDate: string | null = null;
  const officesSet = new Set<string>();

  for (const line of lines) {
    if (
      electionDate === null &&
      /\b(?:election\s+date|election\s+day|municipal\s+election|date\s+of\s+election|voting\s+date|polls?\s+open)\b/iu.test(
        line,
      )
    ) {
      electionDate = parseMdDate(line);
    }
    if (
      filingOpenDate === null &&
      /\b(?:filing\s+opens?|nominations?\s+open|petitions?\s+available|first\s+day\s+to\s+file)\b/iu.test(
        line,
      )
    ) {
      filingOpenDate = parseMdDate(line);
    }
    if (
      filingCloseDate === null &&
      /\b(?:filing\s+(?:deadline|closes?|ends?)|deadline\s+(?:to\s+file|for\s+filing)|candidacy\s+deadline|certificate\s+of\s+candidacy\s+due|last\s+day\s+to\s+file|nominating\s+petitions?\s+due)\b/iu.test(
        line,
      )
    ) {
      filingCloseDate = parseMdDate(line);
    }
    const officeMatch = OFFICE_HEADING_RE.exec(line);
    if (officeMatch?.[1]) {
      officesSet.add(words(officeMatch[1]));
    }
  }

  return {
    townName: meta.townName,
    townKey: normalizeMdTownKey(meta.townName),
    electionDate,
    filingOpenDate,
    filingCloseDate,
    officesUp: [...officesSet],
    sourceUrl: meta.sourceUrl,
  };
}

function parseSeatCount(line: string): number | null {
  const m = VOTE_FOR_RE.exec(line);
  if (!m) return null;
  for (const group of [m[1], m[2], m[3]]) {
    if (group && /^\d+$/u.test(group)) return Number.parseInt(group, 10);
  }
  const wordMatch = /\b(one|two|three|four|five|six|seven)\b/iu.exec(m[0]);
  if (wordMatch?.[1]) return NUMBER_WORDS[wordMatch[1].toLowerCase()] ?? null;
  return null;
}

function cleanMdCandidateLine(raw: string): string | null {
  const trimmed = raw
    .replace(/^[•\-–—*[\]()☐☑✓\d.)\s]+/u, '')
    .replace(/\s*\((?:incumbent|unopposed|write-in|nonpartisan|i)\)\s*$/giu, '')
    .replace(/\s*[-–—]\s*(?:incumbent|unopposed)\s*$/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '' || trimmed.length > 70) return null;
  if (BLOCKED_CANDIDATE_RE.test(trimmed)) return null;
  if (EMAIL.test(trimmed) || PHONE.test(trimmed) || STREET_ADDRESS.test(trimmed)) return null;
  if (/\d/u.test(trimmed)) return null;
  const tokens = trimmed.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 5) return null;
  if (tokens.some((t) => !/^[A-Za-z][A-Za-z'.-]*$/u.test(t))) return null;
  const parsed = holderName(trimmed);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed.full;
}

/**
 * Extracts offices and candidate names from a Maryland `*Voting.pdf` text while strictly stripping
 * clerk contact details, addresses, phone numbers, and email addresses.
 */
export function parseMdVotingPdfText(
  rawText: string,
  meta: { readonly townName: string; readonly sourceUrl: string },
): {
  readonly candidates: readonly MdMunicipalCandidate[];
  readonly electionDate: string | null;
} {
  const safeText = stripMdClerkContacts(rawText);
  const lines = safeText.split('\n');

  let electionDate: string | null = null;
  let currentOffice: string | null = null;
  let currentSeatCount: number | null = null;
  const seen = new Set<string>();
  const candidates: MdMunicipalCandidate[] = [];
  const townKey = normalizeMdTownKey(meta.townName);

  for (const line of lines) {
    if (
      electionDate === null &&
      /\b(?:election|voting|may|april|march|june|november|20\d{2})\b/iu.test(line)
    ) {
      const parsedDate = parseMdDate(line);
      if (parsedDate !== null) electionDate = parsedDate;
    }

    const officeMatch = OFFICE_HEADING_RE.exec(line);
    if (officeMatch?.[1]) {
      currentOffice = words(officeMatch[1]);
      currentSeatCount = parseSeatCount(line);
      continue;
    }

    if (
      currentOffice !== null &&
      /\b(?:vote\s+for|elect\s+\d|elect\s+(?:one|two|three|four|five))\b/iu.test(line)
    ) {
      const seats = parseSeatCount(line);
      if (seats !== null) currentSeatCount = seats;
      continue;
    }

    if (currentOffice === null) continue;
    const candidateName = cleanMdCandidateLine(line);
    if (candidateName === null) continue;

    const dedup = `${currentOffice.toLowerCase()}|${candidateName.toLowerCase()}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    candidates.push({
      townName: meta.townName,
      townKey,
      officeTitle: currentOffice,
      seatCount: currentSeatCount,
      candidateName,
      electionDate,
      sourceUrl: meta.sourceUrl,
    });
  }

  return { candidates, electionDate };
}

function parseIsoUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(Date.UTC(y ?? 2027, (m ?? 1) - 1, d ?? 1));
}

/** Counts calendar days and Mon-Fri business days elapsed from `fromDate` to `toDate`. */
export function daysPastFilingClose(
  filingCloseDate: string,
  asOfDate: string,
): { readonly calendarDays: number; readonly businessDays: number } {
  const start = parseIsoUtc(filingCloseDate);
  const end = parseIsoUtc(asOfDate);
  const msPerDay = 86_400_000;
  const calendarDays = Math.floor((end.getTime() - start.getTime()) / msPerDay);
  if (calendarDays <= 0) return { calendarDays: Math.max(0, calendarDays), businessDays: 0 };

  let businessDays = 0;
  for (let i = 1; i <= calendarDays; i += 1) {
    const day = new Date(start.getTime() + i * msPerDay).getUTCDay();
    if (day !== 0 && day !== 6) businessDays += 1;
  }
  return { calendarDays, businessDays };
}

/**
 * Checks whether a Maryland municipality is overdue for its `*Voting.pdf` candidate file.
 * Emits `overdue: true` when no matching `*Voting.pdf` is present and at least 14 calendar days
 * (2 weeks) or more than 10 business days have elapsed after `filingCloseDate`.
 */
export function checkMdVotingFileOverdue(options: {
  readonly notice: MdMunicipalNotice;
  readonly currentEntries: readonly MdMunicipalIndexEntry[];
  readonly asOfDate: string;
}): MdVotingFileOverdueAlarm | null {
  const { notice, currentEntries, asOfDate } = options;
  if (notice.filingCloseDate === null) return null;

  const hasVotingPdf = currentEntries.some(
    (entry) => entry.kind === 'voting' && entry.townKey === notice.townKey,
  );
  const { calendarDays, businessDays } = daysPastFilingClose(notice.filingCloseDate, asOfDate);
  const overdue =
    !hasVotingPdf &&
    (calendarDays >= CALENDAR_DAYS_OVERDUE || businessDays > BUSINESS_DAYS_OVERDUE);

  return {
    townName: notice.townName,
    townKey: notice.townKey,
    filingCloseDate: notice.filingCloseDate,
    asOfDate,
    calendarDaysPastClose: calendarDays,
    businessDaysPastClose: businessDays,
    overdue,
    reason: overdue ? 'missing_voting_pdf' : 'ok',
  };
}

/**
 * Live reader for the Maryland State Board of Elections 2027 municipal elections portal.
 * Wired into `pipeline/stages/local/readers/md.ts` and reachable from `pipeline/cli.ts`.
 */
export async function readMdMunicipalElections(
  ctx: RunContext,
  opts: {
    readonly indexUrl?: string;
    readonly previousFilenames?: readonly string[];
  } = {},
): Promise<DirectoryRead> {
  const indexUrl = opts.indexUrl ?? MD_MUNICIPAL_ELECTIONS_URL;
  const readOn = ctx.today;
  const fetched = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (fetched.kind !== 'ok') {
    return readFailure(MD_MUNICIPAL_ELECTIONS.key, fetched);
  }

  const html = Buffer.from(fetched.bytes).toString('utf8');
  const entries = parseMdMunicipalIndexHtml(html, fetched.finalUrl);
  const diff = diffMdMunicipalSnapshots(opts.previousFilenames ?? [], entries);

  const notices: MdMunicipalNotice[] = [];
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let documents = 1;

  for (const noticeEntry of diff.addedNotices) {
    const pdf = await fetchBody(ctx, noticeEntry.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'MD',
    });
    if (pdf.kind !== 'ok') {
      unread.push(noticeEntry.filename);
      continue;
    }
    documents += 1;
    const text = await extractCandidatePdfText(pdf.bytes);
    const notice = parseMdMunicipalNoticeText(text, {
      townName: noticeEntry.townName,
      sourceUrl: pdf.finalUrl,
    });
    notices.push(notice);
    const alarm = checkMdVotingFileOverdue({
      notice,
      currentEntries: entries,
      asOfDate: readOn,
    });
    if (alarm?.overdue) {
      ctx.log.warn('md_municipal_voting_pdf_overdue', {
        townName: alarm.townName,
        filingCloseDate: alarm.filingCloseDate,
        asOfDate: alarm.asOfDate,
        calendarDaysPastClose: alarm.calendarDaysPastClose,
        businessDaysPastClose: alarm.businessDaysPastClose,
      });
    }
  }

  for (const votingEntry of diff.addedVotingPdfs) {
    const pdf = await fetchBody(ctx, votingEntry.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'MD',
    });
    if (pdf.kind !== 'ok') {
      unread.push(votingEntry.filename);
      continue;
    }
    documents += 1;
    const text = await extractCandidatePdfText(pdf.bytes);
    const parsed = parseMdVotingPdfText(text, {
      townName: votingEntry.townName,
      sourceUrl: pdf.finalUrl,
    });
    for (const candidate of parsed.candidates) {
      const holder = holderName(candidate.candidateName);
      if (holder === null) continue;
      const row = directoryRow({
        directory: MD_MUNICIPAL_ELECTIONS.key,
        sourceUrl: candidate.sourceUrl,
        readOn,
        unit: {
          state: 'MD',
          name: candidate.townName,
          kind: 'city',
          county: null,
        },
        officeTitle: candidate.officeTitle,
        bodyName: `${candidate.townName} ${candidate.officeTitle}`,
        bodySize: candidate.seatCount,
        holder,
        selection: 'elected',
        quote: `${candidate.townName} — ${candidate.officeTitle}: ${candidate.candidateName}`,
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: MD_MUNICIPAL_ELECTIONS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}
