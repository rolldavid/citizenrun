// Sitting elected officials of Harris County, Texas (County Judge, 4 Precinct Commissioners,
// County Attorney, County Clerk, District Attorney, District Clerk, Sheriff, County Treasurer,
// Tax Assessor-Collector, and 8 Precinct Constables) from the official Harris County Elected
// Officials directory (`www.harriscountytx.gov/County-Judge-and-Commissioners/Harris-County-Elected-Officials`).
//
// Reads only section headings, office/precinct labels, and sitting holder names inside
// `.DNNContainer_HCEO-Title` cards. Contains no personal contact data; every row passes
// `cleanRows`.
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

export const SOURCE_IDS = ['tx-harris-elected-officials'] as const;

export const TX_HARRIS_OFFICIALS_URL =
  'https://www.harriscountytx.gov/County-Judge-and-Commissioners/Harris-County-Elected-Officials';
export const TX_HARRIS_UNIT_SITE = 'https://www.harriscountytx.gov/';

export const TX_HARRIS_OFFICIALS: DirectorySource = {
  key: 'tx-harris-elected-officials',
  state: 'TX',
  name: 'Harris County Elected Officials Directory',
  publisher: 'Harris County, Texas',
  url: TX_HARRIS_OFFICIALS_URL,
  hosts: ['www.harriscountytx.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.harriscountytx.gov/About/Privacy',
    sentence:
      'All information collected or maintained by Harris County is subject to the Texas Public Information Act (chapter 552, Texas Government code).',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection', 'unitSite'],
  notes:
    'Single-page official Harris County directory of all 20 sitting elected executive, commission, row, and precinct constable offices serving Harris County, Texas. No personal contact fields appear in parsed entries.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office)\b/iu;

const SINGLE_SEAT_TITLES: Readonly<Record<string, string>> = Object.freeze({
  'County Judge': 'Harris County Judge',
  'County Attorney': 'Harris County Attorney',
  'County Clerk': 'Harris County Clerk',
  'District Attorney': 'Harris County District Attorney',
  'District Clerk': 'Harris County District Clerk',
  Sheriff: 'Harris County Sheriff',
  'County Treasurer': 'Harris County Treasurer',
  'Tax Assessor-Collector': 'Harris County Tax Assessor-Collector',
});

const IsoDateSchema = z.iso.date();

/** Maps a Harris County Elected Officials row to its canonical template title. */
export function txHarrisOfficialTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Harris County') return null;
  if (role === 'Commissioner' && seat !== null && /^Precinct [1-4]$/u.test(seat)) {
    return `Harris County Commissioner, ${seat}`;
  }
  if (role === 'Constable' && seat !== null && /^Precinct [1-8]$/u.test(seat)) {
    return `Harris County Constable, ${seat}`;
  }
  return SINGLE_SEAT_TITLES[role] ?? null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Harris County Elected Officials HTML page into sitting `DirectoryRow` entries.
 * Returns null if the expected section containers are missing or duplicate seats occur.
 */
export function parseTxHarrisOfficialsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const containers = $('.DNNContainer_HCEO-Title').toArray();
  if (containers.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const containerEl of containers) {
    const container = $(containerEl);
    const section = words(container.find('.contHCEOTitle .Head').first().text());
    if (section === '' || section === 'Courts') continue;

    for (const itemEl of container.find('.HCEOWrap li .HCEOTitle').toArray()) {
      const spans = $(itemEl).children('span').toArray();
      if (spans.length < 2) continue;
      const label = words($(spans[0]).text());
      const rawName = words($(spans[1]).text());
      if (label === '' || rawName === '') continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let seat: string | null = null;

      if (section === 'County Judge' && label === 'County Judge') {
        officeTitle = 'County Judge';
        bodyName = 'Commissioners Court';
      } else if (section === 'Commissioners' && /^Precinct [1-4]$/u.test(label)) {
        officeTitle = 'Commissioner';
        bodyName = 'Commissioners Court';
        seat = label;
      } else if (section === 'Constables' && /^Precinct [1-8]$/u.test(label)) {
        officeTitle = 'Constable';
        seat = label;
      } else if (
        (section === 'Administration of Justice' || section === 'Fiscal Services') &&
        Object.hasOwn(SINGLE_SEAT_TITLES, label)
      ) {
        officeTitle = label;
      } else {
        unread.push(`${section} | ${label} | ${rawName}`);
        continue;
      }

      if (BLOCKED_NAME.test(rawName)) {
        unread.push(`${section} | ${label} | ${rawName}`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`${section} | ${label} | ${rawName}`);
        continue;
      }

      const seatKey = `${officeTitle}|${seat ?? ''}`;
      if (seen.has(seatKey)) return null;
      seen.add(seatKey);

      rows.push(
        directoryRow({
          directory: TX_HARRIS_OFFICIALS.key,
          unit: { state: 'TX', name: 'Harris County', kind: 'county', county: null },
          officeTitle,
          bodyName,
          seat,
          holder,
          selection: 'elected',
          unitSite: TX_HARRIS_UNIT_SITE,
          sourceUrl: source.sourceUrl,
          quote: words(`Harris County | ${section} | ${label} | ${rawName}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') || byteOrder(a.seat ?? '', b.seat ?? ''),
  );
  return { rows, unread };
}

/** Reads Harris County sitting elected officials through the fetcher. */
export async function readTxHarrisOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_HARRIS_OFFICIALS.key;
  const file = await fetchBody(ctx, TX_HARRIS_OFFICIALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'TX',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseTxHarrisOfficialsHtml(html, {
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
