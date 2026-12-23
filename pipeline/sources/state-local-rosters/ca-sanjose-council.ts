// City of San Jose sitting City Council roster from the City's public Open Data
// Council District layer (ArcGIS Hub CSV export). Emits the sitting Councilmember
// for each of the 10 council districts along with the official district page URL
// and last-updated date. Discards PHONE and all GIS/census columns at parse time.
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-sanjose-council'] as const;

export const CA_SANJOSE_COUNCIL_URL =
  'https://gisdata-csj.opendata.arcgis.com/api/download/v1/items/001373893c8347d4b36cf15a6103f78c/csv?layers=120';

export const CA_SANJOSE_COUNCIL: DirectorySource = {
  key: 'ca-sanjose-council',
  state: 'CA',
  name: 'City of San Jose Council Districts (Open Data)',
  publisher: 'City of San Jose',
  url: CA_SANJOSE_COUNCIL_URL,
  hosts: ['gisdata-csj.opendata.arcgis.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://data.sanjoseca.gov/about',
    sentence:
      'The City of San José Open Data Portal gives everyone free access to public City data in open, machine-readable formats.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'officePage', 'asOf'],
  notes:
    'All 10 San Jose City Council districts from the official ArcGIS Hub open-data CSV export; retains Councilmember name, district number, district URL and last-updated date while discarding PHONE and GIS/census columns.',
};

const CSV_MAX_BYTES = 2_000_000;
const REQUIRED_COLUMNS = ['DISTRICT', 'COUNCILMEMBER', 'DISTRICTURL', 'LASTUPDATE'] as const;
const DISTRICT_NUMBER = /^(?:[1-9]|10)$/u;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|unfilled|interim|acting|tbd|pending|unknown|none|open)\b/iu;
const UPDATED_DATE = /^(\d{4})[/-](\d{2})[/-](\d{2})(?:$|[\sT])/u;

type CsvRecord = Readonly<Record<string, string | undefined>>;

/** Normalizes `YYYY/MM/DD HH:MM:SS+00` or ISO date strings to `YYYY-MM-DD`, or null. */
export function parseSanJoseUpdatedDate(raw: string): string | null {
  const match = UPDATED_DATE.exec(words(raw));
  if (match === null) return null;
  const [, year = '', month = '', day = ''] = match;
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/**
 * Parses the San Jose Council District CSV into sitting Councilmember DirectoryRows.
 * Returns null if the CSV is malformed, lacks required columns, or has duplicate districts.
 */
export function parseSanJoseCouncilCsv(
  csv: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } | null {
  let records: CsvRecord[];
  try {
    records = parse<CsvRecord>(csv, {
      bom: true,
      columns: true,
      skip_empty_lines: true,
      relax_column_count: false,
    });
  } catch {
    return null;
  }

  const first = records[0];
  if (first === undefined || REQUIRED_COLUMNS.some((col) => !(col in first))) {
    return null;
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenDistricts = new Set<string>();

  for (const record of records) {
    const district = words(record['DISTRICT'] ?? '');
    if (!DISTRICT_NUMBER.test(district) || seenDistricts.has(district)) {
      return null;
    }
    seenDistricts.add(district);

    const rawName = words(record['COUNCILMEMBER'] ?? '');
    const officePage = officialUrl(words(record['DISTRICTURL'] ?? ''));
    const asOf = parseSanJoseUpdatedDate(record['LASTUPDATE'] ?? '');

    if (rawName === '' || NON_INCUMBENT.test(rawName)) {
      unread.push(`District ${district}: ${rawName || 'empty'}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || holder.first === null || holder.last === null) {
      unread.push(`District ${district}: ${rawName}`);
      continue;
    }

    const seat = `District ${district}`;
    const quoteParts = [`San Jose City Council, ${seat}: ${holder.full}`];
    if (asOf !== null) quoteParts.push(`updated ${asOf}`);

    rows.push(
      directoryRow({
        directory: CA_SANJOSE_COUNCIL.key,
        unit: {
          state: 'CA',
          name: 'San Jose',
          kind: 'city',
          county: 'Santa Clara',
        },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        holder,
        officePage,
        asOf,
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Fetches and parses the San Jose City Council open-data CSV through the fetcher. */
export async function readSanJoseCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const key = CA_SANJOSE_COUNCIL.key;
  const fetched = await fetchBody(ctx, CA_SANJOSE_COUNCIL_URL, {
    class: 'adapter',
    state: 'CA',
    maxBytes: CSV_MAX_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(key, fetched);

  const csv = new TextDecoder('utf-8').decode(fetched.bytes);
  const parsed = parseSanJoseCouncilCsv(csv, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory: key, url: fetched.finalUrl };
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: fetched.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
