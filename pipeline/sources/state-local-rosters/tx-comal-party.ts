// Comal County Democratic Party Precinct Chair roster.
// Resolves the official PDF link from the Precinct Chairs landing page and reads only
// Precinct and Chair columns, omitting Captains, Vacancies, Adopted precincts, and Email addresses.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_COMAL_CFG,
  buildTxCountyPartyRows,
  fetchStreamBytes,
  hasUnexpectedTermsLink,
  txCountyPartyPeriod,
} from './tx-county-party.ts';
import type { PrecinctChairEntry } from './tx-county-party.ts';
import { words } from './types.ts';
import type { DirectoryRead, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['tx-comal-democratic-precinct-chairs'] as const;
const cfg = TX_COMAL_CFG;

export const TX_COMAL_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: cfg.key,
  state: 'TX',
  name: 'Precinct Chairs | Comal Democratic Party',
  publisher: 'Comal County Democratic Party',
  url: cfg.url,
  hosts: [cfg.host],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.comaldemocrats.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Current Comal County Democratic precinct chair PDF linked from the county party page. Skips Vacant, Captain, Adopted, duplicate-person entries, and all email addresses.',
};

const EXPECTED_TITLE = 'Precinct Chairs | Comal Democratic Party';
const LINK_TEXT = 'Click Here to Find Your Precinct Chair';
const PDF_PREFIX = 'https://www.comaldemocrats.org/_files/ugd/';

export type ComalPdfLookup =
  { readonly kind: 'ok'; readonly url: string } | { readonly kind: 'refused' };

export function comalChairPdfUrl(html: string): ComalPdfLookup | null {
  const $ = load(html);
  if (hasUnexpectedTermsLink($)) return { kind: 'refused' };
  if (words($('title').text()) !== EXPECTED_TITLE) return null;
  const links = $('a[href]')
    .toArray()
    .filter((a) => words($(a).text()) === LINK_TEXT);
  if (links.length !== 1 || !links[0]) return null;
  const href = $(links[0]).attr('href') ?? '';
  return href.startsWith(PDF_PREFIX) && href.endsWith('.pdf') ? { kind: 'ok', url: href } : null;
}

function groupRows(items: readonly PdfItem[]): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfItem[][] = [];
  for (const item of sorted) {
    const text = words(item.str);
    if (!text) continue;
    const last = rows.at(-1);
    if (last?.[0] && Math.abs(last[0].y - item.y) <= 3) {
      last.push(item);
    } else {
      rows.push([item]);
    }
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

export function parseComalPartyPages(
  pages: readonly (readonly PdfItem[])[],
  pdfUrl: string,
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today) || pages.length === 0 || pages.length > 5) return invalid;
  if (!pdfUrl.startsWith(PDF_PREFIX) || !pdfUrl.endsWith('.pdf')) return invalid;

  let sawHeader = false;
  let emailColumnX: number | null = null;
  const entries: PrecinctChairEntry[] = [];

  for (const page of pages) {
    for (const row of groupRows(page)) {
      const texts = row.map((item) => words(item.str));
      if (
        texts.length === 3 &&
        texts[0] === 'PRECINCT' &&
        texts[1] === 'CHAIR / CAPTAIN' &&
        texts[2] === 'EMAIL ADDRESS'
      ) {
        sawHeader = true;
        emailColumnX = row[2]?.x ?? emailColumnX;
        continue;
      }
      if (!sawHeader || emailColumnX === null) continue;
      const codeItem = row[0];
      if (!codeItem) continue;
      const code = words(codeItem.str);
      if (!/^\d{3}$/u.test(code)) continue;
      // Read only items strictly left of the email column so no email ever enters parse state.
      const cutoffX = emailColumnX - 10;
      const nameParts = row
        .slice(1)
        .filter((item) => item.x < cutoffX)
        .map((item) => words(item.str))
        .filter(Boolean);
      const rawName = words(nameParts.join(' '));
      entries.push({ code, rawName });
    }
  }

  if (!sawHeader || entries.length < 20 || entries.length > 80) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: pdfUrl,
    pagesRead: 1 + pages.length,
    totalRecords: entries.length,
  });
}

export async function parseComalPartyPdf(
  pdfBytes: Uint8Array,
  pdfUrl: string,
  today: string,
): Promise<DirectoryRead> {
  try {
    const pages = await pdfItems(pdfBytes);
    return parseComalPartyPages(pages, pdfUrl, today);
  } catch {
    return { kind: 'format', directory: cfg.key, url: cfg.url };
  }
}

export async function readComalParty(ctx: RunContext): Promise<DirectoryRead> {
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const landingBytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_500_000);
  if (!Buffer.isBuffer(landingBytes)) return landingBytes;
  const lookup = comalChairPdfUrl(landingBytes.toString('utf8'));
  if (!lookup) return { kind: 'format', directory: cfg.key, url: cfg.url };
  if (lookup.kind === 'refused') {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }

  const pdfBytes = await fetchStreamBytes(ctx, cfg.key, lookup.url, 2_000_000);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  return parseComalPartyPdf(pdfBytes, lookup.url, ctx.today);
}
