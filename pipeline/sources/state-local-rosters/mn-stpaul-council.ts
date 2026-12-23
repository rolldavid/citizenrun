// Saint Paul sitting elected City Council Members from the City of Saint Paul's official City
// Council directory (`www.stpaul.gov/department/city-council`). Under the Saint Paul City Charter,
// voters elect seven Council Members from Wards 1 through 7 to four-year terms.
//
// Reads only the `.page-nav-child__link` Ward 1-7 labels (`Ward <n> - <Full Name>`); legislative
// aides, executive assistants, phone numbers, fax numbers, and email addresses in the page body
// are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-stpaul-council'] as const;

export const MN_STPAUL_COUNCIL_URL = 'https://www.stpaul.gov/department/city-council';
export const MN_STPAUL_WARD_COUNT = 7;

export const MN_STPAUL_COUNCIL: DirectorySource = {
  key: 'mn-stpaul-council',
  state: 'MN',
  name: 'City of Saint Paul City Council Directory',
  publisher: 'City of Saint Paul',
  url: MN_STPAUL_COUNCIL_URL,
  hosts: ['www.stpaul.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.stpaul.gov/website-policies',
    sentence:
      'City of Saint Paul Website Policies cover privacy, accessibility, and Minnesota Government Data Practices public records with no restriction on reading or reusing council member listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of Saint Paul City Council directory listing all 7 sitting elected Ward Council Members (Wards 1-7). Legislative aides, executive assistants, phones, faxes, and emails are never parsed.',
};

const MAX_BYTES = 1_000_000;
const WARD_HREF_RE = /^\/department\/city-council\/ward-([1-7])(?:-[a-z0-9-]+)?\/?$/iu;
const WARD_LABEL_RE = /^Ward\s+([1-7])\s*[-–—]\s*(.+)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|councilmember|president|ward|saint\s+paul|st\.?\s+paul)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Parses the City of Saint Paul City Council HTML page into `DirectoryRow` entries for Wards 1-7.
 * Returns null if ward navigation links are missing, conflicting, or do not match `expectedCount`.
 */
export function parseStPaulCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = MN_STPAUL_WARD_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const links = $('a.page-nav-child__link[href]').toArray();
  if (links.length === 0) return null;

  const seenWards = new Map<number, string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of links) {
    const href = ($(el).attr('href') ?? '').trim();
    const hrefMatch = WARD_HREF_RE.exec(href);
    if (hrefMatch?.[1] === undefined) continue;

    const labelEl = $(el).find('.page-nav-child__text').first();
    const label = words(labelEl.length > 0 ? labelEl.text() : $(el).text());
    const labelMatch = WARD_LABEL_RE.exec(label);
    if (labelMatch?.[1] === undefined || labelMatch[2] === undefined) {
      unread.push(label);
      continue;
    }

    const wardNum = Number(labelMatch[1]);
    if (wardNum !== Number(hrefMatch[1])) return null;

    const rawName = words(labelMatch[2]);
    const existing = seenWards.get(wardNum);
    if (existing !== undefined) {
      if (existing.toLowerCase() !== rawName.toLowerCase()) return null;
      continue;
    }
    seenWards.set(wardNum, rawName);

    const seat = `Ward ${String(wardNum)}`;
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: MN_STPAUL_COUNCIL.key,
        unit: { state: 'MN', name: 'Saint Paul', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${seat} - ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (seenWards.size === 0) return null;
  if (expectedCount !== null && seenWards.size !== expectedCount) return null;

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, '')) || 0;
    const nb = Number((b.seat ?? '').replace(/\D+/gu, '')) || 0;
    return na - nb;
  });
  return { rows, unread };
}

/** Reads the City of Saint Paul City Council directory through the fetcher. */
export async function readStPaulCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MN_STPAUL_COUNCIL.key;
  const file = await fetchBody(ctx, MN_STPAUL_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseStPaulCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
