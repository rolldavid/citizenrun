// Wyoming sitting municipal Mayors and Councilmembers across all 99 Wyoming cities and towns,
// together with official municipal websites, forms of government, and regular meeting schedules,
// from the Wyoming Association of Municipalities Municipal Directory PDF discovered via the
// association's public membership directory page (`https://wyomuni.org/about/membership-directory/`).
//
// Each municipality page prints the municipality heading (`CITY OF ...` / `TOWN OF ...`), county,
// website, form of government, meeting time, and an `ELECTED OFFICIALS` table followed by
// `KEY PERSONNEL`. Only the `ELECTED OFFICIALS` table is read for officeholders; appointed staff
// under `KEY PERSONNEL` and all street addresses, PO boxes, phones, faxes, and emails are dropped
// at parse and every output row passes `cleanRows`.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  FetchFailure,
} from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['wy-wam-municipal'] as const;

export const WY_WAM_PDF_URL =
  'https://wyomuni.org/wp-content/uploads/2026/03/WAM-Directory-2026-rev.3.19.26.pdf';
export const WY_WAM_DIRECTORY_INDEX_URL = 'https://wyomuni.org/about/membership-directory/';
export const WY_MUNICIPAL_MIN = 80;

export const WY_WAM_MUNICIPAL: DirectorySource = {
  key: 'wy-wam-municipal',
  state: 'WY',
  name: 'Wyoming Association of Municipalities 2026 Municipal Directory',
  publisher: 'Wyoming Association of Municipalities',
  url: WY_WAM_PDF_URL,
  hosts: ['wyomuni.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://wyomuni.org/disclaimer-page/',
    sentence:
      'Published disclaimer contains no restriction on automated reading or noncommercial civic reuse.',
    readOn: '2026-12-23',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termEnd',
    'selection',
    'formOfGovernment',
    'meetingSchedule',
    'unitSite',
  ],
  notes:
    '2026 Wyoming Association of Municipalities directory PDF covering Wyoming cities and towns: sitting elected Mayors and Councilmembers with term end years, county, form of government, meeting schedules, and official municipal websites. Appointed Key Personnel and all contact fields are never retained.',
};

const MAX_PDF_BYTES = 40_000_000;
const SAME_LINE_PT = 3.5;
const FOOTER_Y_MAX = 25;

const IsoDateSchema = z.iso.date();

const MUNI_KIND_RE = /^(CITY|TOWN)\s+OF$/iu;
const ELECTED_HEADER_RE = /^ELEC\s*TED\s+OFFICIALS$/iu;
const KEY_PERSONNEL_RE = /^KEY\s+PERSONNEL$/iu;
const TABLE_HEADER_RE = /^(?:Posi\s*J?\s*on|Position)\b/iu;
const YEAR_RE = /^(20\d\d)$/u;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|tbd|tba|unknown|open|unfilled|none|n\/a|interim|acting|mayor|council|commissioner|member|town|city|clerk)\b/iu;

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'wyomuni.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

