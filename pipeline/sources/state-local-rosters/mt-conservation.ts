// Montana sitting elected Conservation District supervisors, official district websites, and
// board meeting schedules from the Montana Conservation District Directory PDF
// (`https://macdnet.org/wp-content/uploads/2026/10/MACD_CDDirectory_PUBLICVERSION-2.pdf`),
// published jointly with the Montana Department of Natural Resources and Conservation (DNRC) and
// the Montana Association of Conservation Districts (MACD).
//
// Under Mont. Code Ann. § 76-15-311, Montana conservation districts are governed by elected
// supervisors plus optional municipality-appointed Urban Supervisors. This adapter excludes all
// `Urban Supervisor`, `Associate Supervisor`, and staff entries and strips all phone numbers,
// email addresses, and street addresses at parse.
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['mt-conservation-supervisors'] as const;

export const MT_CONSERVATION_URL =
  'https://macdnet.org/wp-content/uploads/2026/10/MACD_CDDirectory_PUBLICVERSION-2.pdf';

export const MT_CONSERVATION_SUPERVISORS: DirectorySource = {
  key: 'mt-conservation-supervisors',
  state: 'MT',
  name: 'Montana State Conservation District Directory',
  publisher: 'Montana Association of Conservation Districts',
  url: MT_CONSERVATION_URL,
  hosts: ['macdnet.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://macdnet.org/privacy-policy/',
    sentence:
      'The MACD Privacy Policy addresses site comment spam filtering only and places no restriction on reading or reusing the public Montana Conservation District Directory co-published with Montana DNRC.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'unitSite', 'meetingSchedule'],
  notes:
    'Public 2026 Montana State Conservation District Directory PDF covering all 58 Montana conservation districts. Extracts only elected supervisors (excluding appointed Urban Supervisors, Associate Supervisors, and staff), official district websites, and sanitized meeting schedules; phone numbers, emails, and addresses are stripped at parse.',
};

const MAX_PDF_BYTES = 20_000_000;
const SAME_LINE_Y = 3;
const STOP_SECTION_RE =
  /^(?:ASSOCIATE\s+SUPERVISORS?|DISTRICT\s+(?:STAFF|ADMINISTRATOR)|STAFF|NRCS\s+STAFF|ADVISORY|EMPLOYEES?|PERSONNEL)\b/iu;
const APPOINTED_OR_NON_ELECTED_RE =
  /\b(?:urban\s+supervisor|associate\s+supervisor|associate|appointed|vacan(?:t|cy)|open|unfilled|tbd|pending|staff|administrator|clerk|coordinator|technician|secretary\s+only)\b/iu;
const ROLE_SUFFIX_RE =
  /,\s*(Chair(?:man|woman|person)?|Co-Chair|Vice[\s-]Chair(?:man|woman|person)?|Treasurer|Secretary(?:[\s/-]Treasurer)?)$/iu;
const GEN_SUFFIX_RE = /^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/u;
const KNOWN_OFFICER_ROLE_RE =
  /^(?:Chair(?:man|woman|person)?|Co-Chair|Vice[\s-]Chair(?:man|woman|person)?|Treasurer|Secretary(?:[\s/-]Treasurer)?)\b/iu;
const URL_TOKEN_RE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s·,;]*)?/giu;
const BLOCKED_SITE_HOSTS = new Set([
  'macdnet.org',
  'dnrc.mt.gov',
  'mt.gov',
  'nrcs.usda.gov',
  'usda.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
]);
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseDistrict(raw: string): string {
  const cleaned = words(raw);
  if (/[a-z]/u.test(cleaned)) return cleaned;
  const minor = new Set(['of', 'and', 'the', 'in', 'at']);
  return cleaned
    .split(' ')
    .map((token, idx) => {
      const lower = token.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return token
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join('-');
    })
    .join(' ');
}

function groupLines(items: readonly PdfItem[]): string[] {
  const sorted = [...items].sort((a, b) =>
    Math.abs(b.y - a.y) > SAME_LINE_Y ? b.y - a.y : a.x - b.x,
  );
  const groups: PdfItem[][] = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last !== undefined && Math.abs((last[0]?.y ?? 0) - item.y) <= SAME_LINE_Y) {
      last.push(item);
    } else {
      groups.push([item]);
    }
  }
  return groups
    .map((line) =>
      words(
        line
          .sort((a, b) => a.x - b.x)
          .map((item) => item.str)
          .join(' '),
      ),
    )
    .filter((line) => line !== '');
}

