// Montana State Library ASPeN Positions directory reader for Montana's three elected public
// library districts (MCA Title 22, chapter 1, part 7; MCA 22-1-706):
//   - North Lake County Public Library District (Lake County)
//   - North Valley Independent Library District (Ravalli County)
//   - Plains Public Library District (Sanders County)
//
// Reads the plain HTML 4-column table at `https://mslservices.mt.gov/ASPeN/Positions/` strictly in
// memory (`transientStream: true`). Excludes the ~117 municipal and county libraries with
// appointed boards, and excludes all staff and library directors—keeping ONLY rows for the three
// elected library districts whose role is `Board Chair` or `Board Member (Public Library)`.
//
// Note: The ASPeN positions table prints no publication date and no term end dates (`asOf: null`,
// `termStart: null`, `termEnd: null`).
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mt-aspen-library-boards'] as const;

export const MT_ASPEN_POSITIONS_URL = 'https://mslservices.mt.gov/ASPeN/Positions/';

export const MT_ASPEN_LIBRARY_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'Montana State Library — ASPeN Public Library District Trustees',
  publisher: 'Montana State Library',
  url: MT_ASPEN_POSITIONS_URL,
  hosts: ['mslservices.mt.gov'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://msl.mt.gov/',
    sentence: 'Public Montana State Library ASPeN directory listing public library board trustees.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the Montana State Library ASPeN Positions HTML table strictly in memory (`transientStream: true`), filtering strictly to the three elected Montana public library districts (North Lake County, North Valley in Ravalli County, Plains) and strictly to Board Chair and Board Member (Public Library) roles. Page prints no date or term end.',
};

const MAX_HTML_BYTES = 12_000_000;
const IsoDateSchema = z.iso.date();

export type MtElectedLibraryDistrict = {
  /** Exact library name as printed in the ASPeN table. */
  readonly aspenName: string;
  /** Canonical Census Government Units name for matching. */
  readonly unitName: string;
  /** Montana county name. */
  readonly county: string;
  /** Census 6-digit PID (`census:<pid6>`). */
  readonly unitKey: string;
};

/** The three Montana public library districts with elected 5-trustee boards (MCA 22-1-706). */
export const MT_ELECTED_LIBRARY_DISTRICTS: readonly MtElectedLibraryDistrict[] = [
  {
    aspenName: 'North Lake County Public Library',
    unitName: 'North Lake County Public Library District',
    county: 'Lake',
    unitKey: 'census:236782',
  },
  {
    aspenName: 'North Valley Public Library',
    unitName: 'North Valley Independent Library District',
    county: 'Ravalli',
    unitKey: 'census:236794',
  },
  {
    aspenName: 'Plains Public Library District',
    unitName: 'Plains Public Library District',
    county: 'Sanders',
    unitKey: 'census:220169',
  },
] as const;

const DISTRICT_BY_ASPEN_NAME: ReadonlyMap<string, MtElectedLibraryDistrict> = new Map(
  MT_ELECTED_LIBRARY_DISTRICTS.flatMap((d) => [
    [d.aspenName.toLowerCase(), d],
    [d.unitName.toLowerCase(), d],
  ]),
);

const ALLOWED_BOARD_ROLES: ReadonlyMap<string, 'Board Chair' | 'Board Member'> = new Map([
  ['board chair', 'Board Chair'],
  ['board member (public library)', 'Board Member'],
]);

const STAFF_POSITION_RE =
  /\b(?:director|librarian|assistant|clerk|staff|manager|coordinator|specialist|technician|bookkeeper|cataloger|circulation|shelver|youth\s+services)\b/iu;

export type ParsedMtAspenResult = {
  readonly rows: readonly DirectoryRow[];
  readonly skippedOtherLibraries: number;
  readonly skippedNonBoardRoles: number;
  readonly unreadLines: readonly string[];
};

/**
 * Parses the Montana State Library ASPeN Positions 4-column HTML table (`Name`, `Position`,
 * `Library`, `Role`) strictly in memory, returning only trustees of the three elected library
 * districts with role `Board Chair` or `Board Member (Public Library)`.
 */
