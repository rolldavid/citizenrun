// California Superior Court sitting elected judge directories for six counties with open trial
// judge seats: San Francisco (52 statutory seats), Santa Clara (77 seats across 7 courthouses),
// Placer (11 seats), Butte (11 seats via annual judicial assignments order PDF), Tuolumne (4
// seats), and Glenn (2 seats).
//
// Each parser reads ONLY sitting Superior Court Judges, strictly skips Commissioners, Traffic
// Referees, Visiting/Assigned/Pro Tem judges, and vacant departments, and strips all courtroom
// phone numbers and contact data before emitting rows.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { isPdfBytes, pdfPageLines, streamTransient } from './batch23-shared.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'ca-sf-judges',
  'ca-santaclara-judges',
  'ca-placer-judges',
  'ca-butte-judges',
  'ca-tuolumne-judges',
  'ca-glenn-judges',
] as const;

const MAX_BYTES = 2_500_000;
const IsoDateSchema = z.iso.date();

const CA_COURTS_TERMS = {
  decision: 'allow' as const,
  url: 'https://www.courts.ca.gov/11529.htm',
  sentence:
    'California Judicial Branch terms of use contain no restriction on automated reading or noncommercial civic reuse of public court directories.',
  readOn: '2026-12-30',
};

const NON_ELECTED_BENCH_RE =
  /\b(?:commissioner|comm\.?|referee|pro\s+tem|visiting|assigned\s+judge|retired|former|vacant|unassigned|open|tbd|to\s+be\s+announced|hearing\s+officer|magistrate|temporary\s+judge)\b/iu;

function roleFromText(text: string): string | null {
  if (/\bAssistant\s+Presiding\s+Judge\b/iu.test(text)) return 'Assistant Presiding Judge';
  if (/\bPresiding\s+Judge\b/iu.test(text)) return 'Presiding Judge';
  return null;
}

function stripJudgeTitlePrefix(raw: string): string {
  return words(
    raw
      .replace(/^(?:(?:the\s+)?honorable|hon\.?|judge)\s+/iu, '')
      .replace(
        /,?\s*(?:assistant\s+presiding\s+judge|presiding\s+judge|supervising\s+judge|judge(?:\s+of\s+the\s+superior\s+court)?)\s*$/iu,
        '',
      )
      .replace(/\s*\([^)]*\)\s*/gu, ' '),
  );
}

function sortRowsByHolder(rows: DirectoryRow[]): DirectoryRow[] {
  return rows.sort((a, b) =>
    byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
}

// --- 1. San Francisco Superior Court (statewide-level consolidated city-county office) ---

export const CA_SF_JUDGES_HOME_URL = 'https://sf.courts.ca.gov/';
export const CA_SF_JUDGES_FALLBACK_URL =
  'https://sf.courts.ca.gov/general-information/judicial-assignments-2026';

export const CA_SF_JUDGES: DirectorySource = {
  key: 'ca-sf-judges',
  state: 'CA',
  name: 'Superior Court of California, County of San Francisco Judicial Assignments',
  publisher: 'Superior Court of California, County of San Francisco',
  url: CA_SF_JUDGES_HOME_URL,
  hosts: ['sf.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: CA_COURTS_TERMS,
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Discovers the current year judicial assignments URL from the San Francisco Superior Court navigation menu and reads sitting Superior Court Judges while excluding commissioners, visiting judges, vacant departments, and courtroom phone numbers.',
};

/** Discovers the newest `/general-information/judicial-assignments-YYYY` link from the SF court menu. */
export function discoverCaSfAssignmentsUrl(
  html: string,
  baseUrl: string = CA_SF_JUDGES_HOME_URL,
): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly year: number }[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    const match = /\/general-information\/judicial-assignments-(\d{4})\b/iu.exec(rawHref);
    if (!match?.[1]) return;
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;
    seen.add(safe);
    candidates.push({ url: safe, year: Number.parseInt(match[1], 10) });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.year - a.year || byteOrder(a.url, b.url));
  return candidates[0]?.url ?? null;
}

