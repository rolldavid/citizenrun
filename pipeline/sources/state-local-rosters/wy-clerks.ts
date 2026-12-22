// Wyoming sitting County Clerks and official county websites from the Wyoming Secretary of State's
// Election Division County Clerks directory (`https://sos.wyo.gov/Elections/Docs/WYCountyClerks.pdf`).
//
// The 3-page PDF lays out all 23 Wyoming counties in a two-column grid (`x < 300` left,
// `x >= 300` right). Items are grouped by column and line (`y` tolerance <= 3) so split glyph runs
// reconstruct cleanly. Addresses, phone numbers, fax numbers, and email addresses are dropped at
// parse and every output row passes `cleanRows`.
import { extractTextItems, getDocumentProxy } from 'unpdf';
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

export const WY_CLERKS_URL = 'https://sos.wyo.gov/Elections/Docs/WYCountyClerks.pdf';

export const WY_COUNTY_CLERKS: DirectorySource = {
  key: 'wy-sos-county-clerks',
  state: 'WY',
  name: 'Wyoming Secretary of State County Clerks Directory',
  publisher: 'Wyoming Secretary of State',
  url: WY_CLERKS_URL,
  hosts: ['sos.wyo.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sites.google.com/a/wyo.gov/wy-ag/privacy',
    sentence:
      'Public records of the Wyoming Secretary of State; the state privacy and terms page does not restrict automated access or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'unitSite'],
  notes:
    'Three-page official PDF listing all 23 Wyoming sitting County Clerks and official county websites in one HTTP request; addresses, phone numbers, faxes, and emails are dropped at parse.',
};

const MAX_PDF_BYTES = 10_000_000;
const COLUMN_SPLIT_X = 300;
const LINE_Y_TOLERANCE = 3;

export type WyPdfItem = {
  readonly x: number;
  readonly y: number;
  readonly str: string;
};

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'sos.wyo.gov',
  'wyo.gov',
]);

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|office|none|n\/a)\b/iu;

const COUNTY_HEADER_RE = /^([A-Z][A-Za-z. ]{1,30} County) Clerk(?:\s*Version\s+\d+(?:\.\d+)?)?$/u;

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Canonical Wyoming county clerk title for exact placement against WY county templates. */
export function wyomingClerkTitle(unitName: string, role: string): string | null {
  if (!/^[A-Z][A-Za-z. ]{1,30} County$/u.test(unitName)) return null;
  if (role !== 'County Clerk') return null;
  return `${unitName} Clerk`;
}

/** Validates an official Wyoming county website URL and normalizes it to its root origin. */
export function officialWyCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;
  return `${parsed.origin}/`;
}

function groupColumnLines(items: readonly WyPdfItem[]): readonly string[] {
  const sorted = [...items]
    .filter((item) => item.str !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; parts: { x: number; str: string }[] }[] = [];

  for (const item of sorted) {
    const existing = lines.find((line) => Math.abs(line.y - item.y) <= LINE_Y_TOLERANCE);
    if (existing !== undefined) {
      existing.parts.push({ x: item.x, str: item.str });
    } else {
      lines.push({ y: item.y, parts: [{ x: item.x, str: item.str }] });
    }
  }

  return lines
    .map((line) => {
      line.parts.sort((a, b) => a.x - b.x);
      return words(line.parts.map((part) => part.str).join(''));
    })
    .filter((text) => text.length > 0);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses extracted PDF text items from the Wyoming Secretary of State County Clerks PDF. */
export function parseWyomingClerkItems(
  pages: readonly (readonly WyPdfItem[])[],
  readOn: string,
): DirectoryRead {
  if (pages.length === 0) {
    return { kind: 'format', directory: WY_COUNTY_CLERKS.key, url: WY_CLERKS_URL };
  }

  const allText = pages
    .flat()
    .map((item) => item.str)
    .join(' ');
  if (!/Wyoming County Clerks/iu.test(allText)) {
    return { kind: 'format', directory: WY_COUNTY_CLERKS.key, url: WY_CLERKS_URL };
  }

  const seenCounties = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const page of pages) {
    const columns = [
      page.filter((item) => item.x < COLUMN_SPLIT_X),
      page.filter((item) => item.x >= COLUMN_SPLIT_X),
    ];

    for (const columnItems of columns) {
      const lines = groupColumnLines(columnItems);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        const headerMatch = COUNTY_HEADER_RE.exec(line);
        if (headerMatch === null) continue;

        const countyName = headerMatch[1] ?? '';
        // Collect lines belonging to this county card until the next county header or footer.
        const cardLines: string[] = [];
        let j = i + 1;
        while (j < lines.length) {
          const candidate = lines[j] ?? '';
          if (
            COUNTY_HEADER_RE.test(candidate) ||
            /^State['’]s Website:/iu.test(candidate) ||
            /^Page \d+ of \d+$/iu.test(candidate)
          ) {
            break;
          }
          cardLines.push(candidate);
          j += 1;
        }
        i = j - 1;

        const nameLine = cardLines[0] ?? '';
        if (nameLine === '' || NON_INCUMBENT_WORDS.test(nameLine)) {
          unread += 1;
          continue;
        }

        const holder = holderName(nameLine);
        if (
          holder === null ||
          holder.first === null ||
          holder.last === null ||
          hasUnsafeComma(holder.full, holder)
        ) {
          unread += 1;
          continue;
        }

        if (seenCounties.has(countyName)) {
          unread += 1;
          continue;
        }
        seenCounties.add(countyName);

        const websiteLine = cardLines.find((entry) => /^Website\s*:/iu.test(entry));
        const rawWebsite =
          websiteLine === undefined ? null : words(websiteLine.replace(/^Website\s*:/iu, ''));
        const unitSite = officialWyCountyUrl(rawWebsite);

        rawRows.push(
          directoryRow({
            directory: WY_COUNTY_CLERKS.key,
            unit: { state: 'WY', name: countyName, kind: 'county', county: null },
            officeTitle: 'County Clerk',
            holder,
            selection: 'elected',
            unitSite,
            sourceUrl: WY_CLERKS_URL,
            quote: `${countyName} Clerk — ${holder.full}`,
            readOn,
          }),
        );
      }
    }
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: WY_COUNTY_CLERKS.key, url: WY_CLERKS_URL };
  }

  return {
    kind: 'ok',
    directory: WY_COUNTY_CLERKS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches and parses the Wyoming Secretary of State County Clerks PDF through the fetcher. */
export async function readWyomingCountyClerks(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, WY_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'WY',
  });
  if (res.kind !== 'ok') return readFailure(WY_COUNTY_CLERKS.key, res);

  const bytes = res.bytes;
  if (bytes.length < 5 || Buffer.from(bytes.subarray(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory: WY_COUNTY_CLERKS.key, url: WY_CLERKS_URL };
  }

  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    const extracted = await extractTextItems(pdf);
    const pages: WyPdfItem[][] = extracted.items.map((page) =>
      page.map((item) => ({ x: item.x, y: item.y, str: item.str })),
    );
    return parseWyomingClerkItems(pages, ctx.today);
  } catch {
    return { kind: 'format', directory: WY_COUNTY_CLERKS.key, url: WY_CLERKS_URL };
  }
}
