// Philadelphia sitting elected City Council Members from the official Philadelphia City Council
// directory (`https://phlcouncil.com/council-members/`). Under the Philadelphia Home Rule Charter,
// Philadelphia elects 17 City Council Members (10 district seats and 7 at-large seats) to
// four-year terms.
//
// Reads only the front face of each member card (member name, district or at-large designation,
// and council leadership role); City Hall room numbers, phone numbers, and fax numbers on the
// card back are never read or retained.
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

export const SOURCE_IDS = ['pa-philadelphia-council'] as const;

export const PA_PHILADELPHIA_COUNCIL_URL = 'https://phlcouncil.com/council-members/';
export const PA_PHILADELPHIA_SEAT_COUNT = 17;

export const PA_PHILADELPHIA_COUNCIL: DirectorySource = {
  key: 'pa-philadelphia-council',
  state: 'PA',
  name: 'Philadelphia City Council Members Directory',
  publisher: 'Philadelphia City Council',
  url: PA_PHILADELPHIA_COUNCIL_URL,
  hosts: ['phlcouncil.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence:
      'No terms of use page published on phlcouncil.com (/privacy-policy/ answered 404); robots.txt explicitly allows all paths with Crawl-delay: 10.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Philadelphia City Council page listing all 17 sitting elected Council Members (Districts 1-10 and 7 At-Large seats) plus leadership roles. Reads only the front card face; room, phone, and fax fields on the back face are never parsed.',
};

const MAX_BYTES = 1_500_000;
const DISTRICT_RE = /DISTRICT\s+(10|[1-9])(?!\d)/iu;
const ROLE_PATTERNS: readonly [RegExp, string][] = [
  [/COUNCIL\s+PRESIDENT\b/iu, 'Council President'],
  [/DEPUTY\s+MAJORITY\s+WHIP\b/iu, 'Deputy Majority Whip'],
  [/MAJORITY\s+LEADER\b/iu, 'Majority Leader'],
  [/MAJORITY\s+WHIP\b/iu, 'Majority Whip'],
  [/MINORITY\s+LEADER\b/iu, 'Minority Leader'],
  [/MINORITY\s+WHIP\b/iu, 'Minority Whip'],
];
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function extractRole(text: string): string | null {
  for (const [re, label] of ROLE_PATTERNS) {
    if (re.test(text)) return label;
  }
  return null;
}

/**
 * Parses the Philadelphia City Council Members directory HTML into `DirectoryRow` entries for
 * Districts 1–10 and 7 At-Large seats.
 */
export function parsePhiladelphiaCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = PA_PHILADELPHIA_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('.x-card-outer').toArray();
  if (cards.length === 0) return null;

  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();
  let atLargeCount = 0;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const front = $(el).find('.x-face-outer.front').first();
    if (front.length === 0) continue;

    const rawName = words(front.find('.x-face-title').first().text());
    if (rawName === '') continue;

    const subtitle = words(front.text().replace(rawName, ' '));
    const distMatch = DISTRICT_RE.exec(subtitle);
    let seat: string;
    if (distMatch?.[1] !== undefined) {
      if (seenDistricts.has(distMatch[1])) return null;
      seenDistricts.add(distMatch[1]);
      seat = `District ${distMatch[1]}`;
    } else {
      atLargeCount += 1;
      if (atLargeCount > 7) return null;
      seat = 'At-Large';
    }

    const role = extractRole(subtitle);
    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const nameId = holder.full.toLowerCase();
    if (seenNames.has(nameId)) return null;
    seenNames.add(nameId);

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: PA_PHILADELPHIA_COUNCIL.key,
        unit: { state: 'PA', name: 'Philadelphia', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  const totalSeats = seenDistricts.size + atLargeCount;
  if (expectedCount !== null && totalSeats !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Philadelphia City Council Members directory. */
export async function readPhiladelphiaCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PHILADELPHIA_COUNCIL.key;
  const file = await fetchBody(ctx, PA_PHILADELPHIA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePhiladelphiaCouncilHtml(html, {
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