function extractWebsite(lines: readonly string[]): string | null {
  for (const line of lines) {
    // Strip email tokens before scanning for website URLs.
    const withoutEmails = line.replace(/\S+@\S+/gu, ' ');
    for (const match of withoutEmails.matchAll(URL_TOKEN_RE)) {
      const candidate = match[0];
      if (!candidate || !/\.(?:org|gov|us|com|net|mt\.gov)(?:\/|$)/iu.test(candidate)) continue;
      const url = officialUrl(candidate);
      if (url === null) continue;
      const host = new URL(url).hostname.toLowerCase();
      let blocked = false;
      for (const b of BLOCKED_SITE_HOSTS) {
        if (host === b || host.endsWith(`.${b}`)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return url;
    }
  }
  return null;
}

function extractMeeting(lines: readonly string[]): string | null {
  const line = lines.find((l) => /^Meeting\s*:/iu.test(l));
  if (line === undefined) return null;
  const body = words(line.replace(/^Meeting\s*:/iu, ''));
  if (body === '' || body.length > 160 || looksPersonal(body)) return null;
  return body;
}

/**
 * Parses positioned PDF text items from the Montana State Conservation District Directory into
 * `DirectoryRow` entries for sitting elected supervisors.
 */
export function parseMtConservationPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenKeys = new Set<string>();
  let districtPages = 0;

  for (const page of pages) {
    const lines = groupLines(page);
    const boardIdx = lines.findIndex((line) => /^BOARD\s+OF\s+SUPERVISORS$/iu.test(line));
    if (boardIdx < 0) continue;

    const headerLines = lines.slice(0, boardIdx);
    const distLine = headerLines.find(
      (line) =>
        /CONSERVATION\s+DISTRICT$/iu.test(line) &&
        !/^MONTANA\s+CONSERVATION\s+DISTRICTS/iu.test(line),
    );
    if (distLine === undefined) continue;

    districtPages += 1;
    const unitName = titleCaseDistrict(distLine);
    const unitSite = extractWebsite(headerLines);
    const meetingSchedule = extractMeeting(headerLines);

    for (const rawLine of lines.slice(boardIdx + 1)) {
      if (STOP_SECTION_RE.test(rawLine)) break;
      if (/^(?:MACD|NRCS|MONTANA\s+CONSERVATION|Serving\s+Montana|\d{1,3})$/iu.test(rawLine)) {
        continue;
      }

      // Strip dot leaders, phone numbers, and "With CD Since YYYY" tenure annotations.
      const beforeTenure = rawLine
        .replace(/\s*\.{2,}.*$/u, '')
        .replace(/\s*(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}.*$/u, '')
        .replace(/\s*[·•|-]\s*With\s+CD\s+since.*$/iu, '')
        .trim();

      if (beforeTenure === '' || !/[A-Za-z]/u.test(beforeTenure)) continue;
      if (APPOINTED_OR_NON_ELECTED_RE.test(beforeTenure)) continue;
      // Skip lines that are clearly non-person headers or addresses.
      if (looksPersonal(beforeTenure)) continue;

      let role: string | null = null;
      let nameText = beforeTenure;
      const roleMatch = ROLE_SUFFIX_RE.exec(nameText);
      if (roleMatch?.[1]) {
        role = words(roleMatch[1]);
        nameText = nameText.slice(0, roleMatch.index).trim();
      } else if (nameText.includes(',')) {
        const commaIdx = nameText.indexOf(',');
        const left = words(nameText.slice(0, commaIdx));
        const right = words(nameText.slice(commaIdx + 1));
        if (!GEN_SUFFIX_RE.test(right)) {
          nameText = left;
          const officerMatch = KNOWN_OFFICER_ROLE_RE.exec(right);
          if (officerMatch?.[0]) role = words(officerMatch[0]);
        }
      }
      // Clean trailing punctuation left after role removal.
      nameText = words(nameText.replace(/[·•,;:\s-]+$/u, ''));
      if (nameText === '') continue;

      const holder = holderName(nameText);
      if (holder === null || hasUnsafeComma(nameText, holder)) {
        unread.push(`${unitName} | ${nameText}`);
        continue;
      }

      const dedupeKey = `${unitName.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const quoteParts = [unitName, 'Supervisor', holder.full];
      if (role !== null) quoteParts.push(role);

      rows.push(
        directoryRow({
          directory: MT_CONSERVATION_SUPERVISORS.key,
          unit: { state: 'MT', name: unitName, kind: 'special_district', county: null },
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          holder,
          role,
          selection: 'elected',
          unitSite,
          meetingSchedule,
          sourceUrl: source.sourceUrl,
          quote: quoteParts.join(' | '),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (districtPages === 0 || rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Montana State Conservation District Directory PDF. */
export async function readMtConservationSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_CONSERVATION_SUPERVISORS.key;
  const file = await fetchBody(ctx, MT_CONSERVATION_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'MT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: PdfItem[][];
  try {
    pages = await pdfItems(file.bytes);
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseMtConservationPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
