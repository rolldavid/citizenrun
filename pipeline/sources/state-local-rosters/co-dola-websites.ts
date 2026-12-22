// Colorado: the Department of Local Affairs' public local-governments CSV (`lginfo.csv`), read
// for active counties, municipalities and public school districts. Special districts in the same
// file are handled separately by `sd-rosters.ts`, which explicitly skips County, Municipality and
// School rows; reading those rows here feeds all 62 counties, 239 municipalities (including Denver
// and Broomfield) and 174 public school districts into governing-body site discovery (B1). Charter
// schools and inactive entities are excluded. No contact columns exist in the file (D-084).
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const CO_DOLA_LGINFO_URL = 'https://storage.googleapis.com/co-publicdata/lginfo.csv';

export const CO_DOLA_WEBSITES: DirectorySource = {
  key: 'co-dola-websites',
  state: 'CO',
  name: 'Colorado Local Governments Directory (Municipalities, Counties and School Districts)',
  publisher: 'Colorado Department of Local Affairs',
  url: CO_DOLA_LGINFO_URL,
  hosts: ['storage.googleapis.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence: null,
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Active counties, municipalities and public school districts from the Department of Local Affairs lginfo.csv file; excludes special districts (read by sd-rosters) and individual charter schools.',
};

const CSV_MAX_BYTES = 10_000_000;
const REQUIRED_COLUMNS = [
  'LG_ID',
  'DLGNAME',
  'TYPENAME',
  'TYPE_CATEGORY',
  'DESCRIPTION',
  'URL',
] as const;
const LG_ID_PATTERN = /^\d{5}$/u;

/** Parses one active CO DOLA County, Municipality or School District row into a DirectoryUnit. */
export function parseCoDolaUnit(
  dlgName: string,
  typeName: string,
  typeCategory: string,
): DirectoryUnit | null {
  const name = words(dlgName);
  const type = words(typeName);
  const category = words(typeCategory);
  if (name === '') return null;

  if (category === 'County' && type === 'Counties') {
    const clean = words(name.replace(/\s+County$/iu, ''));
    return clean === '' ? null : { state: 'CO', name: clean, kind: 'county', county: null };
  }

  if (category === 'Municipality') {
    if (/,\s*City\s+and\s+County\s+of$/iu.test(name)) {
      const clean = words(name.replace(/,\s*City\s+and\s+County\s+of$/iu, ''));
      return clean === '' ? null : { state: 'CO', name: clean, kind: 'city', county: null };
    }
    if (/,\s*City\s+of$/iu.test(name)) {
      const clean = words(name.replace(/,\s*City\s+of$/iu, ''));
      return clean === '' ? null : { state: 'CO', name: clean, kind: 'city', county: null };
    }
    if (/,\s*Town\s+of$/iu.test(name)) {
      const clean = words(name.replace(/,\s*Town\s+of$/iu, ''));
      return clean === '' ? null : { state: 'CO', name: clean, kind: 'town', county: null };
    }
    return { state: 'CO', name, kind: 'city', county: null };
  }

  if (category === 'School' && type === 'School Districts') {
    return { state: 'CO', name, kind: 'school_district', county: null };
  }

  return null;
}

/** Parses Colorado DOLA `lginfo.csv` into site-candidate DirectoryRows, or null on invalid CSV/header. */
export function parseCoDolaWebsites(
  csv: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } | null {
  let records: string[][];
  try {
    records = parse(csv, { bom: true, skip_empty_lines: true });
  } catch {
    return null;
  }

  const header = (records.shift() ?? []).map((cell) => words(cell));
  const indices = new Map<string, number>();
  for (const col of REQUIRED_COLUMNS) {
    const idx = header.indexOf(col);
    if (idx < 0 || header.lastIndexOf(col) !== idx) return null;
    indices.set(col, idx);
  }

  const at = (row: readonly string[], col: (typeof REQUIRED_COLUMNS)[number]): string =>
    words(row[indices.get(col) ?? -1] ?? '');

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const record of records) {
    const lgId = at(record, 'LG_ID');
    const status = at(record, 'DESCRIPTION');
    if (!LG_ID_PATTERN.test(lgId) || status !== 'Active') continue;

    const dlgName = at(record, 'DLGNAME');
    const typeName = at(record, 'TYPENAME');
    const typeCategory = at(record, 'TYPE_CATEGORY');
    const unit = parseCoDolaUnit(dlgName, typeName, typeCategory);
    if (unit === null) continue;

    const rawUrl = at(record, 'URL');
    if (rawUrl === '' || rawUrl.toUpperCase() === 'NA') continue;

    const unitSite = officialUrl(rawUrl);
    if (unitSite === null) {
      unread.push(`LG_ID ${lgId}: ${dlgName} -> ${rawUrl}`);
      continue;
    }

    const dedupeKey = `${lgId}|${unitSite}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: CO_DOLA_WEBSITES.key,
        unit,
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `LG_ID ${lgId}: ${dlgName} (${typeName}) -> ${rawUrl}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Reads the Colorado DOLA `lginfo.csv` file through the fetcher. */
export async function readCoDolaWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = CO_DOLA_WEBSITES.key;
  const file = await fetchBody(ctx, CO_DOLA_LGINFO_URL, {
    class: 'adapter',
    maxBytes: CSV_MAX_BYTES,
    state: 'CO',
  });
  if (file.kind !== 'ok') return readFailure(key, file);

  const csv = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCoDolaWebsites(csv, { sourceUrl: file.finalUrl, readOn: ctx.today });
  if (parsed === null) return { kind: 'format', directory: key, url: file.finalUrl };
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: file.finalUrl };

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
