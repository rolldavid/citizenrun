// Iowa sitting elected County Sheriffs from the Iowa State Sheriffs' & Deputies' Association
// (ISSDA) Sheriff Directory PDF (`https://www.issda.org/issda-sheriff-directory`).
//
// Under Iowa Code § 39.17, each of Iowa's 99 counties elects a Sheriff for a four-year term.
// Discovers the current ISSDA Directory PDF link on the public directory page and extracts only
// each county heading (matched against the 99 canonical Iowa counties) and the immediately
// following `Sheriff <Name>` line. Chief Deputy names, phone/fax numbers, station IDs, emails,
// and street addresses are never parsed or retained.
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
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['ia-issda-sheriffs'] as const;

export const IA_ISSDA_INDEX_URL = 'https://www.issda.org/issda-sheriff-directory';
export const IA_ISSDA_HOST = 'www.issda.org';
export const IA_ISSDA_MIN_COUNTIES = 90;

export const IA_ISSDA_SHERIFFS: DirectorySource = {
  key: 'ia-issda-sheriffs',
  state: 'IA',
  name: "Iowa State Sheriffs' & Deputies' Association Sheriff Directory",
  publisher: "Iowa State Sheriffs' & Deputies' Association",
  url: IA_ISSDA_INDEX_URL,
  hosts: [IA_ISSDA_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    "Public PDF directory of all 99 sitting elected Iowa county sheriffs published by the Iowa State Sheriffs' & Deputies' Association. Reads only the county heading and Sheriff line; chief deputies, phones, faxes, emails, and street addresses are discarded at parse.",
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const IOWA_COUNTIES: Readonly<Record<string, string>> = {
  ADAIR: 'Adair County',
  ADAMS: 'Adams County',
  ALLAMAKEE: 'Allamakee County',
  APPANOOSE: 'Appanoose County',
  AUDUBON: 'Audubon County',
  BENTON: 'Benton County',
  'BLACK HAWK': 'Black Hawk County',
  BOONE: 'Boone County',
  BREMER: 'Bremer County',
  BUCHANAN: 'Buchanan County',
  'BUENA VISTA': 'Buena Vista County',
  BUTLER: 'Butler County',
  CALHOUN: 'Calhoun County',
  CARROLL: 'Carroll County',
  CASS: 'Cass County',
  CEDAR: 'Cedar County',
  'CERRO GORDO': 'Cerro Gordo County',
  CHEROKEE: 'Cherokee County',
  CHICKASAW: 'Chickasaw County',
  CLARKE: 'Clarke County',
  CLAY: 'Clay County',
  CLAYTON: 'Clayton County',
  CLINTON: 'Clinton County',
  CRAWFORD: 'Crawford County',
  DALLAS: 'Dallas County',
  DAVIS: 'Davis County',
  DECATUR: 'Decatur County',
  DELAWARE: 'Delaware County',
  'DES MOINES': 'Des Moines County',
  DICKINSON: 'Dickinson County',
  DUBUQUE: 'Dubuque County',
  EMMET: 'Emmet County',
  FAYETTE: 'Fayette County',
  FLOYD: 'Floyd County',
  FRANKLIN: 'Franklin County',
  FREMONT: 'Fremont County',
  GREENE: 'Greene County',
  GRUNDY: 'Grundy County',
  GUTHRIE: 'Guthrie County',
  HAMILTON: 'Hamilton County',
  HANCOCK: 'Hancock County',
  HARDIN: 'Hardin County',
  HARRISON: 'Harrison County',
  HENRY: 'Henry County',
  HOWARD: 'Howard County',
  HUMBOLDT: 'Humboldt County',
  IDA: 'Ida County',
  IOWA: 'Iowa County',
  JACKSON: 'Jackson County',
  JASPER: 'Jasper County',
  JEFFERSON: 'Jefferson County',
  JOHNSON: 'Johnson County',
  JONES: 'Jones County',
  KEOKUK: 'Keokuk County',
  KOSSUTH: 'Kossuth County',
  LEE: 'Lee County',
  LINN: 'Linn County',
  LOUISA: 'Louisa County',
  LUCAS: 'Lucas County',
  LYON: 'Lyon County',
  MADISON: 'Madison County',
  MAHASKA: 'Mahaska County',
  MARION: 'Marion County',
  MARSHALL: 'Marshall County',
  MILLS: 'Mills County',
  MITCHELL: 'Mitchell County',
  MONONA: 'Monona County',
  MONROE: 'Monroe County',
  MONTGOMERY: 'Montgomery County',
  MUSCATINE: 'Muscatine County',
  "O'BRIEN": "O'Brien County",
  OBRIEN: "O'Brien County",
  OSCEOLA: 'Osceola County',
  PAGE: 'Page County',
  'PALO ALTO': 'Palo Alto County',
  PLYMOUTH: 'Plymouth County',
  POCAHONTAS: 'Pocahontas County',
  POLK: 'Polk County',
  POTTAWATTAMIE: 'Pottawattamie County',
  POWESHIEK: 'Poweshiek County',
  RINGGOLD: 'Ringgold County',
  SAC: 'Sac County',
  SCOTT: 'Scott County',
  SHELBY: 'Shelby County',
  SIOUX: 'Sioux County',
  STORY: 'Story County',
  TAMA: 'Tama County',
  TAYLOR: 'Taylor County',
  UNION: 'Union County',
  'VAN BUREN': 'Van Buren County',
  WAPELLO: 'Wapello County',
  WARREN: 'Warren County',
  WASHINGTON: 'Washington County',
  WAYNE: 'Wayne County',
  WEBSTER: 'Webster County',
  WINNEBAGO: 'Winnebago County',
  WINNESHIEK: 'Winneshiek County',
  WOODBURY: 'Woodbury County',
  WORTH: 'Worth County',
  WRIGHT: 'Wright County',
};

const SHERIFF_LINE_RE = /^Sheriff\s+(.+)$/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|deputy|chief|none|n\/a|unknown)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Canonical Iowa county Sheriff template title (`<County> County Sheriff`). */
export function iaIssdaSheriffTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County') || role !== 'Sheriff') return null;
  return `${unitName} Sheriff`;
}