/** Parses San Francisco Superior Court judicial assignments HTML tables. */
export function parseCaSfJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'San Francisco County Superior Court Judge';

  for (const tableEl of tables) {
    const trs = $(tableEl).find('tr').toArray();
    if (trs.length < 2) continue;

    let deptIdx = 0;
    let officerIdx = 1;
    let designationIdx = 2;

    const headerCells = $(trs[0])
      .children('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const foundOfficer = headerCells.findIndex((h) => /\b(?:judge|judicial\s+officer)\b/iu.test(h));
    if (foundOfficer >= 0) {
      officerIdx = foundOfficer;
      const foundDept = headerCells.findIndex((h) => /\b(?:dept|department)\b/iu.test(h));
      if (foundDept >= 0) deptIdx = foundDept;
      const foundDesig = headerCells.findIndex((h) => /\bdesignation\b/iu.test(h));
      if (foundDesig >= 0) designationIdx = foundDesig;
    }

    for (let i = 1; i < trs.length; i += 1) {
      const cells = $(trs[i]).children('th, td').toArray();
      if (cells.length <= officerIdx) continue;

      const rawDept = words($(cells[deptIdx]).text());
      const rawOfficer = words($(cells[officerIdx]).text());
      const rawDesig = cells[designationIdx] ? words($(cells[designationIdx]).text()) : '';
      if (rawOfficer === '' || /^(?:judge|judicial\s+officer)$/iu.test(rawOfficer)) continue;
      if (NON_ELECTED_BENCH_RE.test(rawOfficer) || NON_ELECTED_BENCH_RE.test(rawDesig)) continue;

      const cleaned = stripJudgeTitlePrefix(rawOfficer);
      if (cleaned === '' || isBlockedJudgeText(cleaned)) continue;
      const holder = parseJudgeName(cleaned);
      if (holder === null) {
        unread.push(rawOfficer);
        continue;
      }

      const key = holder.full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const deptMatch = /\b(\d{1,3}[A-Z]?)\b/u.exec(rawDept);
      const seat = deptMatch?.[1] ? `Department ${deptMatch[1]}` : null;
      const role = roleFromText(`${rawOfficer} ${rawDesig}`);

      // San Francisco's Superior Court is modeled at the state template level (`state:CA`)
      // because San Francisco is a consolidated city-county.
      rows.push(
        directoryRow({
          directory: CA_SF_JUDGES.key,
          unit: { state: 'CA', name: 'California', kind: null, county: null },
          officeTitle,
          bodyName: 'Superior Court of California, County of San Francisco',
          seat,
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle}${seat ? ` (${seat})` : ''}: ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  return { rows: sortRowsByHolder(rows), unread };
}

export async function readCaSfJudges(
  ctx: RunContext,
  opts?: { readonly homeUrl?: string; readonly assignmentsUrl?: string },
): Promise<DirectoryRead> {
  let targetUrl = opts?.assignmentsUrl ?? null;
  let documents = 0;

  if (targetUrl === null) {
    const home = await fetchBody(ctx, opts?.homeUrl ?? CA_SF_JUDGES_HOME_URL, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'CA',
    });
    if (home.kind === 'ok') {
      documents += 1;
      targetUrl =
        discoverCaSfAssignmentsUrl(new TextDecoder().decode(home.bytes), home.finalUrl) ??
        CA_SF_JUDGES_FALLBACK_URL;
    } else {
      targetUrl = CA_SF_JUDGES_FALLBACK_URL;
    }
  }

  const page = await fetchBody(ctx, targetUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (page.kind !== 'ok') return readFailure(CA_SF_JUDGES.key, page);
  documents += 1;

  const parsed = parseCaSfJudgesHtml(new TextDecoder().decode(page.bytes), {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory: CA_SF_JUDGES.key, url: page.finalUrl };

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_SF_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

// --- 2. Santa Clara County Superior Court (7 courthouse pages) ---

export const CA_SANTACLARA_LOCATIONS: readonly string[] = [
  'https://santaclara.courts.ca.gov/location/downtown-superior-court-dts',
  'https://santaclara.courts.ca.gov/location/family-justice-center-courthouse-fjcc',
  'https://santaclara.courts.ca.gov/location/hall-justice-hoj',
  'https://santaclara.courts.ca.gov/location/juvenile-justice-courthouse',
  'https://santaclara.courts.ca.gov/location/old-courthouse',
  'https://santaclara.courts.ca.gov/location/palo-alto-courthouse',
  'https://santaclara.courts.ca.gov/location/south-county-morgan-hill-courthouse',
];

export const CA_SANTACLARA_JUDGES: DirectorySource = {
  key: 'ca-santaclara-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Santa Clara Judicial Officers',
  publisher: 'Superior Court of California, County of Santa Clara',
  url: 'https://santaclara.courts.ca.gov/general-information/locations-contact-info/santa-clara-county-courthouse-locations',
  hosts: ['santaclara.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: CA_COURTS_TERMS,
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Reads sitting elected Santa Clara County Superior Court Judges across the seven courthouse department pages while skipping commissioners, visiting judges, and vacant departments.',
};

const SC_DEPT_LINE_RE =
  /^Department\s+([0-9A-Z-]+)\s*[:–—-]\s*(?:(?:The\s+)?Honorable|Hon\.?|Judge)\s+(.+)$/iu;

/** Parses one Santa Clara County Superior Court courthouse location page. */
export function parseCaSantaClaraJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const root = $('main').first().length > 0 ? $('main').first() : $('body');

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Santa Clara County Superior Court Judge';

  root.find('p, h2, h3, h4, li, td').each((_, el) => {
    const text = words($(el).text());
    if (text === '' || text.length > 160) return;
    const match = SC_DEPT_LINE_RE.exec(text);
    if (!match?.[1] || !match[2]) return;
    if (NON_ELECTED_BENCH_RE.test(text)) return;

    const dept = match[1];
    const nameRaw = words(match[2].split(/\s*[|•–—]\s*/u)[0] ?? '');
    const cleaned = stripJudgeTitlePrefix(nameRaw);
    if (cleaned === '' || isBlockedJudgeText(cleaned)) return;

    const holder = parseJudgeName(cleaned);
    if (holder === null) {
      unread.push(text);
      return;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const seat = `Department ${dept}`;
    rows.push(
      directoryRow({
        directory: CA_SANTACLARA_JUDGES.key,
        unit: { state: 'CA', name: 'Santa Clara County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Santa Clara',
        seat,
        holder,
        role: roleFromText(match[2]),
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} (${seat}): ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  });

  return { rows: sortRowsByHolder(rows), unread };
}

export async function readCaSantaClaraJudges(
  ctx: RunContext,
  opts?: { readonly urls?: readonly string[] },
): Promise<DirectoryRead> {
  const urls = opts?.urls ?? CA_SANTACLARA_LOCATIONS;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const seen = new Set<string>();
  let documents = 0;

  for (const url of urls) {
    const body = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_BYTES, state: 'CA' });
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 1;
    const parsed = parseCaSantaClaraJudgesHtml(new TextDecoder().decode(body.bytes), {
      sourceUrl: body.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(url);
      continue;
    }
    for (const row of parsed.rows) {
      const key = row.holder?.full.toLowerCase() ?? '';
      if (key === '' || seen.has(key)) continue;
      seen.add(key);
      allRows.push(row);
    }
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: CA_SANTACLARA_JUDGES.key,
        url: refused[0] ?? CA_SANTACLARA_JUDGES.url,
        status: null,
      };
    }
    return { kind: 'format', directory: CA_SANTACLARA_JUDGES.key, url: CA_SANTACLARA_JUDGES.url };
  }

  const cleaned = cleanRows(sortRowsByHolder(allRows));
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: CA_SANTACLARA_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}

// --- 3. Placer County Superior Court ---

export const CA_PLACER_JUDGES_URL =
  'https://www.placer.courts.ca.gov/general-information/judicial-assignments';

export const CA_PLACER_JUDGES: DirectorySource = {
  key: 'ca-placer-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Placer Judicial Assignments',
  publisher: 'Superior Court of California, County of Placer',
  url: CA_PLACER_JUDGES_URL,
  hosts: ['www.placer.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: CA_COURTS_TERMS,
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Placer County Superior Court Judicial Directory table covering sitting elected Superior Court Judges (11 statutory seats); skips commissioners and vacant seats.',
};

/** Parses the Placer County Superior Court Judicial Directory table. */
export function parseCaPlacerJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Placer County Superior Court Judge';

  for (const tableEl of tables) {
    const trs = $(tableEl).find('tr').toArray();
    if (trs.length < 2) continue;
    const headers = $(trs[0])
      .children('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const officerIdx = headers.findIndex((h) => /\bjudicial\s+officer/iu.test(h));
    if (officerIdx < 0) continue;
    const deptIdx = headers.findIndex((h) => /\bdepartment/iu.test(h));

    for (let i = 1; i < trs.length; i += 1) {
      const cells = $(trs[i]).children('th, td').toArray();
      if (cells.length <= officerIdx) continue;
      const rawOfficer = words($(cells[officerIdx]).text());
      const rawDept = deptIdx >= 0 && cells[deptIdx] ? words($(cells[deptIdx]).text()) : '';
      if (rawOfficer === '' || NON_ELECTED_BENCH_RE.test(rawOfficer)) continue;
      if (!/\b(?:hon\.?|honorable|judge)\b/iu.test(rawOfficer)) continue;

      const cleaned = stripJudgeTitlePrefix(rawOfficer);
      if (cleaned === '' || isBlockedJudgeText(cleaned)) continue;
      const holder = parseJudgeName(cleaned);
      if (holder === null) {
        unread.push(rawOfficer);
        continue;
      }

      const key = holder.full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const deptMatch = /\b(\d{1,3}[A-Z]?)\b/u.exec(rawDept);
      const seat = deptMatch?.[1] ? `Department ${deptMatch[1]}` : null;
      rows.push(
        directoryRow({
          directory: CA_PLACER_JUDGES.key,
          unit: { state: 'CA', name: 'Placer County', kind: 'county', county: null },
          officeTitle,
          bodyName: 'Superior Court of California, County of Placer',
          seat,
          holder,
          role: roleFromText(rawOfficer),
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle}${seat ? ` (${seat})` : ''}: ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  return { rows: sortRowsByHolder(rows), unread };
}

export async function readCaPlacerJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_PLACER_JUDGES_URL;
  const body = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_BYTES, state: 'CA' });
  if (body.kind !== 'ok') return readFailure(CA_PLACER_JUDGES.key, body);

  const parsed = parseCaPlacerJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory: CA_PLACER_JUDGES.key, url };

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_PLACER_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

// --- 4. Butte County Superior Court (annual judicial assignments order PDF) ---

export const CA_BUTTE_JUDGES_URL =
  'https://www.butte.courts.ca.gov/general-information/judicial-assignments';

export const CA_BUTTE_JUDGES: DirectorySource = {
  key: 'ca-butte-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Butte Judicial Assignments Order',
  publisher: 'Superior Court of California, County of Butte',
  url: CA_BUTTE_JUDGES_URL,
  hosts: ['www.butte.courts.ca.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: CA_COURTS_TERMS,
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Discovers the newest annual Butte County Superior Court Order for Judicial Assignments PDF and extracts sitting Superior Court Judges (11 statutory seats) while skipping commissioners and vacant departments.',
};

/** Discovers the newest judicial assignments order PDF URL from Butte County Superior Court. */
export function discoverCaButteOrderPdfUrl(
  html: string,
  baseUrl: string = CA_BUTTE_JUDGES_URL,
): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly year: number }[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (!/\.pdf(?:\?.*)?$/iu.test(rawHref)) return;
    const text = words($(el).text());
    if (!/(?:assignment|order|judicial)/iu.test(`${rawHref} ${text}`)) return;
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;
    seen.add(safe);
    const years = [...`${safe} ${text}`.matchAll(/\b(20[2-3]\d)\b/gu)].map((m) => Number(m[1]));
    const year = years.length > 0 ? Math.max(...years) : 0;
    candidates.push({ url: safe, year });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.year - a.year || byteOrder(a.url, b.url));
  return candidates[0]?.url ?? null;
}

/** Parses extracted text lines from a Butte County Superior Court Judicial Assignments order PDF. */
export function parseCaButteJudgesLines(
  lines: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Butte County Superior Court Judge';

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || NON_ELECTED_BENCH_RE.test(line)) continue;

    const judgeMatch =
      /\b(?:(?:The\s+)?Honorable|Hon\.?|Judge)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})\b/u.exec(
        line,
      );
    if (!judgeMatch?.[1]) continue;

    const cleaned = stripJudgeTitlePrefix(judgeMatch[1]);
    if (cleaned === '' || isBlockedJudgeText(cleaned)) continue;
    const holder = parseJudgeName(cleaned);
    if (holder === null) {
      unread.push(line);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const deptMatch = /\b(?:Dept\.?|Department)\s+([0-9A-Z-]+)\b/iu.exec(line);
    const seat = deptMatch?.[1] ? `Department ${deptMatch[1]}` : null;
    rows.push(
      directoryRow({
        directory: CA_BUTTE_JUDGES.key,
        unit: { state: 'CA', name: 'Butte County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Butte',
        seat,
        holder,
        role: roleFromText(line),
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}${seat ? ` (${seat})` : ''}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  return { rows: sortRowsByHolder(rows), unread };
}

export async function readCaButteJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const landingUrl = opts?.url ?? CA_BUTTE_JUDGES_URL;
  const landing = await fetchBody(ctx, landingUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (landing.kind !== 'ok') return readFailure(CA_BUTTE_JUDGES.key, landing);

  const pdfUrl = discoverCaButteOrderPdfUrl(
    new TextDecoder().decode(landing.bytes),
    landing.finalUrl,
  );
  if (pdfUrl === null) return { kind: 'format', directory: CA_BUTTE_JUDGES.key, url: landingUrl };

  const pdf = await streamTransient(ctx, pdfUrl, 'CA', MAX_BYTES);
  if (pdf.kind !== 'ok') return readFailure(CA_BUTTE_JUDGES.key, pdf);
  if (!isPdfBytes(pdf.bytes)) {
    return { kind: 'format', directory: CA_BUTTE_JUDGES.key, url: pdf.finalUrl };
  }

  const pageLines = await pdfPageLines(pdf.bytes);
  const parsed = parseCaButteJudgesLines(
    pageLines.flatMap((page) => page.map((line) => line.map((item) => item.str).join(' '))),
    { sourceUrl: pdf.finalUrl, readOn: ctx.today },
  );
  if (parsed === null) return { kind: 'format', directory: CA_BUTTE_JUDGES.key, url: pdf.finalUrl };

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_BUTTE_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

// --- 5. Tuolumne County Superior Court ---

export const CA_TUOLUMNE_JUDGES_URL =
  'https://www.tuolumne.courts.ca.gov/general-information/judicial-assignments';

export const CA_TUOLUMNE_JUDGES: DirectorySource = {
  key: 'ca-tuolumne-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Tuolumne Judicial Assignments',
  publisher: 'Superior Court of California, County of Tuolumne',
  url: CA_TUOLUMNE_JUDGES_URL,
  hosts: ['www.tuolumne.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: CA_COURTS_TERMS,
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Tuolumne County Superior Court Judicial Assignments headings covering sitting elected Superior Court Judges (4 statutory seats); excludes commissioners.',
};

/** Parses Tuolumne County Superior Court judicial assignments headings. */
export function parseCaTuolumneJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const root = $('main').first().length > 0 ? $('main').first() : $('body');

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Tuolumne County Superior Court Judge';

  for (const el of root.find('h2, h3, h4').toArray()) {
    const text = words($(el).text());
    if (text === '') continue;
    if (/^Former\s+Judges\b/iu.test(text)) break;
    if (NON_ELECTED_BENCH_RE.test(text)) continue;
    if (!/\b(?:hon\.?|honorable|judge)\b/iu.test(text)) continue;

    const cleaned = stripJudgeTitlePrefix(text);
    if (cleaned === '' || isBlockedJudgeText(cleaned)) continue;
    const holder = parseJudgeName(cleaned);
    if (holder === null) {
      unread.push(text);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_TUOLUMNE_JUDGES.key,
        unit: { state: 'CA', name: 'Tuolumne County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Tuolumne',
        seat: null,
        holder,
        role: roleFromText(text),
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  return { rows: sortRowsByHolder(rows), unread };
}

export async function readCaTuolumneJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_TUOLUMNE_JUDGES_URL;
  const body = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_BYTES, state: 'CA' });
  if (body.kind !== 'ok') return readFailure(CA_TUOLUMNE_JUDGES.key, body);

  const parsed = parseCaTuolumneJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory: CA_TUOLUMNE_JUDGES.key, url };

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_TUOLUMNE_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

// --- 6. Glenn County Superior Court ---

export const CA_GLENN_JUDGES_URL =
  'https://www.glenn.courts.ca.gov/general-information/judicial-assignments';

export const CA_GLENN_JUDGES: DirectorySource = {
  key: 'ca-glenn-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Glenn Judicial Assignments',
  publisher: 'Superior Court of California, County of Glenn',
  url: CA_GLENN_JUDGES_URL,
  hosts: ['www.glenn.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: CA_COURTS_TERMS,
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Glenn County Superior Court Judicial Assignments headings covering sitting elected Superior Court Judges (2 statutory seats); excludes commissioners and former judges.',
};

/** Parses Glenn County Superior Court judicial assignments headings. */
export function parseCaGlennJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const root = $('main').first().length > 0 ? $('main').first() : $('body');

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Glenn County Superior Court Judge';

  for (const el of root.find('h2, h3, h4').toArray()) {
    const text = words($(el).text());
    if (text === '') continue;
    if (/^Former\s+Judges\b/iu.test(text)) break;
    if (NON_ELECTED_BENCH_RE.test(text)) continue;
    if (!/\b(?:hon\.?|honorable|judge)\b/iu.test(text)) continue;

    const cleaned = stripJudgeTitlePrefix(text);
    if (cleaned === '' || isBlockedJudgeText(cleaned)) continue;
    const holder = parseJudgeName(cleaned);
    if (holder === null) {
      unread.push(text);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_GLENN_JUDGES.key,
        unit: { state: 'CA', name: 'Glenn County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Glenn',
        seat: null,
        holder,
        role: roleFromText(text),
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  return { rows: sortRowsByHolder(rows), unread };
}

export async function readCaGlennJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_GLENN_JUDGES_URL;
  const body = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_BYTES, state: 'CA' });
  if (body.kind !== 'ok') return readFailure(CA_GLENN_JUDGES.key, body);

  const parsed = parseCaGlennJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory: CA_GLENN_JUDGES.key, url };

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_GLENN_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
