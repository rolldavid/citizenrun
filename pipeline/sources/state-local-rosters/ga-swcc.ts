// Georgia Soil and Water Conservation District elected supervisors from the
// Georgia Soil and Water Conservation Commission statewide supervisor roster
// (`https://gaswcc.georgia.gov/soil-water-conservation-districts/who-are-my-swcd-supervisors`).
//
// Under O.C.G.A. § 2-6-29, each district has both elected and appointed
// supervisors. Only rows explicitly marked `(e)` for elected with a named
// sitting supervisor are emitted; appointed `(a)` rows and vacant seats are
// excluded. The table holds no personal contact columns, and every output row
// passes `cleanRows`.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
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

export const SOURCE_IDS = ['ga-swcc-supervisors'] as const;

export const GA_SWCC_URL =
  'https://gaswcc.georgia.gov/soil-water-conservation-districts/who-are-my-swcd-supervisors';

export const GA_SWCC_SUPERVISORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'GA',
  name: 'Georgia Soil and Water Conservation Commission Elected District Supervisors',
  publisher: 'Georgia Soil and Water Conservation Commission',
  url: GA_SWCC_URL,
  hosts: ['gaswcc.georgia.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://georgia.gov/privacy-and-security',
    sentence:
      'Official State of Georgia public records portal with no restriction on automated reading or public reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Single-page official table listing Georgia Soil and Water Conservation District supervisors across all 41 districts and 159 counties; retains only elected `(e)` non-vacant supervisors with zero contact columns.',
};

const MAX_PAGE_BYTES = 2_000_000;

const NON_INCUMBENT_WORDS =
  /\b(?:vacan\w*|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|open|unfilled|none|n\/a|unknown)\b/iu;

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[\p{L}][\p{L}.' -]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

function normalizeDistrictName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+soil\s+and\s+water\s+conservation\s+district$/iu, '')
    .replace(/\s+swcd$/iu, '')
    .trim();
  if (!/^[\p{L}][\p{L}.'& -]{1,50}$/u.test(cleaned)) return null;
  return `${cleaned} Soil and Water Conservation District`;
}

function normalizeRole(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s*,\s*/gu, ', ')
    .trim();
  if (cleaned === '' || NON_INCUMBENT_WORDS.test(cleaned)) return null;
  return cleaned;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the Georgia SWCC statewide supervisor HTML table. */
export function parseGaSwccSupervisors(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let foundHeader = false;
  let unread = 0;

  for (const tr of $('table tr').toArray()) {
    const headerCells = $(tr)
      .children('th')
      .toArray()
      .map((cell) => words($(cell).text()).toUpperCase());
    if (
      headerCells.length >= 6 &&
      headerCells[0] === 'COUNTY' &&
      headerCells[1] === 'DISTRICT' &&
      headerCells[2]?.includes('FIRST') &&
      headerCells[3]?.includes('LAST')
    ) {
      foundHeader = true;
      continue;
    }

    const cells = $(tr)
      .children('td')
      .toArray()
      .map((cell) => words($(cell).text()));
    if (cells.length < 6) continue;

    if (
      cells[0]?.toUpperCase() === 'COUNTY' &&
      cells[1]?.toUpperCase() === 'DISTRICT' &&
      cells[2]?.toUpperCase().includes('FIRST')
    ) {
      foundHeader = true;
      continue;
    }
    if (!foundHeader) continue;

    const selectionCode = (cells[5] ?? '').toLowerCase();
    if (selectionCode !== '(e)') continue;

    const county = normalizeCountyName(cells[0] ?? '');
    const district = normalizeDistrictName(cells[1] ?? '');
    const first = words(cells[2] ?? '');
    const last = words(cells[3] ?? '');
    const role = normalizeRole(cells[4] ?? '');

    const rawFull = words(`${first} ${last}`);
    if (rawFull === '' || NON_INCUMBENT_WORDS.test(rawFull)) continue;
    if (county === null || district === null || first === '' || last === '') {
      unread += 1;
      continue;
    }

    const holder = holderName(rawFull);
    const key = holder ? nameKey(holder.first, holder.last) : null;
    if (holder === null || key === null || hasUnsafeComma(holder.full, holder)) {
      unread += 1;
      continue;
    }

    const dedup = `${district.toLowerCase()}|${county.toLowerCase()}|${key}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    const quoteParts = [district, county, holder.full, ...(role ? [role] : []), 'Elected (e)'];
    rawRows.push(
      directoryRow({
        directory: GA_SWCC_SUPERVISORS.key,
        unit: {
          state: 'GA',
          name: district,
          kind: 'special_district',
          county,
        },
        officeTitle: `Supervisor, ${county}`,
        bodyName: 'Board of Supervisors',
        seat: county,
        holder,
        role,
        selection: 'elected',
        sourceUrl: GA_SWCC_URL,
        quote: quoteParts.join(' … '),
        readOn,
      }),
    );
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  if (!foundHeader || cleaned.rows.length === 0) {
    return { kind: 'format', directory: GA_SWCC_SUPERVISORS.key, url: GA_SWCC_URL };
  }

  return {
    kind: 'ok',
    directory: GA_SWCC_SUPERVISORS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the Georgia SWCC elected supervisor directory through the fetcher. */
export async function readGaSwccSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, GA_SWCC_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'GA',
  });
  if (res.kind !== 'ok') return readFailure(GA_SWCC_SUPERVISORS.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseGaSwccSupervisors(html, ctx.today);
}
