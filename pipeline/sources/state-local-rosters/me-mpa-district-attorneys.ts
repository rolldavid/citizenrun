// Maine sitting elected District Attorneys from the Maine Prosecutors Association
// (`https://www.maineprosecutorsassociation.org/districts`). Under 30-A M.R.S. § 254, Maine is
// divided into eight statutory prosecutorial districts, each electing a District Attorney to a
// four-year term.
//
// Reads only the prosecutorial district heading (`District 1`..`District 8`) and the District
// Attorney name heading (`<Name> - District Attorney`). Street addresses, phone numbers, email
// addresses, and Deputy/Assistant DA notes are never parsed or retained.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['me-mpa-district-attorneys'] as const;

export const ME_MPA_DISTRICTS_URL = 'https://www.maineprosecutorsassociation.org/districts';
export const ME_PROSECUTORIAL_DISTRICTS = 8;

export const ME_MPA_DISTRICT_ATTORNEYS: DirectorySource = {
  key: 'me-mpa-district-attorneys',
  state: 'ME',
  name: 'Maine Prosecutors Association: Prosecutorial Districts Directory',
  publisher: 'Maine Prosecutors Association',
  url: ME_MPA_DISTRICTS_URL,
  hosts: ['www.maineprosecutorsassociation.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Official Maine Prosecutors Association directory covering all 8 statutory prosecutorial districts (30-A M.R.S. § 254). Reads only district numbers and District Attorney names; street addresses, phones, and email addresses are discarded at parse time.',
};

const MAX_BYTES = 2_000_000;
const DISTRICT_RE = /^District\s+([1-8])$/iu;
const DA_HEADING_RE = /^(.+?)\s*[-–—]\s*District\s+Attorney$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|district|deputy|assistant)\b/iu;
const IsoDateSchema = z.iso.date();

/** Statutory anchor county for each Maine Prosecutorial District (30-A M.R.S. § 254). */
const ME_PROSECUTORIAL_ANCHOR_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  '1': 'York County',
  '2': 'Cumberland County',
  '3': 'Oxford County',
  '4': 'Kennebec County',
  '5': 'Penobscot County',
  '6': 'Sagadahoc County',
  '7': 'Hancock County',
  '8': 'Aroostook County',
});

/** Returns the modeled anchor county name for a Maine Prosecutorial District label or title. */
export function meMpaAnchorCounty(seatOrTitle: string | null): string | null {
  if (seatOrTitle === null) return null;
  const match = /\bProsecutorial\s+District\s+([1-8])\b/iu.exec(seatOrTitle);
  const num = match?.[1];
  return num !== undefined ? (ME_PROSECUTORIAL_ANCHOR_COUNTIES[num] ?? null) : null;
}

/** Canonical Maine Prosecutorial District Attorney template title. */
export function meMpaDistrictAttorneyTitle(_unitName: string, role: string): string | null {
  return /^District Attorney, Prosecutorial District [1-8]$/u.test(role) ? role : null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Maine Prosecutors Association districts page into sitting District Attorney rows
 * across Maine's eight statutory prosecutorial districts.
 */
export function parseMeMpaDistrictAttorneysHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = ME_PROSECUTORIAL_DISTRICTS - 1,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const headings = $('h3, h4').toArray();
  if (headings.length === 0) return null;

  const seen = new Set<number>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let currentDistrict: number | null = null;

  for (const el of headings) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '') continue;

    if (tag === 'h3') {
      const m = DISTRICT_RE.exec(text);
      currentDistrict = m !== null ? Number(m[1]) : null;
      continue;
    }

    if (tag === 'h4' && currentDistrict !== null) {
      const daMatch = DA_HEADING_RE.exec(text);
      if (daMatch === null) continue;
      const dist = currentDistrict;
      currentDistrict = null;

      if (seen.has(dist)) return null;
      seen.add(dist);
      const distStr = String(dist);

      const rawName = words(daMatch[1] ?? '');
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        unread.push(`District ${distStr} | ${text}`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`District ${distStr} | ${text}`);
        continue;
      }

      const officeTitle = `District Attorney, Prosecutorial District ${distStr}`;
      rows.push(
        directoryRow({
          directory: ME_MPA_DISTRICT_ATTORNEYS.key,
          unit: { state: 'ME', name: 'Maine', kind: null, county: null },
          officeTitle,
          seat: `Prosecutorial District ${distStr}`,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `District ${distStr} | ${holder.full} - District Attorney`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''));
  return { rows, unread };
}

/** Fetches and parses the Maine Prosecutors Association District Attorneys directory. */
export async function readMeMpaDistrictAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ME_MPA_DISTRICT_ATTORNEYS.key;
  const file = await fetchBody(ctx, ME_MPA_DISTRICTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ME',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMeMpaDistrictAttorneysHtml(html, {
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
