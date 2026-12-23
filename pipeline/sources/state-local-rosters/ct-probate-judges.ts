// Connecticut sitting Judges of Probate from the official Office of the Probate Court
// Administrator (`www.ctprobate.gov`), "Directory of Probate Judges and Courts" PDF.
//
// Parses only the probate district code (`PD-01`..`PD-54`) and sitting judge line (`Hon. ...`)
// from the Alphabetical List of Probate Courts section. Chief Clerk names, courthouse addresses,
// hours, telephone numbers, and fax numbers are never parsed or retained.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['ct-probate-judges'] as const;

export const CT_PROBATE_PDF_URL =
  'https://www.ctprobate.gov/Documents/Directory%20of%20Probate%20Judges%20and%20Courts.pdf';

export const CT_PROBATE_JUDGES: DirectorySource = {
  key: 'ct-probate-judges',
  state: 'CT',
  name: 'Connecticut Directory of Probate Judges and Courts',
  publisher: 'Connecticut Office of the Probate Court Administrator',
  url: CT_PROBATE_PDF_URL,
  hosts: ['www.ctprobate.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder'],
  notes:
    'Official Connecticut Probate Court Administrator PDF covering all 54 Probate Districts (PD-01 through PD-54). Parses only district code and Hon. Judge line; omits clerk names, addresses, hours, phones, and faxes.',
};

const MAX_PDF_BYTES = 5_000_000;
const MIN_EXPECTED_JUDGES = 45;
const IsoDateSchema = z.iso.date();

/**
 * Canonical office titles for all 54 Connecticut Probate Districts (`PD-01` through `PD-54`),
 * matching `data/templates/ct/courts.yaml` (40 multi-town districts + 14 single-municipality
 * districts).
 */
export const CT_PROBATE_TITLES: Readonly<
  Record<string, { readonly title: string; readonly label: string }>
> = {
  'PD-01': { title: 'Judge of probate, Hartford city', label: 'Hartford' },
  'PD-02': { title: 'Judge of probate, West Hartford town', label: 'West Hartford' },
  'PD-03': { title: 'Judge of probate, Tobacco Valley Probate District', label: 'Tobacco Valley' },
  'PD-04': {
    title: 'Judge of probate, Greater Windsor Probate District',
    label: 'Greater Windsor',
  },
  'PD-05': { title: 'Judge of probate, East Hartford town', label: 'East Hartford' },
  'PD-06': {
    title: 'Judge of probate, Glastonbury-Hebron Probate District',
    label: 'Glastonbury-Hebron',
  },
  'PD-07': { title: 'Judge of probate, Newington Probate District', label: 'Newington' },
  'PD-08': { title: 'Judge of probate, Berlin Probate District', label: 'Berlin' },
  'PD-09': {
    title: 'Judge of probate, Simsbury Regional Probate District',
    label: 'Simsbury Regional',
  },
  'PD-10': {
    title: 'Judge of probate, Farmington Regional Probate District',
    label: 'Farmington Regional',
  },
  'PD-11': {
    title: 'Judge of probate, North Central CT Probate District',
    label: 'North Central CT',
  },
  'PD-12': { title: 'Judge of probate, Ellington Probate District', label: 'Ellington' },
  'PD-13': {
    title: 'Judge of probate, Greater Manchester Probate District',
    label: 'Greater Manchester',
  },
  'PD-14': { title: 'Judge of probate, Region #14 Probate District', label: 'Region #14' },
  'PD-15': { title: 'Judge of probate, Middletown Probate District', label: 'Middletown' },
  'PD-16': { title: 'Judge of probate, Meriden city', label: 'Meriden' },
  'PD-17': { title: 'Judge of probate, Wallingford town', label: 'Wallingford' },
  'PD-18': {
    title: 'Judge of probate, Cheshire-Southington Probate District',
    label: 'Cheshire-Southington',
  },
  'PD-19': {
    title: 'Judge of probate, Bristol-Plymouth Probate District',
    label: 'Bristol-Plymouth',
  },
  'PD-20': { title: 'Judge of probate, Waterbury Probate District', label: 'Waterbury' },
  'PD-21': { title: 'Judge of probate, Naugatuck Probate District', label: 'Naugatuck' },
  'PD-22': { title: 'Judge of probate, Region #22 Probate District', label: 'Region #22' },
  'PD-23': {
    title: 'Judge of probate, Torrington Area Probate District',
    label: 'Torrington Area',
  },
  'PD-24': {
    title: 'Judge of probate, Litchfield Hills Probate District',
    label: 'Litchfield Hills',
  },
  'PD-25': {
    title: 'Judge of probate, Tolland-Mansfield Probate District',
    label: 'Tolland-Mansfield',
  },
  'PD-26': { title: 'Judge of probate, Northeast Probate District', label: 'Northeast' },
  'PD-27': {
    title: 'Judge of probate, Plainfield-Killingly Regional Probate District',
    label: 'Plainfield-Killingly Regional',
  },
  'PD-28': {
    title: 'Judge of probate, Windham-Colchester Probate District',
    label: 'Windham-Colchester',
  },
  'PD-29': { title: 'Judge of probate, Norwich Probate District', label: 'Norwich' },
  'PD-30': {
    title: 'Judge of probate, Southeastern CT Regional Probate District',
    label: 'Southeastern CT Regional',
  },
  'PD-31': { title: 'Judge of probate, New London Probate District', label: 'New London' },
  'PD-32': {
    title: 'Judge of probate, Niantic Regional Probate District',
    label: 'Niantic Regional',
  },
  'PD-33': { title: 'Judge of probate, Saybrook Probate District', label: 'Saybrook' },
  'PD-34': {
    title: 'Judge of probate, Madison-Guilford Probate District',
    label: 'Madison-Guilford',
  },
  'PD-35': {
    title: 'Judge of probate, Branford-North Branford Probate District',
    label: 'Branford-North Branford',
  },
  'PD-36': {
    title: 'Judge of probate, East Haven-North Haven Probate District',
    label: 'East Haven-North Haven',
  },
  'PD-37': { title: 'Judge of probate, Hamden-Bethany Probate District', label: 'Hamden-Bethany' },
  'PD-38': { title: 'Judge of probate, New Haven city', label: 'New Haven' },
  'PD-39': { title: 'Judge of probate, West Haven city', label: 'West Haven' },
  'PD-40': { title: 'Judge of probate, Milford-Orange Probate District', label: 'Milford-Orange' },
  'PD-41': { title: 'Judge of probate, Derby Probate District', label: 'Derby' },
  'PD-42': { title: 'Judge of probate, Shelton city', label: 'Shelton' },
  'PD-43': { title: 'Judge of probate, Danbury city', label: 'Danbury' },
  'PD-44': { title: 'Judge of probate, Housatonic Probate District', label: 'Housatonic' },
  'PD-45': {
    title: 'Judge of probate, Northern Fairfield County Probate District',
    label: 'Northern Fairfield County',
  },
  'PD-46': { title: 'Judge of probate, Trumbull Probate District', label: 'Trumbull' },
  'PD-47': { title: 'Judge of probate, Stratford town', label: 'Stratford' },
  'PD-48': { title: 'Judge of probate, Bridgeport city', label: 'Bridgeport' },
  'PD-49': { title: 'Judge of probate, Fairfield town', label: 'Fairfield' },
  'PD-50': { title: 'Judge of probate, Westport Probate District', label: 'Westport' },
  'PD-51': { title: 'Judge of probate, Norwalk-Wilton Probate District', label: 'Norwalk-Wilton' },
  'PD-52': {
    title: 'Judge of probate, Darien-New Canaan Probate District',
    label: 'Darien-New Canaan',
  },
  'PD-53': { title: 'Judge of probate, Stamford city', label: 'Stamford' },
  'PD-54': { title: 'Judge of probate, Greenwich town', label: 'Greenwich' },
};

