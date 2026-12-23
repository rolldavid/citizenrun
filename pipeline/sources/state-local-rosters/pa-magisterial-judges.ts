// Pennsylvania Magisterial District Judges from the Unified Judicial System of Pennsylvania
// printable roster (`www.pacourts.us/courts/minor-courts/magisterial-district-judges/print-view`).
//
// Reads only the magisterial district code (`XX-X-XX`) in the first column and the `<strong>`
// judge heading in the second column; address lines and phone/fax columns are never parsed.
// Single-county judicial districts map directly by two-digit district code to their county under
// 42 Pa.C.S. § 901; the seven two-county judicial districts (17, 26, 37, 39, 41, 44, 59) are
// omitted rather than inferring county from street addresses. Vacant and Senior entries are skipped.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-magisterial-district-judges'] as const;

export const PA_MDJ_URL =
  'https://www.pacourts.us/courts/minor-courts/magisterial-district-judges/print-view';

export const PA_MDJ: DirectorySource = {
  key: 'pa-magisterial-district-judges',
  state: 'PA',
  name: 'Unified Judicial System of Pennsylvania Magisterial District Judges Directory',
  publisher: 'Unified Judicial System of Pennsylvania',
  url: PA_MDJ_URL,
  hosts: ['www.pacourts.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'seat', 'selection'],
  notes:
    'Official printable roster of sitting Pennsylvania Magisterial District Judges. Maps the 53 single-county judicial districts by two-digit district code without reading address or contact columns; skips Vacant entries and two-county districts.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

/** The 53 single-county PA judicial districts (42 Pa.C.S. § 901). */
const SINGLE_COUNTY_DISTRICTS: Readonly<Record<string, string>> = {
  '01': 'Philadelphia County',
  '02': 'Lancaster County',
  '03': 'Northampton County',
  '04': 'Tioga County',
  '05': 'Allegheny County',
  '06': 'Erie County',
  '07': 'Bucks County',
  '08': 'Northumberland County',
  '09': 'Cumberland County',
  '10': 'Westmoreland County',
  '11': 'Luzerne County',
  '12': 'Dauphin County',
  '13': 'Greene County',
  '14': 'Fayette County',
  '15': 'Chester County',
  '16': 'Somerset County',
  '18': 'Clarion County',
  '19': 'York County',
  '20': 'Huntingdon County',
  '21': 'Schuylkill County',
  '22': 'Wayne County',
  '23': 'Berks County',
  '24': 'Blair County',
  '25': 'Clinton County',
  '27': 'Washington County',
  '28': 'Venango County',
  '29': 'Lycoming County',
  '30': 'Crawford County',
  '31': 'Lehigh County',
  '32': 'Delaware County',
  '33': 'Armstrong County',
  '34': 'Susquehanna County',
  '35': 'Mercer County',
  '36': 'Beaver County',
  '38': 'Montgomery County',
  '40': 'Indiana County',
  '42': 'Bradford County',
  '43': 'Monroe County',
  '45': 'Lackawanna County',
  '46': 'Clearfield County',
  '47': 'Cambria County',
  '48': 'McKean County',
  '49': 'Centre County',
  '50': 'Butler County',
  '51': 'Adams County',
  '52': 'Lebanon County',
  '53': 'Lawrence County',
  '54': 'Jefferson County',
  '55': 'Potter County',
  '56': 'Carbon County',
  '57': 'Bedford County',
  '58': 'Mifflin County',
  '60': 'Pike County',
};

const MDJ_CODE_RE = /^(\d{2})-\d-\d{2}$/u;

/** Parses the PA Magisterial District Judges print-view HTML into `DirectoryRow` records. */
export function parsePaMdjHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('table tbody tr').toArray();
  if (trs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of trs) {
    const tr = $(el);
    const code = words(tr.find('td[headers="first_column"]').first().text());
    const heading = words(tr.find('td[headers="address_column"] strong').first().text());

    const codeMatch = MDJ_CODE_RE.exec(code);
    if (codeMatch === null) continue;
    const districtCode = codeMatch[1] ?? '';
    const countyName = SINGLE_COUNTY_DISTRICTS[districtCode];
    if (!countyName) continue;

    if (heading === '' || isBlockedJudgeText(heading)) continue;
    if (!heading.startsWith('Honorable ')) {
      unread.push(`${code} | ${heading}`);
      continue;
    }

    const holder = parseJudgeName(heading);
    if (holder === null) {
      unread.push(`${code} | ${heading}`);
      continue;
    }

    const key = `${code}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const officeTitle = `${countyName} Magisterial District Judge`;
    rows.push(
      directoryRow({
        directory: PA_MDJ.key,
        unit: { state: 'PA', name: countyName, kind: 'county', county: null },
        officeTitle,
        seat: `District ${code}`,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} (${code}) | ${heading}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the PA Magisterial District Judges print-view page through the fetcher. */
export async function readPaMdj(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_MDJ.key;
  const file = await fetchBody(ctx, PA_MDJ_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePaMdjHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 350) {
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
