// Connecticut Office of Policy and Management: Municipal Tax Collector List PDF.
// Lists every Connecticut municipality's tax collector alongside an explicit "APPOINTED OR ELECTED"
// column. Reads only the Municipality, Name, Title and Appointed/Elected columns by PDF coordinate,
// retaining exclusively sitting Elected tax collectors and excluding all Appointed collectors,
// vacant/interim/acting entries and all phone or email columns.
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const CT_OPM_TAX_COLLECTORS_URL =
  'https://portal.ct.gov/opm/-/media/opm/igpp/municipal-directories/tax-collector-list.pdf';

export const CT_OPM_TAX_COLLECTORS: DirectorySource = {
  key: 'ct-opm-tax-collectors',
  state: 'CT',
  name: 'Connecticut OPM Municipal Tax Collector List (Elected)',
  publisher: 'Connecticut Office of Policy and Management',
  url: CT_OPM_TAX_COLLECTORS_URL,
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
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official Connecticut OPM tax collector directory; retains only rows explicitly marked Elected in the Appointed or Elected column while excluding all Appointed collectors, vacant entries and phone or email columns.',
};

const PDF_MAX_BYTES = 5_000_000;
const SAME_ROW_TOLERANCE = 3;

/** Professional collector credential suffix appended to names in OPM records (never a name part). */
const CREDENTIAL_SUFFIX = /(?:,\s*|\s+)(?:CCMC|CMC|CPA|MCTC|CTMC)$/iu;

const VACANT_OR_NON_INCUMBENT =
  /\b(?:vacant|vacancy|acting|interim|pending|unfilled|tbd|open|unknown|none|former|resigned|deceased|elect|assistant|deputy|office|collector|tax)\b/iu;

/** Maps a CT OPM Elected Tax Collector row to `Collector of taxes, {jurisdiction}` in CT templates. */
export function ctOpmTaxCollectorTitle(unitName: string, role: string): string | null {
  const name = words(unitName);
  if (name === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(name)) return null;
  if (role !== 'Collector of Taxes') return null;
  return `Collector of taxes, ${name} town`;
}

type ColumnBounds = {
  readonly nameCol: number;
  readonly titleCol: number;
  readonly phoneCol: number;
  readonly selectionCol: number;
};

function extractTaxRows(page: readonly PdfItem[]): {
  readonly bounds: ColumnBounds | null;
  readonly rows: readonly (readonly { readonly pos: number; readonly str: string }[])[];
} {
  const muniHeader = page.find((it) => words(it.str).toUpperCase() === 'MUNICIPALITY');
  const nameHeader = page.find((it) => words(it.str).toUpperCase() === 'NAME');
  const titleHeader = page.find((it) => words(it.str).toUpperCase() === 'TITLE');
  const phoneHeader = page.find((it) => words(it.str).toUpperCase() === 'PHONE');
  const selHeader = page.find((it) =>
    /^(?:APPOINTED|OR ELECTED|APPOINTED OR ELECTED)$/iu.test(words(it.str)),
  );
  if (
    muniHeader === undefined ||
    nameHeader === undefined ||
    titleHeader === undefined ||
    phoneHeader === undefined ||
    selHeader === undefined
  ) {
    return { bounds: null, rows: [] };
  }

  const rotated = Math.abs(muniHeader.x - nameHeader.x) <= SAME_ROW_TOLERANCE;
  const rowAxis = (it: PdfItem): number => (rotated ? it.x : it.y);
  const colAxis = (it: PdfItem): number => (rotated ? it.y : it.x);

  const headerRowPos = Math.max(rowAxis(muniHeader), rowAxis(selHeader));
  const minHeaderRowPos = Math.min(rowAxis(muniHeader), rowAxis(selHeader));
  const nameCol = colAxis(nameHeader);
  const titleCol = colAxis(titleHeader);
  const phoneCol = colAxis(phoneHeader);
  const selectionCol = colAxis(selHeader);
  if (!(
    colAxis(muniHeader) < nameCol &&
    nameCol < titleCol &&
    titleCol < phoneCol &&
    phoneCol < selectionCol
  )) {
    return { bounds: null, rows: [] };
  }

  const grouped = new Map<number, { pos: number; str: string }[]>();
  for (const item of page) {
    const text = words(item.str);
    if (text === '') continue;
    const rPos = rowAxis(item);
    if (
      rotated
        ? rPos <= headerRowPos + SAME_ROW_TOLERANCE
        : rPos >= minHeaderRowPos - SAME_ROW_TOLERANCE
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
      nameCol: Math.min(nameCol - 65, Math.floor((colAxis(muniHeader) + nameCol) / 2) + 5),
      titleCol: Math.min(titleCol - 80, Math.floor((nameCol + titleCol) / 2)),
      phoneCol: phoneCol - 40,
      selectionCol: selectionCol - 15,
    },
    rows: sortedRows,
  };
}

/** Parses the Connecticut OPM Tax Collector List PDF pages into Elected-only DirectoryRows. */
export function parseCtOpmTaxCollectors(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } | null {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let headerPages = 0;

  for (const page of pages) {
    const extracted = extractTaxRows(page);
    if (extracted.bounds === null) continue;
    headerPages++;
    const { nameCol, titleCol, phoneCol, selectionCol } = extracted.bounds;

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
      // Never read phone or email columns (phoneCol <= pos < selectionCol).
      const rawTitle = words(
        cells
          .filter((c) => c.pos >= titleCol && c.pos < phoneCol)
          .map((c) => c.str)
          .join(' '),
      );
      const rawSelection = words(
        cells
          .filter((c) => c.pos >= selectionCol)
          .map((c) => c.str)
          .join(' '),
      );

      if (rawMuni === '' || !/^Elected$/iu.test(rawSelection)) continue;
      if (!/^[A-Za-z][A-Za-z .'-]*$/u.test(rawMuni)) {
        unread.push(`${rawMuni} | ${rawTitle} | ${rawSelection}`);
        continue;
      }

      const cleanedName = words(rawName.replace(CREDENTIAL_SUFFIX, ''));
      if (cleanedName === '' || VACANT_OR_NON_INCUMBENT.test(cleanedName)) continue;
      if (/\b(?:acting|interim|assistant|deputy)\b/iu.test(rawTitle)) continue;

      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        unread.push(`${rawMuni} | ${rawTitle} | ${rawName}`);
        continue;
      }

      const dedupeKey = rawMuni.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: CT_OPM_TAX_COLLECTORS.key,
          unit: { state: 'CT', name: rawMuni, kind: 'town', county: null },
          officeTitle: 'Collector of Taxes',
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${rawMuni} | ${rawName} | ${rawTitle} | ${rawSelection}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (headerPages === 0) return null;
  return { rows, unread };
}

/** Reads the Connecticut OPM Tax Collector List PDF through the fetcher. */
export async function readCtOpmTaxCollectors(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = CT_OPM_TAX_COLLECTORS.key;
  const file = await fetchBody(ctx, CT_OPM_TAX_COLLECTORS_URL, {
    class: 'adapter',
    maxBytes: PDF_MAX_BYTES,
    state: 'CT',
  });
  if (file.kind !== 'ok') return readFailure(key, file);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(file.bytes);
  } catch {
    return { kind: 'fetch_error', directory: key, url: CT_OPM_TAX_COLLECTORS_URL };
  }

  const parsed = parseCtOpmTaxCollectors(pages, { sourceUrl: file.finalUrl, readOn: ctx.today });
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
