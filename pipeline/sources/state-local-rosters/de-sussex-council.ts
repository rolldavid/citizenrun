// Sussex County, Delaware sitting elected County Council Members from Sussex County's official
// County Council page (`https://sussexcountyde.gov/county-council`). Under 9 Del. C. § 7002,
// Sussex County elects five County Council Members from single-member Districts 1–5 to
// four-year staggered terms.
//
// Reads only each councilmember card's `<h4>` heading (name and optional Council President /
// Council Vice President role) and `Council District: District <1-5>` label; the Clerk of the
// Council, office address, phone numbers, fax numbers, and contact links are never retained.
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

export const SOURCE_IDS = ['de-sussex-council'] as const;

export const DE_SUSSEX_COUNCIL_URL = 'https://sussexcountyde.gov/county-council';
export const DE_SUSSEX_SEAT_COUNT = 5;

export const DE_SUSSEX_COUNCIL: DirectorySource = {
  key: 'de-sussex-council',
  state: 'DE',
  name: 'Sussex County Council Members Directory',
  publisher: 'Sussex County, Delaware',
  url: DE_SUSSEX_COUNCIL_URL,
  hosts: ['sussexcountyde.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sussexcountyde.gov/privacy-policy',
    sentence:
      'Sussex County maintains its website as a public service and its Privacy Policy covers visitor traffic statistics only with no restriction on reading or reusing published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Sussex County, Delaware page listing all 5 sitting elected County Council Members (Districts 1-5) and Council President / Vice President roles. Clerk of the Council, phone numbers, fax numbers, and office addresses are dropped at parse.',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_RE = /Council\s+District\s*:\s*District\s+([1-5])\b/iu;
const ROLE_SPLIT_RE = /^(.+?)\s*[-–—]\s*(Council\s+Vice\s+President|Council\s+President)$/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|sussex|clerk)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Sussex County Council HTML into `DirectoryRow` entries for Districts 1–5.
 */
export function parseSussexCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = DE_SUSSEX_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const districtLabels = $('strong')
    .filter((_, el) => /^Council\s+District\s*:$/iu.test(words($(el).text())))
    .toArray();
  if (districtLabels.length === 0) return null;

  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of districtLabels) {
    const container = $(el).parent();
    const containerText = words(container.text());
    const distMatch = DISTRICT_RE.exec(containerText);
    if (distMatch?.[1] === undefined) continue;

    const distNum = distMatch[1];
    if (seenDistricts.has(distNum)) return null;
    seenDistricts.add(distNum);

    const seat = `District ${distNum}`;
    const headingText = words(container.find('h4, h3').first().text());
    if (headingText === '') continue;

    let rawName = headingText;
    let role: string | null = null;
    const roleMatch = ROLE_SPLIT_RE.exec(headingText);
    if (roleMatch?.[1] !== undefined && roleMatch[2] !== undefined) {
      rawName = words(roleMatch[1]);
      role = words(roleMatch[2]);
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
    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) return null;
    seenNames.add(nameKeyLower);

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: DE_SUSSEX_COUNCIL.key,
        unit: { state: 'DE', name: 'Sussex County', kind: 'county', county: 'Sussex' },
        officeTitle: 'County Council Member',
        bodyName: 'County Council',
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

  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Sussex County Council directory. */
export async function readSussexCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = DE_SUSSEX_COUNCIL.key;
  const file = await fetchBody(ctx, DE_SUSSEX_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'DE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseSussexCouncilHtml(html, {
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
