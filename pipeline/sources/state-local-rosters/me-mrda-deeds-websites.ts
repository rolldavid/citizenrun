// Maine County Registries of Deeds official portal links from the Maine Registry of Deeds
// Association (`https://www.maineregistryofdeeds.com/`). Covers all 16 Maine counties (17
// statutory Registries of Deeds, including Aroostook County's Northern and Southern districts).
//
// Reads only the county registry links on the statewide portal; excludes fraud-alert signup links
// and never parses or retains personal contact data.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['me-mrda-deeds-websites'] as const;

export const ME_MRDA_PORTAL_URL = 'https://www.maineregistryofdeeds.com/';
export const ME_MRDA_MIN_REGISTRIES = 16;

export const ME_MRDA_DEEDS_WEBSITES: DirectorySource = {
  key: 'me-mrda-deeds-websites',
  state: 'ME',
  name: 'Maine Registry of Deeds Association: County Registry Portal',
  publisher: 'Maine Registry of Deeds Association',
  url: ME_MRDA_PORTAL_URL,
  hosts: ['www.maineregistryofdeeds.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'officePage'],
  notes:
    'Official Maine Registry of Deeds Association single web portal linking all 17 county Registries of Deeds across all 16 Maine counties (including Aroostook North and South). Zero personal data is read.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const ME_REGISTRIES: Readonly<
  Record<string, { readonly county: string; readonly seat: string | null }>
> = {
  androscoggin: { county: 'Androscoggin County', seat: null },
  'aroostook north': { county: 'Aroostook County', seat: 'Northern District' },
  'aroostook south': { county: 'Aroostook County', seat: 'Southern District' },
  cumberland: { county: 'Cumberland County', seat: null },
  franklin: { county: 'Franklin County', seat: null },
  hancock: { county: 'Hancock County', seat: null },
  kennebec: { county: 'Kennebec County', seat: null },
  knox: { county: 'Knox County', seat: null },
  lincoln: { county: 'Lincoln County', seat: null },
  oxford: { county: 'Oxford County', seat: null },
  penobscot: { county: 'Penobscot County', seat: null },
  piscataquis: { county: 'Piscataquis County', seat: null },
  sagadahoc: { county: 'Sagadahoc County', seat: null },
  somerset: { county: 'Somerset County', seat: null },
  waldo: { county: 'Waldo County', seat: null },
  washington: { county: 'Washington County', seat: null },
  york: { county: 'York County', seat: null },
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Maine Registry of Deeds Association portal HTML into official `officePage` rows for
 * all 17 county Registries of Deeds.
 */
export function parseMeMrdaDeedsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = ME_MRDA_MIN_REGISTRIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const anchors = $('a[href]').toArray();
  if (anchors.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of anchors) {
    const label = words($(el).text()).toLowerCase();
    const entry = ME_REGISTRIES[label];
    if (entry === undefined) continue;

    const rawHref = words($(el).attr('href') ?? '');
    if (/fraudalert/iu.test(rawHref)) continue;
    const url = officialUrl(rawHref);
    if (url === null) continue;
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'maineregistryofdeeds.com' || host.endsWith('.maineregistryofdeeds.com')) continue;

    const dedupeKey = `${entry.county}|${entry.seat ?? ''}`.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const quote =
      entry.seat !== null
        ? `${entry.county} Register of Deeds (${entry.seat}) | ${url}`
        : `${entry.county} Register of Deeds | ${url}`;

    rows.push(
      directoryRow({
        directory: ME_MRDA_DEEDS_WEBSITES.key,
        unit: { state: 'ME', name: entry.county, kind: 'county', county: null },
        officeTitle: 'Register of Deeds',
        seat: entry.seat,
        officePage: url,
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.seat ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.seat ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Maine Registry of Deeds Association statewide portal. */
export async function readMeMrdaDeedsWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ME_MRDA_DEEDS_WEBSITES.key;
  const file = await fetchBody(ctx, ME_MRDA_PORTAL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ME',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMeMrdaDeedsHtml(html, {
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