export function parseMtAspenPositionsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): ParsedMtAspenResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  let targetTable: ReturnType<typeof $> | null = null;
  let nameIdx = 0;
  let positionIdx = 1;
  let libraryIdx = 2;
  let roleIdx = 3;

  for (const table of tables) {
    const $table = $(table);
    const headerCells = $table
      .find('thead th, tr:first-child th, tr:first-child td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());

    const nIdx = headerCells.findIndex((h) => /^name$/u.test(h) || /\bperson\b/u.test(h));
    const lIdx = headerCells.findIndex((h) => /\blibrary\b|\borganization\b/u.test(h));
    const rIdx = headerCells.findIndex((h) => /\brole\b/u.test(h));
    const pIdx = headerCells.findIndex((h) => /\bposition\b|\btitle\b/u.test(h));

    if (nIdx >= 0 && lIdx >= 0 && rIdx >= 0) {
      targetTable = $table;
      nameIdx = nIdx;
      positionIdx = pIdx >= 0 ? pIdx : 1;
      libraryIdx = lIdx;
      roleIdx = rIdx;
      break;
    }
  }

  if (targetTable === null) return null;

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let skippedOtherLibraries = 0;
  let skippedNonBoardRoles = 0;

  for (const tr of targetTable.find('tr').toArray()) {
    const $tr = $(tr);
    if ($tr.find('th').length > 0) continue;
    const tds = $tr
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (tds.length < 4) continue;

    // Skip repeated header rows rendered with `<td>`.
    if (
      tds[nameIdx]?.toLowerCase() === 'name' &&
      tds[libraryIdx]?.toLowerCase() === 'library' &&
      tds[roleIdx]?.toLowerCase() === 'role'
    ) {
      continue;
    }

    const rawName = tds[nameIdx] ?? '';
    const rawPosition = tds[positionIdx] ?? '';
    const rawLibrary = tds[libraryIdx] ?? '';
    const rawRole = tds[roleIdx] ?? '';

    const district = DISTRICT_BY_ASPEN_NAME.get(rawLibrary.toLowerCase());
    if (district === undefined) {
      skippedOtherLibraries += 1;
      continue;
    }

    const normalizedRole = ALLOWED_BOARD_ROLES.get(rawRole.toLowerCase());
    if (normalizedRole === undefined) {
      skippedNonBoardRoles += 1;
      continue;
    }

    // Extra safety guard: never admit library staff or directors even if a role cell is mislabeled.
    if (rawPosition !== '' && STAFF_POSITION_RE.test(rawPosition)) {
      skippedNonBoardRoles += 1;
      continue;
    }

    // Normalize "Last, First" when present without a generational suffix.
    const commaMatch = /^([^,]+),\s*([^,]+)$/u.exec(rawName);
    const orderedName =
      commaMatch?.[1] &&
      commaMatch[2] &&
      !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaMatch[2].trim())
        ? `${commaMatch[2].trim()} ${commaMatch[1].trim()}`
        : rawName;

    const holder = parseRosterPerson(orderedName);
    if (holder === null) {
      unread.push(`${district.unitName} | ${rawName}`);
      continue;
    }

    const pKey = nameKey(holder.first, holder.last);
    const dedupeKey = `${district.unitKey}|${pKey ?? holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rawRows.push(
      directoryRow({
        directory: MT_ASPEN_LIBRARY_BOARDS.key,
        unit: {
          state: 'MT',
          name: district.unitName,
          kind: 'special_district',
          county: district.county,
        },
        officeTitle: 'Board of Trustees',
        bodyName: 'Board of Trustees',
        holder,
        role: normalizedRole,
        termStart: null,
        termEnd: null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${district.aspenName} | ${rawRole} | ${holder.full}`),
        readOn: source.readOn,
        asOf: null,
      }),
    );
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    skippedOtherLibraries,
    skippedNonBoardRoles,
    unreadLines: withoutContact(unread),
  };
}

/** Streams and parses the Montana State Library ASPeN Positions table strictly in memory. */
export async function readMtAspenLibraryBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_ASPEN_LIBRARY_BOARDS.key;
  const res = await readInMemory(
    ctx.fetcher,
    {
      url: MT_ASPEN_POSITIONS_URL,
      class: 'adapter',
      state: 'MT',
      transientStream: true,
    },
    MAX_HTML_BYTES,
  );
  if (res.kind !== 'read') {
    return readFailure(directory, failureOf(MT_ASPEN_POSITIONS_URL, res));
  }

  const html = new TextDecoder().decode(res.bytes);
  const parsed = parseMtAspenPositionsHtml(html, {
    sourceUrl: res.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unreadLines,
  };
}
