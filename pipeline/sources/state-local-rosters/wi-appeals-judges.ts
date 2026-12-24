// Wisconsin Court of Appeals sitting elected judges from the official Wisconsin Court System
// Court of Appeals directory (`https://www.wicourts.gov/contact/Court_of_Appeals.html`).
//
// Under Wis. Const. art. VII, § 5 and Wis. Stat. § 752.04, Wisconsin elects 16 Court of Appeals
// judges across four geographic districts (District I: 4, District II: 4, District III: 3,
// District IV: 5) to six-year nonpartisan terms.
//
// Reads only the District I-IV section headings and `LAST, HON. FIRST [MIDDLE]` judge lines,
// excluding the Clerk of Court, judicial assistants, law clerks, and staff attorneys; all phone
// numbers, fax numbers, and mailing addresses are discarded at parse.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, flipLastFirst, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wi-appeals-judges'] as const;

export const WI_APPEALS_JUDGES_URL = 'https://www.wicourts.gov/contact/Court_of_Appeals.html';

export const WI_APPEALS_JUDGES: DirectorySource = {
  key: 'wi-appeals-judges',
  state: 'WI',
  name: 'Wisconsin Court System: Court of Appeals Judges Directory',
  publisher: 'Wisconsin Court System',
  url: WI_APPEALS_JUDGES_URL,
  hosts: ['www.wicourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Wisconsin Court System directory of sitting elected Wisconsin Court of Appeals Judges across Districts I-IV (16 seats). Reads only judge name entries with HON. markers under each district section; clerk staff, law clerks, staff attorneys, phone numbers, and street addresses are discarded at parse.',
};

const MAX_BYTES = 500_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_HEADING_RE = /^District\s+(I|II|III|IV)\b/u;
const HON_JUDGE_RE =
  /^([A-Z][A-Za-z'\-\s]+?),\s*HON\.\s+([A-Za-z.\-'\s]+?)(?:\s*-\s*(Chief\s+Judge|Presiding\s+Judge|Deputy\s+Chief\s+Judge))?$/iu;

/** Parses the Wisconsin Court of Appeals HTML directory into `DirectoryRow` entries. */
export function parseWiAppealsJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const content = $('.content').first();
  const root = content.length > 0 ? content : $('body');

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentDistrict: string | null = null;

  root.find('h2, tr').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'h2') {
      const heading = words($(el).text());
      const distMatch = DISTRICT_HEADING_RE.exec(heading);
      currentDistrict = distMatch?.[1] ?? null;
      return;
    }
    if (currentDistrict === null) return;

    const firstCell = words($(el).find('td').first().text());
    if (firstCell === '' || !/\bHON\./iu.test(firstCell)) return;

    const match = HON_JUDGE_RE.exec(firstCell);
    if (match === null || !match[1] || !match[2]) {
      unread.push(`District ${currentDistrict} | ${firstCell}`);
      return;
    }

    const rawName = `${words(match[1])}, ${words(match[2])}`;
    const role = match[3] ? words(match[3]) : 'Judge';
    const holder = parseJudgeName(flipLastFirst(rawName));
    if (holder === null) {
      unread.push(`District ${currentDistrict} | ${firstCell}`);
      return;
    }

    const dedupeKey = `${currentDistrict}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const officeTitle = `Judge of the Wisconsin Court of Appeals, District ${currentDistrict}`;
    rows.push(
      directoryRow({
        directory: WI_APPEALS_JUDGES.key,
        unit: { state: 'WI', name: 'Wisconsin', kind: null, county: null },
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full} (${role})`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Wisconsin Court of Appeals directory through the fetcher. */
export async function readWiAppealsJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_APPEALS_JUDGES.key;
  const file = await fetchBody(ctx, WI_APPEALS_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWiAppealsJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 10 || parsed.rows.length > 20) {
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
