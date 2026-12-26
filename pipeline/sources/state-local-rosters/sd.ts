// The biennial Blue Book lists serving officers (SDCL 2-7-3). Read only the
// labeled office lines. Street addresses and unnumbered boards share each column.
import { createHash } from 'node:crypto';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, holderName, readFailure } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SD_MANUAL: DirectorySource = {
  key: 'sd-sos-county-officials',
  state: 'SD',
  name: '2025 South Dakota Legislative Manual, County Officials',
  publisher: 'South Dakota Secretary of State',
  url: 'https://sdsos.gov/general-information/assets/bluebook-docs/2025BlueBook.pdf',
  hosts: ['sdsos.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: 'https://sdsos.gov/general-information/blue-book-legislative-manual.aspx',
    sentence: null,
    readOn: '2026-12-17',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'County officer roster for the biennial manual. Omit contracted counties, ambiguous combinations and conflicting entries. Stop before the first regular turnover following the 2026 election.',
};

const EDITION = '03308809051609f272a11a56f30a193278f18eb03663e4ee7e0a26f3532c881d';

// Statutory four-year cycles and term starts matching data/templates/sd/counties.yaml (SDCL 7-7-1, 7-7-1.1):
// - Sheriff and Register of Deeds (2022/2026 cycle): terms start first Monday in January (through 2027-01-03).
// - Auditor (2022/2026 cycle): term starts first Monday in March (through 2027-02-28).
// - Treasurer, State's Attorney, and Coroner (2024/2028 cycle): serve through 2028-12-31.
export const SD_MANUAL_MAX_STOP = '2028-12-31';

export function southDakotaRoleStop(role?: string): string {
  if (role === 'Auditor') return '2027-02-28';
  if (
    role === 'Treasurer' ||
    role === 'States Attorney' ||
    role === "State's Attorney" ||
    role === 'Coroner'
  )
    return '2028-12-31';
  return '2027-01-03';
}

export function inSouthDakotaManualPeriod(day: string, role?: string): boolean {
  if (day < '2025-12-02') return false;
  return day <= (role === undefined ? SD_MANUAL_MAX_STOP : southDakotaRoleStop(role));
}

/** Active term window plus the 60-day post-term-end hold window for saved or re-read rows. */
export function inSouthDakotaManualHoldPeriod(day: string, role?: string, holdDays = 60): boolean {
  if (inSouthDakotaManualPeriod(day, role)) return true;
  if (day < '2025-12-02') return false;
  const stop = role === undefined ? SD_MANUAL_MAX_STOP : southDakotaRoleStop(role);
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${stop}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}

const titles = new Map([
  ['Auditor', 'Auditor'],
  ['Treasurer', 'Treasurer'],
  ['Register of Deeds', 'Register of Deeds'],
  ['States Attorney', "State's Attorney"],
  ['Sheriff', 'Sheriff'],
  ['Coroner', 'Coroner'],
]);

// Hold disagreements with the state auditor directory, the state's attorneys
// association directory and more recent county records for separate verification.
const held = new Map([
  [
    'Auditor',
    new Set([
      'Brule',
      'Clay',
      'Day',
      'Douglas',
      'Hutchinson',
      'Kingsbury',
      'Lyman',
      'Meade',
      'Pennington',
      'Potter',
      'Stanley',
      'Ziebach',
    ]),
  ],
  [
    'States Attorney',
    new Set(['Bon Homme', 'Butte', 'Codington', 'Deuel', 'Douglas', 'Potter', 'Walworth']),
  ],
  ['Register of Deeds', new Set(['Clay'])],
  ['Sheriff', new Set(['Grant', 'Kingsbury', 'Mellette', 'Minnehaha', 'Moody'])],
]);

export function southDakotaOfficeTitle(county: string, role: string): string | null {
  if (!county.endsWith(' County') || county === 'Todd County' || county === 'Oglala Lakota County')
    return null;
  const title = titles.get(role);
  if (!title || held.get(role)?.has(county.slice(0, -7))) return null;
  return county + ' ' + title;
}

function column(page: readonly PdfItem[], left: number): PdfItem[] {
  return page
    .filter((t) => t.x >= left && t.x < left + 180 && t.y < 580 && t.y > 40)
    .sort((a, b) => b.y - a.y || a.x - b.x);
}

export function readSouthDakotaPages(
  pages: readonly (readonly PdfItem[])[],
  today: string,
): DirectoryRead {
  const { key: directory, url } = SD_MANUAL;
  const invalid = { kind: 'format', directory, url } as const;
  if (
    !inSouthDakotaManualPeriod(today) ||
    pages.length !== 388 ||
    !pages[324]?.some((t) => t.str === 'County Officials')
  )
    return invalid;
  const counties = new Map<string, Map<string, DirectoryRow>>();
  let unread = 0;
  for (let n = 324; n <= 332; n++) {
    for (const left of [36, 234]) {
      const items = column(pages[n] ?? [], left);
      let county: string | null = null;
      for (const item of items) {
        if (item.x > left + 25 && /^[A-Z][A-Za-z ]+ County$/u.test(item.str)) {
          county = item.str;
          if (counties.has(county)) return invalid;
          counties.set(county, new Map());
          continue;
        }
        if (item.x !== left || !item.str.endsWith(':')) continue;
        const officeTitle = item.str.slice(0, -1);
        if (!titles.has(officeTitle)) continue;
        if (!county) return invalid;
        const offices = counties.get(county);
        if (!offices || offices.has(officeTitle)) return invalid;
        const values = items.filter((t) => t.y === item.y && t.x > left);
        const raw = values[0]?.str ?? '';
        const holder = holderName(raw);
        if (
          values.length !== 1 ||
          !holder ||
          holder.full !== raw ||
          /\b(?:vacant|vacancy|acting|interim|appointed|office|county|court|street|road|box|building|department|contract|and)\b/iu.test(
            raw,
          ) ||
          /,(?! (?:Jr\.|Sr\.|II|III|IV)$)|[@;:]/u.test(raw)
        )
          return invalid;
        offices.set(
          officeTitle,
          directoryRow({
            directory,
            unit: { state: 'SD', kind: 'county', name: county, county: null },
            officeTitle,
            holder,
            sourceUrl: url + '#page=' + String(n + 1),
            quote: item.str + ' ' + raw,
            readOn: today,
          }),
        );
      }
    }
  }
  if (counties.size !== 66 || !counties.has('Aurora County') || !counties.has('Ziebach County'))
    return invalid;
  const accepted: DirectoryRow[] = [];
  for (const [county, offices] of counties) {
    if (!offices.size) return invalid;
    // A repeated name can indicate a combined office. A spelling error in
    // Moody's coroner label also prevents a reliable separation of these roles.
    const rows = [...offices.values()];
    for (const [role, row] of offices) {
      if (
        !inSouthDakotaManualHoldPeriod(today, role) ||
        !southDakotaOfficeTitle(county, role) ||
        rows.some((other) => other !== row && other.holder?.full === row.holder?.full)
      ) {
        unread++;
        continue;
      }
      accepted.push(row);
    }
  }
  const { rows, droppedContact } = cleanRows(accepted);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readSouthDakotaManual(
  ctx: RunContext,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url } = SD_MANUAL;
  if (!inSouthDakotaManualPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const body = await fetchBody(ctx, url, { class: 'adapter', state: 'SD', maxBytes: 16_000_000 });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  const digest = createHash('sha256').update(body.bytes).digest('hex');
  if (digest !== EDITION) {
    ctx.log.info('local.sd_manual_edition_changed', { directory, digest });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(body.bytes);
  } catch {
    return { kind: 'format', directory, url };
  }
  return readSouthDakotaPages(pages, ctx.today);
}
