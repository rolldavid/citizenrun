// Connecticut Office of Policy and Management: Municipal Chief Executive Officer List PDF.
// Lists the chief executive officer of every Connecticut city, town and borough alongside
// appointed managers and administrators. Reads only the Municipality, Name and Title columns
// (by PDF baseline coordinate), keeping exclusively sitting elected chief officials (Mayors,
// First Selectmen/Selectwomen/Selectpersons and Borough Wardens) and excluding all appointed
// managers/administrators, acting/interim/vacant entries and all phone or email columns.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
} from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const CT_OPM_CEOS_URL =
  'https://portal.ct.gov/opm/-/media/opm/igpp/municipal-directories/chief-executive-officer-listing.pdf';

export const CT_OPM_CEOS: DirectorySource = {
  key: 'ct-opm-ceos',
  state: 'CT',
  name: 'Connecticut OPM Chief Executive Officer List',
  publisher: 'Connecticut Office of Policy and Management',
  url: CT_OPM_CEOS_URL,
  hosts: ['portal.ct.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://portal.ct.gov/Policies/Disclaimer',
    sentence:
      'The State of Connecticut is dedicated to the practice of democracy and strongly believes in the free exchange of ideas.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Official Connecticut OPM directory of municipal chief executive officers; retains only sitting elected Mayors, First Selectmen/Selectwomen/Selectpersons and Borough Wardens while excluding appointed managers/administrators and all phone and email columns.',
};

const PDF_MAX_BYTES = 5_000_000;
const SAME_ROW_TOLERANCE = 3;

/** Connecticut's 19 consolidated cities plus the City of Groton, whose Census units are cities. */
const CT_CONSOLIDATED_CITIES = new Set([
  'Ansonia',
  'Bridgeport',
  'Bristol',
  'Danbury',
  'Derby',
  'Hartford',
  'Meriden',
  'Middletown',
  'Milford',
  'New Britain',
  'New Haven',
  'New London',
  'Norwalk',
  'Norwich',
  'Shelton',
  'Stamford',
  'Torrington',
  'Waterbury',
  'West Haven',
]);

const VACANT_OR_NON_INCUMBENT =
  /\b(?:vacant|vacancy|acting|interim|pending|unfilled|tbd|open|unknown|none|former|resigned|deceased|elect|manager|administrator|director|supervisor|office|clerk|selectman|selectwoman|mayor|warden)\b/iu;

const PAGE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;

/** Parses an `M/D/YYYY` stamp printed on the OPM PDF into ISO `YYYY-MM-DD`. */
export function parseOpmStampDate(value: string): string | null {
  const match = PAGE_DATE.exec(words(value));
  if (match === null) return null;
  const [, m = '', d = '', y = ''] = match;
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/**
 * Normalizes a Connecticut OPM CEO title to a canonical elected title, or returns null for
 * appointed managers/administrators, acting/interim roles and non-elected titles.
 */
export function electedCtCeoTitle(rawTitle: string): 'First Selectman' | 'Mayor' | 'Warden' | null {
  const title = words(rawTitle);
  if (/^First\s+Select(?:man|woman|person)$/iu.test(title)) return 'First Selectman';
  if (/^Mayor$/iu.test(title)) return 'Mayor';
  if (/^Warden$/iu.test(title)) return 'Warden';
  return null;
}

/** Maps a CT OPM CEO row's municipality label and elected title to its DirectoryUnit. */
export function parseCtCeoUnit(
  rawMunicipality: string,
  electedTitle: 'First Selectman' | 'Mayor' | 'Warden',
): DirectoryUnit | null {
  const label = words(rawMunicipality);
  if (label === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(label)) return null;

  if (/^City\s+of\s+/iu.test(label)) {
    const name = words(label.replace(/^City\s+of\s+/iu, ''));
    return name === '' ? null : { state: 'CT', name, kind: 'city', county: null };
  }
  if (/\s+Borough$/iu.test(label)) {
    const name = words(label.replace(/\s+Borough$/iu, ''));
    return name === '' ? null : { state: 'CT', name, kind: 'borough', county: null };
  }

  let kind: DirectoryUnitKind;
  if (electedTitle === 'Warden') {
    kind = 'borough';
  } else if (electedTitle === 'Mayor' && CT_CONSOLIDATED_CITIES.has(label)) {
    kind = 'city';
  } else {
    kind = 'town';
  }
  return { state: 'CT', name: label, kind, county: null };
}

/**
 * Maps a CT OPM CEO row to the exact single-seat municipal template title in
 * `data/templates/ct/municipal.yaml` (`First selectman, {jurisdiction}` or
 * `Mayor, {jurisdiction}`). Returns null when no exact template office applies.
 */
export function ctOpmCeoOfficeTitle(unitName: string, role: string): string | null {
  const name = words(unitName);
  if (name === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(name)) return null;
  if (role === 'First Selectman') {
    return `First selectman, ${name} town`;
  }
  if (role === 'Mayor' && CT_CONSOLIDATED_CITIES.has(name)) {
    return `Mayor, ${name} city`;
  }
  return null;
}

type ColumnBounds = {
  readonly nameCol: number;
  readonly titleCol: number;
  readonly phoneCol: number;
};

/**
 * Groups items into horizontal table rows. OPM exports this landscape report with rotated page
 * coordinates where each table row shares an `x` coordinate (increasing downward) and columns
 * progress left-to-right along `y`. Standard unrotated pages (shared `y`, columns along `x`) are
 * also handled automatically by detecting which axis carries the `MUNICIPALITY` / `NAME` / `TITLE`
 * header row.
 */
function extractTableRows(page: readonly PdfItem[]): {
  readonly bounds: ColumnBounds | null;
  readonly rows: readonly (readonly { readonly pos: number; readonly str: string }[])[];
  readonly asOf: string | null;
} {
  const muniHeader = page.find((it) => words(it.str).toUpperCase() === 'MUNICIPALITY');
  const nameHeader = page.find((it) => words(it.str).toUpperCase() === 'NAME');
  const titleHeader = page.find((it) => words(it.str).toUpperCase() === 'TITLE');
  const phoneHeader = page.find((it) => words(it.str).toUpperCase() === 'PHONE');
  if (
    muniHeader === undefined ||
    nameHeader === undefined ||
    titleHeader === undefined ||
    phoneHeader === undefined
  ) {
    return { bounds: null, rows: [], asOf: null };
  }

  const rotated = Math.abs(muniHeader.x - nameHeader.x) <= SAME_ROW_TOLERANCE;
  const rowAxis = (it: PdfItem): number => (rotated ? it.x : it.y);
  const colAxis = (it: PdfItem): number => (rotated ? it.y : it.x);

  const headerRowPos = rowAxis(muniHeader);
  const nameCol = colAxis(nameHeader);
  const titleCol = colAxis(titleHeader);
  const phoneCol = colAxis(phoneHeader);
  if (!(colAxis(muniHeader) < nameCol && nameCol < titleCol && titleCol < phoneCol)) {
    return { bounds: null, rows: [], asOf: null };
  }

  let asOf: string | null = null;
  const grouped = new Map<number, { pos: number; str: string }[]>();

  for (const item of page) {
    const text = words(item.str);
    if (text === '') continue;
    const maybeDate = parseOpmStampDate(text);
    if (maybeDate !== null) {
      asOf = maybeDate;
      continue;
    }
    const rPos = rowAxis(item);
    // Skip title/header rows above or on the column header line.
    if (
      rotated
        ? rPos <= headerRowPos + SAME_ROW_TOLERANCE
        : rPos >= headerRowPos - SAME_ROW_TOLERANCE
    ) {
      continue;
    }
    let key = [...grouped.keys()].find((k) => Math.abs(k - rPos) <= SAME_ROW_TOLERANCE);
    if (key === undefined) {
      key = rPos;
      grouped.set(key, []);
    }
    grouped.get(key)?.push({ pos: colAxis(item), str: text });
  }

  const sortedRows = [...grouped.entries()]
    .sort(([a], [b]) => (rotated ? a - b : b - a))
    .map(([, cells]) => cells.sort((a, b) => a.pos - b.pos));

  return {
    bounds: {
      nameCol: Math.min(nameCol - 45, Math.floor((colAxis(muniHeader) + nameCol) / 2) + 20),
      titleCol: Math.min(titleCol - 80, Math.floor((nameCol + titleCol) / 2)),
      phoneCol: phoneCol - 50,
    },
    rows: sortedRows,
    asOf,
  };
}

/** Parses the Connecticut OPM Chief Executive Officer List PDF pages into DirectoryRows. */
export function parseCtOpmCeos(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } | null {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let headerPages = 0;

  for (const page of pages) {
    const extracted = extractTableRows(page);
    if (extracted.bounds === null) continue;
    headerPages++;
    const { nameCol, titleCol, phoneCol } = extracted.bounds;

    for (const cells of extracted.rows) {
      const rawMuni = words(
        cells
          .filter((c) => c.pos < nameCol)
          .map((c) => c.str)
          .join(' '),
      );
      const rawName = words(
        cells
          .filter((c) => c.pos >= nameCol && c.pos < titleCol)
          .map((c) => c.str)
          .join(' '),
      );
      // Never read phone or email columns (pos >= phoneCol).
      const rawTitle = words(
        cells
          .filter((c) => c.pos >= titleCol && c.pos < phoneCol)
          .map((c) => c.str)
          .join(' '),
      );

      if (rawMuni === '' || rawTitle === '') continue;
      if (/^\d+$/u.test(rawMuni)) continue;

      const officeTitle = electedCtCeoTitle(rawTitle);
      if (officeTitle === null) continue;

      const unit = parseCtCeoUnit(rawMuni, officeTitle);
      if (unit === null) {
        unread.push(`${rawMuni} | ${rawTitle}`);
        continue;
      }

      if (rawName === '' || VACANT_OR_NON_INCUMBENT.test(rawName)) {
        continue;
      }

      const holder = holderName(rawName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(rawName, holder)
      ) {
        unread.push(`${rawMuni} | ${rawTitle} | ${rawName}`);
        continue;
      }

      const dedupeKey = `${unit.name.toLowerCase()}|${unit.kind ?? ''}|${officeTitle.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: CT_OPM_CEOS.key,
          unit,
          officeTitle,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${rawMuni} | ${rawName} | ${rawTitle}`,
          readOn: source.readOn,
          asOf: extracted.asOf,
        }),
      );
    }
  }

  if (headerPages === 0) return null;
  return { rows, unread };
}

/** Reads the Connecticut OPM Chief Executive Officer List PDF through the fetcher. */
export async function readCtOpmCeos(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = CT_OPM_CEOS.key;
  const file = await fetchBody(ctx, CT_OPM_CEOS_URL, {
    class: 'adapter',
    maxBytes: PDF_MAX_BYTES,
    state: 'CT',
  });
  if (file.kind !== 'ok') return readFailure(key, file);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(file.bytes);
  } catch {
    return { kind: 'fetch_error', directory: key, url: CT_OPM_CEOS_URL };
  }

  const parsed = parseCtOpmCeos(pages, { sourceUrl: file.finalUrl, readOn: ctx.today });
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
