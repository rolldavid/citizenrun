// Illinois Appellate Court sitting elected justices across all five judicial districts from the
// Administrative Office of the Illinois Courts Judicial Directory
// (`https://www.illinoiscourts.gov/courts/additional-resources/chief-judges-and-administrative-staff/?t=appellate&d=1..5`).
//
// Under Ill. Const. art. VI, §§ 5 and 12, Illinois Appellate Court Justices are elected from
// five judicial districts for ten-year terms. Reads only the structured name spans
// (`lblLastName`, `lblFirstName`, `lblMiddleName`), title (`lblTitle`), and district
// (`lblDistrict`) on each district page; office addresses and phone numbers are never parsed.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['il-appellate-judges'] as const;

export const IL_APPELLATE_BASE_URL =
  'https://www.illinoiscourts.gov/courts/additional-resources/chief-judges-and-administrative-staff/';

export const IL_APPELLATE_DISTRICT_URLS: readonly {
  readonly district: number;
  readonly ordinal: string;
  readonly url: string;
}[] = [
  { district: 1, ordinal: 'First', url: `${IL_APPELLATE_BASE_URL}?t=appellate&d=1` },
  { district: 2, ordinal: 'Second', url: `${IL_APPELLATE_BASE_URL}?t=appellate&d=2` },
  { district: 3, ordinal: 'Third', url: `${IL_APPELLATE_BASE_URL}?t=appellate&d=3` },
  { district: 4, ordinal: 'Fourth', url: `${IL_APPELLATE_BASE_URL}?t=appellate&d=4` },
  { district: 5, ordinal: 'Fifth', url: `${IL_APPELLATE_BASE_URL}?t=appellate&d=5` },
];

export const IL_APPELLATE_JUDGES: DirectorySource = {
  key: 'il-appellate-judges',
  state: 'IL',
  name: 'Illinois Courts Judicial Directory: Appellate Court Justices',
  publisher: 'Administrative Office of the Illinois Courts',
  url: `${IL_APPELLATE_BASE_URL}?t=appellate&d=1`,
  hosts: ['www.illinoiscourts.gov'],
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
    'Official Administrative Office of the Illinois Courts directory of sitting elected Illinois Appellate Court Justices across all five judicial districts (Districts 1-5). Reads only justice name, title, and district fields; no contact details are parsed.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_ORDINAL: Readonly<Record<string, string>> = {
  '1': 'First',
  '2': 'Second',
  '3': 'Third',
  '4': 'Fourth',
  '5': 'Fifth',
};

/** Parses one Illinois Courts Appellate Judicial Directory district page into `DirectoryRow` entries. */
export function parseIlAppellateDistrictHtml(
  html: string,
  expectedDistrict: number,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const lastSpans = $('[id*="rptJudges_lblLastName_"]').toArray();
  if (lastSpans.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of lastSpans) {
    const id = $(el).attr('id') ?? '';
    const idxMatch = /_(\d+)$/u.exec(id);
    if (!idxMatch?.[1]) continue;
    const idx = idxMatch[1];

    const last = words($(el).text());
    const first = words($(`[id$="rptJudges_lblFirstName_${idx}"]`).first().text());
    const middle = words($(`[id$="rptJudges_lblMiddleName_${idx}"]`).first().text());
    const title = words($(`[id$="rptJudges_lblTitle_${idx}"]`).first().text());
    const districtRaw = words($(`[id$="rptJudges_lblDistrict_${idx}"]`).first().text());

    if (!/Appellate\s+Court/iu.test(title)) continue;
    const districtNum = districtRaw || String(expectedDistrict);
    const ordinal = DISTRICT_ORDINAL[districtNum];
    if (!ordinal) {
      unread.push(`${first} ${last} | district=${districtNum}`);
      continue;
    }

    const combined = words([first, middle, last].filter(Boolean).join(' '));
    const holder = parseJudgeName(combined);
    if (holder === null) {
      unread.push(`District ${districtNum} | ${combined}`);
      continue;
    }

    const dedupeKey = `${districtNum}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const officeTitle = `Illinois Appellate Court Justice, ${ordinal} District`;
    rows.push(
      directoryRow({
        directory: IL_APPELLATE_JUDGES.key,
        unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
        officeTitle,
        holder,
        role: title || 'Appellate Court Justice',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads all five Illinois Appellate Court district pages through the fetcher. */
export async function readIlAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_APPELLATE_JUDGES.key;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const seen = new Set<string>();
  let fetched = 0;

  for (const target of IL_APPELLATE_DISTRICT_URLS) {
    const file = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'IL',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    fetched += 1;

    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseIlAppellateDistrictHtml(html, target.district, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    for (const row of parsed.rows) {
      const key = `${row.officeTitle ?? ''}|${row.holder?.full.toLowerCase() ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      allRows.push(row);
    }
    allUnread.push(...parsed.unread);
  }

  if (allRows.length < 35 || allRows.length > 80) {
    return { kind: 'format', directory, url: IL_APPELLATE_JUDGES.url };
  }
  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, fetched, clean.droppedContact, allUnread.length),
    refused: [],
    failed: [],
    unreadLines: allUnread,
  };
}