/** Parses text items from the Connecticut Directory of Probate Judges and Courts PDF. */
export function parseCtProbatePdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const byDistrict = new Map<string, DirectoryRow | null>();
  const unread: string[] = [];

  for (const items of pages) {
    // Only scan pages in the "Alphabetical List of Probate Courts" section.
    const isCourtSection = items.some((it) =>
      /Alphabetical List of Probate Courts/iu.test(words(it.str)),
    );
    if (!isCourtSection) continue;

    // Left column (x < 180) contains court title, (PD-XX), and Hon. Judge Name;
    // right column (x >= 180) contains hours and is ignored completely.
    const leftItems = items
      .filter((it) => it.x < 180 && it.y > 50 && it.y < 545 && words(it.str) !== '')
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const lines: string[] = [];
    let lastY: number | null = null;
    for (const item of leftItems) {
      const text = words(item.str);
      if (lastY !== null && Math.abs(lastY - item.y) <= 3 && lines.length > 0) {
        lines[lines.length - 1] = `${lines[lines.length - 1] ?? ''} ${text}`;
      } else {
        lines.push(text);
        lastY = item.y;
      }
    }

    let currentCode: string | null = null;
    for (const line of lines) {
      const codeMatch = /\((PD-\d{2})\)/u.exec(line);
      if (codeMatch !== null) {
        currentCode = codeMatch[1] ?? null;
        continue;
      }
      if (currentCode === null) continue;
      if (/^Chief Clerk\b/iu.test(line)) {
        currentCode = null;
        continue;
      }
      if (!/^Hon\.?\s+/iu.test(line)) continue;

      const meta = CT_PROBATE_TITLES[currentCode];
      if (meta === undefined) {
        // PD-55+ are Regional Children's Probate Courts staffed by administrative judges, not separate elected districts.
        currentCode = null;
        continue;
      }
      const holder = parseJudicialHolder(line);
      if (holder === null) {
        unread.push(`${currentCode} | ${line}`);
        currentCode = null;
        continue;
      }

      if (byDistrict.has(currentCode)) {
        const existing = byDistrict.get(currentCode);
        if (existing === null || existing === undefined || existing.holder?.full !== holder.full) {
          byDistrict.set(currentCode, null);
        }
      } else {
        byDistrict.set(
          currentCode,
          directoryRow({
            directory: CT_PROBATE_JUDGES.key,
            unit: { state: 'CT', name: meta.label, kind: null, county: null },
            officeTitle: meta.title,
            bodyName: 'Connecticut Probate Court',
            seat: currentCode,
            holder,
            sourceUrl: source.sourceUrl,
            quote: `Probate District ${currentCode} | ${line}`,
            readOn: source.readOn,
          }),
        );
      }
      currentCode = null;
    }
  }

  const rows = [...byDistrict.values()]
    .filter((row): row is DirectoryRow => row !== null)
    .sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));

  if (rows.length === 0) return null;
  return { rows, unread };
}

/** Fetches and parses the Connecticut Directory of Probate Judges and Courts PDF. */
export async function readCtProbateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CT_PROBATE_JUDGES.key;
  const file = await fetchBody(ctx, CT_PROBATE_PDF_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'CT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await pdfItems(file.bytes);
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseCtProbatePdf(pages, { sourceUrl: file.finalUrl, readOn: ctx.today });
  if (parsed === null) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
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
