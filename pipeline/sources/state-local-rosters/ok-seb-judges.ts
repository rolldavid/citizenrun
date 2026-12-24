// Oklahoma sitting elected Supreme Court Justices, Court of Criminal Appeals Judges, Court of
// Civil Appeals Judges, District Judges, and Associate District Judges from the Oklahoma State
// Election Board Roster archive (`oklahoma.gov/elections/candidates/state-and-county-officer-roster-archive.html`).
//
// Reads the latest roster PDF linked from the official archive page, parses ONLY the five judicial
// sections (Supreme Court, Court of Criminal Appeals, Court of Civil Appeals, District Judges, and
// Associate District Judges), skips vacant seats, and discards residential cities at parse.
import { load } from 'cheerio';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ok-seb-judges'] as const;

export const OK_SEB_ARCHIVE_URL =
  'https://oklahoma.gov/elections/candidates/state-and-county-officer-roster-archive.html';

export const OK_SEB_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OK',
  name: 'Oklahoma State Election Board Judicial Roster (Appellate, District & Associate District Judges)',
  publisher: 'Oklahoma State Election Board',
  url: OK_SEB_ARCHIVE_URL,
  hosts: ['oklahoma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://oklahoma.gov/about/policies.html',
    sentence:
      'State of Oklahoma web policies place no restriction on automated reading or noncommercial civic reuse of official public election rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Discovers the current official Oklahoma State Election Board roster PDF from the archive page and extracts sitting Supreme Court Justices, Court of Criminal Appeals Judges, Court of Civil Appeals Judges, District Judges, and Associate District Judges. Excludes vacant seats and residential cities.',
};

const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  leflore: 'Le Flore County',
  'le flore': 'Le Flore County',
  'roger mills': 'Roger Mills County',
});

// Single-county District Judge offices modeled at county level in the Oklahoma courts template.
const COUNTY_LEVEL_DISTRICT_OFFICES: Readonly<Record<string, string>> = Object.freeze({
  '7-5': 'Oklahoma County',
  '7-6': 'Oklahoma County',
  '7-7': 'Oklahoma County',
  '7-8': 'Oklahoma County',
  '7-13': 'Oklahoma County',
  '7-14': 'Oklahoma County',
  '7-15': 'Oklahoma County',
  '10-1': 'Osage County',
  '12-3': 'Rogers County',
  '19-1': 'Bryan County',
  '26-1': 'Canadian County',
  '26-2': 'Canadian County',
});

function canonicalOkCounty(raw: string): string {
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  const special = COUNTY_CANONICAL[cleaned.toLowerCase()];
  return special ?? `${cleaned} County`;
}

function stripCityAndNormalize(raw: string): string {
  const cleaned = words(raw);
  // Drop trailing ", <City>" or ", Restricted" while preserving ", Jr.", ", Sr.", ", III", ", IV".
  const withoutCity = cleaned.replace(/,\s*[^,]+$/u, '');
  return words(withoutCity)
    .replace(/\b([A-Z])\s+(?=[A-Z][a-z])/gu, '$1. ')
    .replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.')
    .replace(/,?\s+(II|III|IV|V|VI)\s*$/u, ', $1')
    .replace(/\s+,/gu, ',')
    .trim();
}

/** Finds the latest officer roster PDF link on the Oklahoma State Election Board archive page. */
export function findOkSebRosterPdfUrl(
  html: string,
  baseUrl: string = OK_SEB_ARCHIVE_URL,
): string | null {
  const $ = load(html);
  const candidates: Array<{ readonly year: number; readonly url: string }> = [];
  $('a[href]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    if (!/officer-roster-(20\d\d)\.pdf$/iu.test(href)) return;
    const yearMatch = /officer-roster-(20\d\d)\.pdf$/iu.exec(href);
    const year = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : 0;
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.hostname !== 'oklahoma.gov') return;
      resolved.protocol = 'https:';
      candidates.push({ year, url: resolved.toString() });
    } catch {
      // ignore malformed href
    }
  });
  candidates.sort((a, b) => b.year - a.year || byteOrder(a.url, b.url));
  return candidates[0]?.url ?? null;
}

type JudicialSection = 'supreme' | 'cca' | 'civil' | 'district' | 'associate' | null;