/** Extracts the ISSDA Directory PDF URL from the ISSDA sheriff directory HTML page. */
export function parseIaIssdaPdfUrl(html: string, indexUrl = IA_ISSDA_INDEX_URL): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/\.pdf(?:$|\?)/iu.test(href)) continue;
    if (!/issda|directory|sheriff/iu.test(`${href} ${$(el).text()}`)) continue;
    try {
      const resolved = new URL(href, indexUrl);
      if (resolved.protocol === 'https:' && resolved.hostname.toLowerCase() === IA_ISSDA_HOST) {
        return resolved.href;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function parseAsOfDate(pages: readonly (readonly PdfItem[])[]): string | null {
  for (const page of pages) {
    for (const item of page) {
      const m = /\b(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])-(20\d\d)\b/u.exec(item.str);
      if (m?.[1] && m[2] && m[3]) {
        const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
        if (IsoDateSchema.safeParse(iso).success) return iso;
      }
    }
  }
  return null;
}

/**
 * Parses PDF text pages from the ISSDA Sheriff Directory into `DirectoryRow` entries.
 * Uses multi-column spatial grouping per page (finding each county header and matching the
 * closest `Sheriff <Name>` item directly below it in the same column).
 */
export function parseIaIssdaPdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly asOf: string | null;
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  if (pages.length === 0) return null;

  const asOf = parseAsOfDate(pages);

  const merged: { page: number; x: number; y: number; text: string }[] = [];
  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    const page = pages[pageIdx] ?? [];
    for (const item of page) {
      const text = words(item.str);
      if (text === '') continue;
      merged.push({ page: pageIdx, x: item.x, y: item.y, text });
    }
  }

  const headers: { page: number; x: number; y: number; county: string }[] = [];
  const sheriffs: { page: number; x: number; y: number; name: string }[] = [];

  for (const line of merged) {
    const upper = line.text
      .replace(/\s+\d{2}$/u, '')
      .replace(/[’']/gu, "'")
      .toUpperCase();
    const county = IOWA_COUNTIES[upper];
    if (county !== undefined) {
      headers.push({ page: line.page, x: line.x, y: line.y, county });
      continue;
    }
    const m = SHERIFF_LINE_RE.exec(line.text);
    if (m?.[1]) {
      sheriffs.push({ page: line.page, x: line.x, y: line.y, name: words(m[1]) });
    }
  }

  if (headers.length === 0 || sheriffs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const h of headers) {
    const key = h.county.toLowerCase();
    if (seen.has(key)) continue;

    // Match the nearest `Sheriff <Name>` directly below this county heading in the same column.
    let best: { name: string; dy: number } | null = null;
    for (const s of sheriffs) {
      if (s.page !== h.page) continue;
      if (Math.abs(s.x - h.x) > 55) continue;
      const dy = h.y - s.y;
      if (dy <= 0 || dy > 60) continue;
      if (best === null || dy < best.dy) {
        best = { name: s.name, dy };
      }
    }

    if (best === null) {
      unread.push(`${h.county} | missing_sheriff`);
      continue;
    }

    const stripped = normalizeGenerationalSuffix(best.name);
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread.push(`${h.county} | non_sitting`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`${h.county} | invalid_name:${stripped}`);
      continue;
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: IA_ISSDA_SHERIFFS.key,
        unit: { state: 'IA', name: h.county, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${h.county} | Sheriff | ${holder.full}`,
        readOn: opts.readOn,
        asOf,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread, asOf };
}

/** Fetches and parses all 99 sitting Iowa County Sheriffs from the ISSDA PDF directory. */
export async function readIaIssdaSheriffs(
  ctx: RunContext,
  readPdf: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const directory = IA_ISSDA_SHERIFFS.key;

  const indexFile = await fetchBody(ctx, IA_ISSDA_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'IA',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const pdfUrl = parseIaIssdaPdfUrl(
    new TextDecoder('utf-8').decode(indexFile.bytes),
    indexFile.finalUrl,
  );
  if (pdfUrl === null) return { kind: 'format', directory, url: indexFile.finalUrl };

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'IA',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(pdfFile.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const parsed = parseIaIssdaPdfPages(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: pdfFile.finalUrl };

  const sorted = [...parsed.rows].sort((a, b) =>
    byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()),
  );
  const cleaned = cleanRows(sorted);
  if (cleaned.rows.length < IA_ISSDA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
