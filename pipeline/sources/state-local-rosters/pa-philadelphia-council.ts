// Sitting elected members of the Philadelphia City Council (10 District Council Members and
// 7 Council Members At-Large) from the official Council Members directory
// (`phlcouncil.com/council-members/`).
//
// Reads only the front face (`.x-face-outer.front`) of each member card inside `<article>`;
// card backs (which carry City Hall room numbers, phones, and fax numbers) and navigation menus
// (which include archived former members) are never read.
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

export const SOURCE_IDS = ['pa-philadelphia-council'] as const;

export const PA_PHL_COUNCIL_URL = 'https://phlcouncil.com/council-members/';
export const PA_PHL_DISTRICT_COUNT = 10;
export const PA_PHL_AT_LARGE_COUNT = 7;

export const PA_PHILADELPHIA_COUNCIL: DirectorySource = {
  key: 'pa-philadelphia-council',
  state: 'PA',
  name: 'Philadelphia City Council Members Directory',
  publisher: 'Philadelphia City Council',
  url: PA_PHL_COUNCIL_URL,
  hosts: ['phlcouncil.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: PA_PHL_COUNCIL_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Philadelphia City Council members directory listing all 10 district seats and 7 at-large seats. Reads only front-face card names and district/at-large labels; office addresses, phones, and fax numbers on card backs are never parsed.',
};

const MAX_BYTES = 1_500_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office)\b/iu;

const DISTRICT_RE = /\bDISTRICT\s+([1-9]|10)\b/iu;
const AT_LARGE_RE = /\bAT[-\s]LARGE\b/iu;

const LEADERSHIP_ROLES: readonly (readonly [RegExp, string])[] = [
  [/\bCOUNCIL\s+PRESIDENT\b/iu, 'Council President'],
  [/\bDEPUTY\s+MAJORITY\s+WHIP\b/iu, 'Deputy Majority Whip'],
  [/\bMAJORITY\s+LEADER\b/iu, 'Majority Leader'],
  [/\bMAJORITY\s+WHIP\b/iu, 'Majority Whip'],
  [/\bMINORITY\s+LEADER\b/iu, 'Minority Leader'],
  [/\bMINORITY\s+WHIP\b/iu, 'Minority Whip'],
];

const IsoDateSchema = z.iso.date();

function extractRole(text: string): string | null {
  for (const [pattern, label] of LEADERSHIP_ROLES) {
    if (pattern.test(text)) return label;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Philadelphia City Council Members directory HTML into sitting `DirectoryRow` entries.
 * Returns null if the expected card structure is missing, duplicate district/holder entries occur,
 * or totals exceed the 17-member charter size.
 */
export function parsePaPhiladelphiaCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const scope = $('article').length > 0 ? $('article').first() : $('body');
  const nodes = scope.find('h4.h-custom-headline, .x-face-outer.front').toArray();
  if (nodes.length === 0) return null;

  const seenDistricts = new Set<string>();
  const seenHolders = new Set<string>();
  let atLargeCount = 0;
  let section: 'district' | 'at_large' | null = null;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of nodes) {
    const node = $(el);
    if (node.is('h4.h-custom-headline')) {
      const heading = words(node.text()).toLowerCase();
      if (heading.includes('district')) section = 'district';
      else if (heading.includes('at-large') || heading.includes('at large')) section = 'at_large';
      continue;
    }

    const rawName = words(node.find('.x-face-title').first().text());
    const textEl = node.find('.x-face-text').first().clone();
    textEl.find('br').replaceWith(' ');
    const rawText = words(textEl.text());
    if (rawName === '') continue;

    let seat: string | null = null;
    const distMatch = DISTRICT_RE.exec(rawText);
    if (distMatch?.[1] !== undefined) {
      seat = `District ${distMatch[1]}`;
      if (seenDistricts.has(seat)) return null;
      seenDistricts.add(seat);
    } else if (AT_LARGE_RE.test(rawText) || section === 'at_large') {
      seat = 'At Large';
      atLargeCount += 1;
      if (atLargeCount > PA_PHL_AT_LARGE_COUNT) return null;
    } else {
      unread.push(`${rawName} | ${rawText}`);
      continue;
    }

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holderKey = holder.full.toLowerCase();
    if (seenHolders.has(holderKey)) return null;
    seenHolders.add(holderKey);

    const role = extractRole(rawText);
    rows.push(
      directoryRow({
        directory: PA_PHILADELPHIA_COUNCIL.key,
        unit: { state: 'PA', name: 'Philadelphia', kind: 'city', county: 'Philadelphia' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `Philadelphia City Council | ${rawName} | ${seat}${role === null ? '' : ` | ${role}`}`,
        ),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || seenDistricts.size > PA_PHL_DISTRICT_COUNT) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Reads Philadelphia City Council sitting members through the fetcher. */
export async function readPaPhiladelphiaCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PHILADELPHIA_COUNCIL.key;
  const file = await fetchBody(ctx, PA_PHL_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePaPhiladelphiaCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