/** Parses the five judicial sections of the Oklahoma State Election Board roster PDF text. */
export function parseOkSebJudgesText(
  text: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const lines = text
    .split(/[\r\n\f]+/u)
    .map((line) => words(line))
    .filter((line) => line !== '');

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let section: JudicialSection = null;
  let pendingOffice: {
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly unit: DirectoryRow['unit'];
  } | null = null;

  const emitRow = (
    officeTitle: string,
    bodyName: string,
    unit: DirectoryRow['unit'],
    rawNameWithCity: string,
  ): void => {
    if (isBlockedJudgeText(rawNameWithCity)) return;
    const normalized = stripCityAndNormalize(rawNameWithCity);
    const holder = parseJudgeName(normalized);
    if (holder === null) {
      unread.push(`${officeTitle} | ${normalized}`);
      return;
    }
    const dedupKey = `${unit.name}|${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: OK_SEB_JUDGES.key,
        unit,
        officeTitle,
        bodyName,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  };

  for (const line of lines) {
    if (/^\d{1,2}$/u.test(line)) continue;

    if (/^JUSTICES OF THE SUPREME COURT$/iu.test(line)) {
      section = 'supreme';
      pendingOffice = null;
      continue;
    }
    if (/^JUDGES OF THE COURT OF CRIMINAL APPEALS$/iu.test(line)) {
      section = 'cca';
      pendingOffice = null;
      continue;
    }
    if (/^JUDGES OF THE COURT OF CIVIL APPEALS$/iu.test(line)) {
      section = 'civil';
      pendingOffice = null;
      continue;
    }
    if (/^DISTRICT JUDGES$/iu.test(line)) {
      section = 'district';
      pendingOffice = null;
      continue;
    }
    if (/^ASSOCIATE DISTRICT JUDGES$/iu.test(line)) {
      section = 'associate';
      pendingOffice = null;
      continue;
    }
    if (/^STATE SENATORS$/iu.test(line) || /^STATE REPRESENTATIVES$/iu.test(line)) {
      section = null;
      pendingOffice = null;
      continue;
    }

    if (section === null) continue;

    if (section === 'supreme' || section === 'cca') {
      const m = /^District\s+(\d+)\s*[-–—]\s*(.+)$/iu.exec(line);
      if (!m?.[1] || !m[2]) continue;
      const officeTitle =
        section === 'supreme'
          ? `Justice of the Supreme Court, District ${m[1]}`
          : `Judge of the Court of Criminal Appeals, District ${m[1]}`;
      const bodyName =
        section === 'supreme' ? 'Supreme Court of Oklahoma' : 'Oklahoma Court of Criminal Appeals';
      emitRow(
        officeTitle,
        bodyName,
        { state: 'OK', name: 'Oklahoma', kind: null, county: null },
        m[2],
      );
      continue;
    }

    if (section === 'civil') {
      const hdr = /^District\s+(\d+),\s*Office\s+(\d+)$/iu.exec(line);
      if (hdr?.[1] && hdr[2]) {
        pendingOffice = {
          officeTitle: `Judge of the Court of Civil Appeals, District ${hdr[1]}, Office ${hdr[2]}`,
          bodyName: 'Oklahoma Court of Civil Appeals',
          unit: { state: 'OK', name: 'Oklahoma', kind: null, county: null },
        };
        continue;
      }
      if (pendingOffice !== null) {
        emitRow(pendingOffice.officeTitle, pendingOffice.bodyName, pendingOffice.unit, line);
        pendingOffice = null;
      }
      continue;
    }

    if (section === 'district') {
      const hdr = /^District\s+(\d+),\s*Office\s+(\d+)\s*[-–—]\s*.+$/iu.exec(line);
      if (hdr?.[1] && hdr[2]) {
        const key = `${hdr[1]}-${hdr[2]}`;
        const countyName = COUNTY_LEVEL_DISTRICT_OFFICES[key];
        pendingOffice = {
          officeTitle: `District Judge, District ${hdr[1]}, Office ${hdr[2]}`,
          bodyName: `Oklahoma District Court, District ${hdr[1]}`,
          unit:
            countyName !== undefined
              ? { state: 'OK', name: countyName, kind: 'county', county: null }
              : { state: 'OK', name: 'Oklahoma', kind: null, county: null },
        };
        continue;
      }
      if (pendingOffice !== null) {
        emitRow(pendingOffice.officeTitle, pendingOffice.bodyName, pendingOffice.unit, line);
        pendingOffice = null;
      }
      continue;
    }

    const m = /^([A-Za-z][A-Za-z .'-]{1,28}\s+County)\s*[-–—]\s*(.+)$/iu.exec(line);
    if (!m?.[1] || !m[2]) continue;
    const county = canonicalOkCounty(m[1]);
    emitRow(
      `${county} Associate District Judge`,
      `${county} District Court`,
      { state: 'OK', name: county, kind: 'county', county: null },
      m[2],
    );
  }

  if (rows.length === 0) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches the Oklahoma State Election Board archive page and parses the judicial roster PDF. */
export async function readOkSebJudges(
  ctx: RunContext,
  opts?: { readonly archiveUrl?: string },
): Promise<DirectoryRead> {
  const archiveUrl = opts?.archiveUrl ?? OK_SEB_ARCHIVE_URL;
  const archiveBody = await fetchBody(ctx, archiveUrl, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'OK',
  });
  if (archiveBody.kind !== 'ok') {
    return readFailure(OK_SEB_JUDGES.key, archiveBody);
  }

  const pdfUrl = findOkSebRosterPdfUrl(
    new TextDecoder().decode(archiveBody.bytes),
    archiveBody.finalUrl,
  );
  if (pdfUrl === null) {
    return { kind: 'format', directory: OK_SEB_JUDGES.key, url: archiveUrl };
  }

  const pdfBody = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'OK',
  });
  if (pdfBody.kind !== 'ok') {
    return readFailure(OK_SEB_JUDGES.key, pdfBody);
  }

  let text: string;
  try {
    const extracted = await extractPdfText(pdfBody.bytes);
    text = extracted.text;
  } catch {
    return { kind: 'format', directory: OK_SEB_JUDGES.key, url: pdfUrl };
  }

  const parsed = parseOkSebJudgesText(text, {
    sourceUrl: pdfBody.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: OK_SEB_JUDGES.key, url: pdfUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: OK_SEB_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
