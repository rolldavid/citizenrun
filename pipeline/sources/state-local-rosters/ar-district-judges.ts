// Arkansas sitting elected State District Judges across Arkansas's numbered State District Court
// judicial districts from the Arkansas Judiciary District Courts directory
// (`www.arcourts.gov/directories/district-courts?field_judicial_district_value={n}`).
//
// Reads ONLY rows whose Position cell is `District Judge` (or `State District Judge`), taking
// only the Name column; District Court Clerks, street addresses, cities, zip codes, phones, and
// faxes are never parsed or retained. Multi-subdivision districts (6, 18, 22) where the state
// office template splits by division are skipped rather than guessing a division from an address.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ar-district-judges'] as const;

export const AR_DISTRICT_BASE_URL = 'https://www.arcourts.gov/directories/district-courts';

export const AR_DISTRICT_JUDGES: DirectorySource = {
  key: 'ar-district-judges',
  state: 'AR',
  name: 'Arkansas Judiciary State District Court Judges Directory',
  publisher: 'Arkansas Judiciary',
  url: AR_DISTRICT_BASE_URL,
  hosts: ['www.arcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Arkansas Judiciary District Courts directory queried by numbered judicial district (Districts 1-40). Extracts only sitting elected District Judge rows; skips court clerks, multi-subdivision districts without explicit division labels, and all contact columns.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

// Districts whose Arkansas template splits into named geographic divisions (e.g. Fort Smith / Greenwood).
const SPLIT_DISTRICTS: ReadonlySet<number> = new Set([6, 18, 22]);

/** The numbered Arkansas State District Court judicial districts with unambiguous district-wide offices. */
export const AR_STATE_DISTRICTS: readonly number[] = Array.from(
  { length: 40 },
  (_, idx) => idx + 1,
).filter((n) => !SPLIT_DISTRICTS.has(n));

export function arDistrictUrl(district: number): string {
  return `${AR_DISTRICT_BASE_URL}?field_judicial_district_value=${String(district)}`;
}

/** Parses one Arkansas Judiciary district-filtered HTML page into `DirectoryRow` records. */
export function parseArDistrictHtml(
  html: string,
  district: number,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (SPLIT_DISTRICTS.has(district) || district < 1 || district > 40) return null;

  const $ = load(html);
  const trs = $('table tbody tr').toArray();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const officeTitle = `State District Judge, District ${String(district)}`;

  for (const el of trs) {
    const tds = $(el).find('td').toArray();
    if (tds.length < 2) continue;

    const position = words($(tds[0]).text());
    const rawName = words($(tds[1]).text());

    if (!/^(?:State\s+|Local\s+)?District\s+(?:Court\s+)?Judge$/iu.test(position)) continue;
    if (rawName === '' || isBlockedJudgeText(rawName)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`District ${String(district)} | ${rawName}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: AR_DISTRICT_JUDGES.key,
        unit: { state: 'AR', name: 'Arkansas', kind: null, county: null },
        officeTitle,
        bodyName: 'Arkansas State District Court',
        seat: `District ${String(district)}`,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Fetches and parses Arkansas Judiciary State District Judge pages across Districts 1–40. */
export async function readArDistrictJudges(
  ctx: RunContext,
  opts?: { readonly districts?: readonly number[] },
): Promise<DirectoryRead> {
  const districts = opts?.districts ?? AR_STATE_DISTRICTS;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const district of districts) {
    const url = arDistrictUrl(district);
    const body = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'AR',
    });
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 1;
    const parsed = parseArDistrictHtml(new TextDecoder().decode(body.bytes), district, {
      sourceUrl: body.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(url);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: AR_DISTRICT_JUDGES.key,
        url: refused[0] ?? AR_DISTRICT_BASE_URL,
        status: null,
      };
    }
    return { kind: 'format', directory: AR_DISTRICT_JUDGES.key, url: AR_DISTRICT_BASE_URL };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: AR_DISTRICT_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