type TextLine = {
  readonly y: number;
  readonly items: readonly PdfItem[];
  readonly text: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function groupLines(items: readonly PdfItem[]): TextLine[] {
  const sorted = [...items]
    .filter((it) => it.y > FOOTER_Y_MAX && words(it.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfItem[][] = [];
  for (const item of sorted) {
    const line = groups.find((g) => Math.abs((g[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
    if (line === undefined) groups.push([item]);
    else line.push(item);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    return {
      y: g[0]?.y ?? 0,
      items: g,
      text: words(g.map((it) => it.str).join(' ')),
    };
  });
}

function titleCasePlace(raw: string): string {
  const cleaned = words(raw).replace(/\s+J\s+/gu, 'ti');
  return cleaned
    .split(' ')
    .map((tok) => {
      if (tok === '') return tok;
      if (/^[A-Z]{2}$/u.test(tok) && tok !== 'OF') return tok;
      return tok
        .split('-')
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part))
        .join('-');
    })
    .join(' ');
}

function fixLigatures(raw: string): string {
  // WAM's embedded PDF font maps the `ti` ligature glyph to ` J ` (e.g. `Posi J on`, `Pla R e`).
  return words(raw)
    .replace(/\bPla\s+R\s+e\b/gu, 'Platte')
    .replace(/\bSuble\s+R\s+e\b/gu, 'Sublette')
    .replace(/\bPosi\s+J\s+on\b/giu, 'Position')
    .replace(/([a-z])\s+J\s+([a-z])/gu, '$1ti$2')
    .replace(/([a-z])\s+R\s+([a-z])/gu, '$1tt$2');
}

function isOfficialMuniSite(raw: string): string | null {
  if (raw.includes('@') || /\s/u.test(raw)) return null;
  if (!/^(?:https?:\/\/|www\.)/iu.test(raw) && !/\.(?:gov|org|us|com|net)\b/iu.test(raw)) {
    return null;
  }
  const normalized = officialUrl(raw);
  if (normalized === null) return null;
  try {
    const host = new URL(normalized).hostname.toLowerCase();
    for (const blocked of BLOCKED_SITE_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

function cleanPersonName(raw: string): string {
  return fixLigatures(raw)
    .replace(/^(?:Hon\.?|Dr\.?|Rev\.?)\s+/iu, '')
    .replace(/\s+,/gu, ',')
    .replace(/,\s*$/u, '')
    .trim();
}

function parsePosition(rawPos: string): {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly role: string | null;
} | null {
  const pos = fixLigatures(rawPos);
  if (/^Mayor$/iu.test(pos)) {
    return { officeTitle: 'Mayor', bodyName: 'Council', seat: null, role: null };
  }
  if (/^(?:Vice[- ]?Mayor|Mayor\s+Pro[- ]?Tem)$/iu.test(pos)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'Council',
      seat: null,
      role: pos,
    };
  }
  if (/\b(?:Council|Trustee|Commissioner|Alderman|Alderperson)\b/iu.test(pos)) {
    const seatMatch =
      /\b(Ward\s+[0-9A-Za-z]+|District\s+[0-9A-Za-z]+|Seat\s+[0-9A-Za-z]+|At[- ]Large)\b/iu.exec(
        pos,
      );
    const roleMatch = /\b(President|Vice\s+President|Mayor\s+Pro[- ]?Tem|Vice[- ]?Mayor)\b/iu.exec(
      pos,
    );
    return {
      officeTitle: 'Council Member',
      bodyName: 'Council',
      seat: seatMatch?.[1] ? words(seatMatch[1]) : null,
      role: roleMatch?.[1] ? words(roleMatch[1]) : null,
    };
  }
  return null;
}

/** Parses one municipality profile page of the WAM Directory PDF. */
export function parseWyWamPage(
  items: readonly PdfItem[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  const lines = groupLines(items);
  if (lines.length < 5) return { rows: [], unread: [] };

  // Find `CITY OF` or `TOWN OF` header near the top of the page.
  const kindIdx = lines.findIndex((l) => l.y >= 540 && MUNI_KIND_RE.test(l.text));
  if (kindIdx < 0) return { rows: [], unread: [] };

  const kindMatch = MUNI_KIND_RE.exec(lines[kindIdx]?.text ?? '');
  if (!kindMatch?.[1]) return { rows: [], unread: [] };
  const kind: Extract<DirectoryUnitKind, 'city' | 'town'> =
    kindMatch[1].toLowerCase() === 'city' ? 'city' : 'town';

  // Municipality name sits immediately below `CITY OF` / `TOWN OF` (same left margin).
  const kindLine = lines[kindIdx];
  const nameLine = lines.slice(kindIdx + 1, kindIdx + 4).find((l) => {
    const minX = l.items[0]?.x ?? 999;
    return (
      kindLine !== undefined && l.y >= 530 && Math.abs(minX - (kindLine.items[0]?.x ?? 0)) <= 20
    );
  });
  if (!nameLine) return { rows: [], unread: [] };

  const leftMarginX = kindLine?.items[0]?.x ?? 41;
  const muniName = titleCasePlace(fixLigatures(nameLine.text));
  if (muniName === '' || /\d/u.test(muniName)) return { rows: [], unread: [] };

  // Find `ELECTED OFFICIALS` section boundaries.
  const electedIdx = lines.findIndex((l) => ELECTED_HEADER_RE.test(l.text));
  if (electedIdx < 0) return { rows: [], unread: [] };

  const keyPersonnelIdx = lines.findIndex(
    (l, idx) => idx > electedIdx && KEY_PERSONNEL_RE.test(l.text),
  );
  const sectionEnd = keyPersonnelIdx >= 0 ? keyPersonnelIdx : lines.length;

  // Read non-PII unit metadata above `ELECTED OFFICIALS`.
  let county: string | null = null;
  let formOfGovernment: string | null = null;
  let meetingSchedule: string | null = null;
  let unitSite: string | null = null;

  for (const line of lines.slice(kindIdx + 1, electedIdx)) {
    // Split line items into left block (x < leftMarginX + 120) and right metadata table.
    const leftItems = line.items.filter((it) => it.x < leftMarginX + 120);
    const rightItems = line.items.filter((it) => it.x >= leftMarginX + 120);

    if (unitSite === null && leftItems.length > 0) {
      const leftText = words(leftItems.map((it) => it.str).join(' '));
      const site = isOfficialMuniSite(leftText);
      if (site !== null) unitSite = site;
    }

    if (rightItems.length >= 2) {
      const label = fixLigatures(rightItems[0]?.str ?? '');
      const val = fixLigatures(
        rightItems
          .slice(1)
          .map((it) => it.str)
          .join(' '),
      );
      if (/^County$/iu.test(label) && val !== '') {
        county = val.replace(/\s+County$/iu, '');
      } else if (/^Form\s+of\s+Gov/iu.test(label) && val !== '') {
        formOfGovernment = val;
      } else if (/^Meeting\s+Time$/iu.test(label) && val !== '') {
        meetingSchedule = val;
      }
    }
  }

  // Locate column anchors from the `Position | Name | Term End` header line inside `ELECTED OFFICIALS`.
  let nameColX = leftMarginX + 100;
  let termColX = leftMarginX + 225;
  let dataStartIdx = electedIdx + 1;

  for (let i = electedIdx + 1; i < Math.min(electedIdx + 4, sectionEnd); i += 1) {
    const hdr = lines[i];
    if (!hdr) continue;
    if (TABLE_HEADER_RE.test(hdr.text) || /\bName\b/u.test(hdr.text)) {
      const nameTok = hdr.items.find((it) => /^Name$/iu.test(words(it.str)));
      const termTok = hdr.items.find((it) => /^Term$/iu.test(words(it.str)));
      if (nameTok) nameColX = nameTok.x - 10;
      if (termTok) termColX = termTok.x - 10;
      dataStartIdx = i + 1;
      break;
    }
  }

  const unit = {
    state: 'WY' as const,
    name: muniName,
    kind,
    county,
  };

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (let i = dataStartIdx; i < sectionEnd; i += 1) {
    const line = lines[i];
    if (!line) continue;
    if (TABLE_HEADER_RE.test(line.text)) continue;

    const posItems = line.items.filter((it) => it.x < nameColX);
    const nameItems = line.items.filter((it) => it.x >= nameColX && it.x < termColX);
    const termItems = line.items.filter((it) => it.x >= termColX);

    const rawPos = words(posItems.map((it) => it.str).join(' '));
    const rawName = words(nameItems.map((it) => it.str).join(' '));
    const rawTerm = words(termItems.map((it) => it.str).join(' '));

    if (rawPos === '' || rawName === '') continue;
    const parsedPos = parsePosition(rawPos);
    if (parsedPos === null) {
      if (!/^(?:Clerk|Treasurer|Attorney|Administrator|Manager|Police|Fire)/iu.test(rawPos)) {
        unread.push(`${muniName} | ${rawPos} | ${rawName}`);
      }
      continue;
    }

    const cleaned = cleanPersonName(rawName);
    if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) continue;

    const holder = holderName(cleaned);
    if (holder === null || hasUnsafeComma(cleaned, holder)) {
      unread.push(`${muniName} | ${parsedPos.officeTitle} | ${rawName}`);
      continue;
    }

    const termMatch = YEAR_RE.exec(rawTerm);
    const termEnd = termMatch?.[1] ?? null;

    const dedupeKey = `${parsedPos.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const quoteParts = [
      `${kind === 'city' ? 'City' : 'Town'} of ${muniName}`,
      parsedPos.officeTitle,
      holder.full,
      ...(termEnd ? [`Term End ${termEnd}`] : []),
    ];

    rows.push(
      directoryRow({
        directory: WY_WAM_MUNICIPAL.key,
        unit,
        officeTitle: parsedPos.officeTitle,
        bodyName: parsedPos.bodyName,
        seat: parsedPos.seat,
        holder,
        role: parsedPos.role,
        termEnd,
        selection: 'elected',
        formOfGovernment,
        meetingSchedule,
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Parses all pages of the WAM 2026 Municipal Directory PDF into `DirectoryRow` records. */
export function parseWyWamPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;

  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const seenUnits = new Set<string>();

  for (const page of pages) {
    const parsed = parseWyWamPage(page, source);
    for (const row of parsed.rows) {
      seenUnits.add(`${row.unit.kind ?? ''}|${row.unit.name.toLowerCase()}`);
      allRows.push(row);
    }
    allUnread.push(...parsed.unread);
  }

  if (seenUnits.size === 0 || allRows.length === 0) return null;

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  return { rows: allRows, unread: allUnread };
}

const ANCHOR_RE = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/giu;
const TAG_RE = /<[^>]+>/gu;

function stripTags(raw: string): string {
  return words(raw.replace(TAG_RE, ' '));
}

function pdfEditionRank(
  url: string,
  label: string,
): { readonly year: number; readonly rev: number } {
  const filename = url.split('/').pop() ?? '';
  const yearMatch = /\b(20\d{2})\b/u.exec(filename) ?? /\b(20\d{2})\b/u.exec(label);
  const year = yearMatch?.[1] ? Number(yearMatch[1]) : 0;
  // Compare trailing revision / publication dates like `rev.3.19.26` or `2.10.26` within the same edition year.
  const dateMatch = /(\d{1,2})\.(\d{1,2})\.(\d{2})(?:\.pdf)?$/iu.exec(filename);
  const rev =
    dateMatch?.[1] && dateMatch[2] && dateMatch[3]
      ? Number(dateMatch[3]) * 10_000 + Number(dateMatch[1]) * 100 + Number(dateMatch[2])
      : 0;
  return { year, rev };
}

/**
 * Selects the newest Wyoming Association of Municipalities Municipal Directory PDF URL from
 * the association's public membership directory page HTML, keeping each PDF's verbatim `href`
 * (never guessing the upload year/month folder). Returns `fallbackUrl` when no matching
 * directory PDF link is found on `wyomuni.org`.
 */
export function selectLatestWyWamDirectoryUrl(
  html: string,
  baseUrl: string = WY_WAM_DIRECTORY_INDEX_URL,
  fallbackUrl: string = WY_WAM_PDF_URL,
): string {
  let best: { readonly year: number; readonly rev: number; readonly url: string } | null = null;
  for (const match of html.matchAll(ANCHOR_RE)) {
    const rawHref = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (rawHref === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
    if (resolved.hostname.toLowerCase() !== 'wyomuni.org') continue;
    if (!/\.pdf$/iu.test(resolved.pathname)) continue;

    const label = stripTags(match[4] ?? '');
    const combined = `${label} ${resolved.pathname}`;
    if (!/\bdirectory\b/iu.test(combined)) continue;
    if (/\b(?:cover|agenda|presentation|partnership|survey)\b/iu.test(combined)) continue;

    const rank = pdfEditionRank(resolved.href, label);
    if (
      best === null ||
      rank.year > best.year ||
      (rank.year === best.year && rank.rev > best.rev)
    ) {
      best = { year: rank.year, rev: rank.rev, url: resolved.href };
    }
  }
  return best?.url ?? fallbackUrl;
}

/** Discovers the newest WAM Municipal Directory PDF from the public directory page when available. */
async function resolveWyWamPdfUrl(ctx: RunContext, indexUrl: string): Promise<string> {
  try {
    const res = await ctx.fetcher.fetch({
      url: indexUrl,
      class: 'adapter',
      maxBytes: 1_000_000,
      state: 'WY',
      transientStream: true,
    });
    if (res.kind !== 'ok') return WY_WAM_PDF_URL;
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) return WY_WAM_PDF_URL;
    return selectLatestWyWamDirectoryUrl(
      new TextDecoder('utf-8').decode(bytes),
      res.finalUrl,
      WY_WAM_PDF_URL,
    );
  } catch {
    return WY_WAM_PDF_URL;
  }
}

/** Fetches and parses the latest WAM Municipal Directory PDF. */
export async function readWyWamMunicipal(
  ctx: RunContext,
  opts?: {
    readonly pdfUrl?: string;
    readonly indexUrl?: string;
    readonly readPdf?: PdfItemsReader;
  },
): Promise<DirectoryRead> {
  const url =
    opts?.pdfUrl ?? (await resolveWyWamPdfUrl(ctx, opts?.indexUrl ?? WY_WAM_DIRECTORY_INDEX_URL));
  const readPdf = opts?.readPdf ?? pdfItems;

  const fetched = await ctx.fetcher.fetch({
    url,
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'WY',
    transientStream: true,
  });
  if (fetched.kind === 'not_modified') {
    return { kind: 'fetch_error', directory: WY_WAM_MUNICIPAL.key, url };
  }
  if (fetched.kind !== 'ok') {
    const failure: FetchFailure = failureOf(url, fetched);
    return readFailure(WY_WAM_MUNICIPAL.key, failure);
  }
  const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
  if (bytes === null) {
    return { kind: 'fetch_error', directory: WY_WAM_MUNICIPAL.key, url };
  }

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(bytes);
  } catch {
    return { kind: 'format', directory: WY_WAM_MUNICIPAL.key, url };
  }

  const parsed = parseWyWamPages(pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: WY_WAM_MUNICIPAL.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: WY_WAM_MUNICIPAL.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
