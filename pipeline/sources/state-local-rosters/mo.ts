// The 2025–26 Official Manual prints county headings and office entries in two columns.
// Keep only the named official and the exact role. The rest of a line is a contact block.
import { createHash } from 'node:crypto';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, holderName, readFailure } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const MO_MANUAL: DirectorySource = {
  key: 'mo-sos-county-officials',
  state: 'MO',
  name: 'Official Manual of the State of Missouri, 2025–2026, county officials',
  publisher: 'Missouri Secretary of State',
  url: 'https://www.sos.mo.gov/cmsimages/bluebook/2025-2026/8_Counties.pdf',
  hosts: ['www.sos.mo.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.sos.mo.gov/ipolicy',
    sentence: null,
    readOn: '2026-12-17',
  },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'County submissions for the manual. Appointed entries and unnumbered commissioner seats are excluded. Recheck the publication before extending the edition.',
};

const EDITION = 'fa9df62ceda2d9aaed79516a8909fd404ccf2ea21aafcd451643c8bca508089f';
const MAX_BYTES = 4_000_000;

// Non-charter first- and second-class counties elect treasurers in presidential
// years (RSMo 54.010.2), whereas third- and fourth-class counties elect them in
// midterm years (RSMo 54.010.3). Matches data/templates/mo/counties.yaml.
const presidentialTreasurerCounties = new Set([
  'Boone County',
  'Buchanan County',
  'Callaway County',
  'Camden County',
  'Cape Girardeau County',
  'Cass County',
  'Christian County',
  'Cole County',
  'Franklin County',
  'Greene County',
  'Jasper County',
  'Lincoln County',
  'Newton County',
  'Platte County',
  'St. Francois County',
  'Taney County',
]);

// Statutory four-year cycles and term starts matching data/templates/mo/counties.yaml:
// - Midterm-cycle offices (RSMo 49.020 presiding commissioner, 51.020, 52.010.1,
//   54.010.3 3rd/4th-class treasurer, 55.050, 56.010/56.020, 59.020, 483.015.1)
//   turn over after the November 2026 election (stop 2026-12-31).
// - Presidential-cycle offices (RSMo 49.020 district commissioners, 54.010.2
//   1st/2nd-class treasurer, 57.010.1, 58.020, 60.010.1, 473.730.1, and Jackson
//   County Charter art. V, § 1) serve through 2028-12-31.
// - County assessors (RSMo 53.010.1) are elected in presidential years and enter
//   office on September 1 following the election, so 2024 terms run through 2029-08-31.
export function manualRoleStop(role: string, county?: string): string | null {
  if (role === 'Assessor') return '2029-08-31';
  if (role === 'Collector of Revenue') return '2027-02-28';
  if (role === 'Auditor') return '2027-01-03';
  if (
    role === 'Sheriff' ||
    role === 'Coroner' ||
    role === 'County Surveyor' ||
    role === 'Public Administrator' ||
    role === 'Commissioner, First District' ||
    role === 'Commissioner, Second District'
  )
    return '2028-12-31';
  if (role === 'Treasurer')
    return county !== undefined && presidentialTreasurerCounties.has(county)
      ? '2028-12-31'
      : '2026-12-31';
  if (role === 'Prosecuting Attorney')
    return county === 'Jackson County' ? '2028-12-31' : '2026-12-31';
  if (
    role === 'Clerk Circuit Court' ||
    role === 'Clerk County Commission' ||
    role === 'Presiding Commissioner' ||
    role === 'Recorder of Deeds'
  )
    return '2026-12-31';
  return null;
}

export function inManualPeriod(day: string, role?: string, county?: string): boolean {
  if (day < '2025-01-01') return false;
  if (role === undefined) return day <= '2029-08-31';
  const stop = manualRoleStop(role, county);
  return stop !== null && day <= stop;
}

/** Active term window plus the 60-day post-term-end hold window for saved or re-read rows. */
export function inManualHoldPeriod(
  day: string,
  role?: string,
  county?: string,
  holdDays = 60,
): boolean {
  if (inManualPeriod(day, role, county)) return true;
  if (day < '2025-01-01') return false;
  const stop = role === undefined ? '2029-08-31' : manualRoleStop(role, county);
  if (stop === null) return false;
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${stop}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}

// Only additional spellings of the same office. A combined role cannot fill either separate one.
const titles = new Map([
  ['Assessor', 'Assessor'],
  ['Auditor', 'Auditor'],
  ['Clerk Circuit Court', 'Circuit Clerk'],
  ['Clerk County Commission', 'Clerk of the County Commission'],
  ['Collector of Revenue', 'Collector of Revenue'],
  ['Coroner', 'Coroner'],
  ['County Surveyor', 'Surveyor'],
  ['Presiding Commissioner', 'Presiding Commissioner'],
  ['Prosecuting Attorney', 'Prosecuting Attorney'],
  ['Public Administrator', 'Public Administrator'],
  ['Recorder of Deeds', 'Recorder of Deeds'],
  ['Sheriff', 'Sheriff'],
  ['Treasurer', 'Treasurer'],
  ['Commissioner, First District', 'Commissioner, District 1'],
  ['Commissioner, Second District', 'Commissioner, District 2'],
]);

// The selection method for these posts needs separate verification.
const heldCoroners = new Set(['Cole County', 'Putnam County', 'Scotland County']);

export function manualOfficeTitle(county: string, role: string): string | null {
  if (role === 'Coroner' && heldCoroners.has(county)) return null;
  const title = titles.get(role);
  return title === undefined ? null : county + ' ' + title;
}

function column(page: readonly PdfItem[], left: number): string[] {
  const lines = new Map<number, PdfItem[]>();
  for (const item of page) {
    if (item.x < left || item.x >= left + 180 || item.y < 30 || item.y > 600) continue;
    const line = lines.get(item.y) ?? [];
    line.push(item);
    lines.set(item.y, line);
  }
  return [...lines]
    .sort(([a], [b]) => b - a)
    .flatMap(([, line]) => {
      line.sort((a, b) => a.x - b.x);
      if (line[0]?.x !== left) return [];
      return [
        line
          .map((item) => item.str)
          .join(' ')
          .replace(/\s+,/gu, ','),
      ];
    });
}

export function readManualPages(
  pages: readonly (readonly PdfItem[])[],
  today: string,
  savedAt?: string,
  currentDay = today,
): DirectoryRead {
  const { key: directory, url } = MO_MANUAL;
  const invalid = { kind: 'format', directory, url } as const;
  if (!inManualPeriod(today) || !inManualPeriod(currentDay) || pages.length !== 94) return invalid;
  const all = new Map<string, DirectoryRow | null>();
  const counties = new Set<string>();
  let county: string | null = null,
    unread = 0;
  // The independent city and the municipal tables start after the county listing.
  for (let n = 1; n <= 71; n++) {
    const left = n % 2 === 1 ? 36 : 48;
    for (const x of [left, left + 180]) {
      const lines = column(pages[n] ?? [], x);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (/^[A-Z][A-Za-z. ’'-]{2,30} County$/u.test(line)) {
          if (counties.has(line)) return invalid;
          county = line;
          counties.add(county);
          continue;
        }
        if (county === null) continue;
        const officeTitle = [...titles.keys()].find((title) => line.startsWith(title + ', '));
        if (officeTitle === undefined) continue;
        if (!inManualHoldPeriod(currentDay, officeTitle, county)) continue;
        const id = county + '|' + officeTitle;
        const rest = line.slice(officeTitle.length + 2);
        const withSuffix = /^([^,]+,\s*(?:Jr\.?|Sr\.?|II|III|IV|V)),/iu.exec(rest);
        const name = withSuffix?.[1] ?? rest.split(',')[0] ?? '';
        const holder = holderName(name);
        if (
          all.has(id) ||
          !rest.includes(',') ||
          !holder ||
          /^\s*(?:Jr|Sr|II|III|IV|V)\b/iu.test(rest.slice(name.length + 1)) ||
          /\b(?:vacant|vacancy|appointed|acting|interim|office|department|courthouse|district|commission|county|city|hall|road|street|box|annex|building)\b/iu.test(
            name,
          ) ||
          /[()*@;:]/u.test(name)
        ) {
          all.set(id, null);
          unread++;
          continue;
        }
        const afterName = rest.slice(name.length);
        const sameLineParty = /^,\s*\(([DRIL])\)/iu.exec(afterName)?.[1] ?? null;
        const nextLine = lines[i + 1] ?? '';
        const wrappedParty =
          sameLineParty === null ? (/^\(([DRIL])\)(?:,|\s|$)/iu.exec(nextLine)?.[1] ?? null) : null;
        const partyCode = (sameLineParty ?? wrappedParty)?.toUpperCase() ?? null;
        const baseQuote = line.slice(0, officeTitle.length + 2 + name.length);
        all.set(
          id,
          directoryRow({
            directory,
            unit: { state: 'MO', kind: 'county', name: county, county: null },
            officeTitle,
            holder,
            party: partyCode,
            sourceUrl: url + '#page=' + String(n + 1),
            quote: partyCode ? `${baseQuote}, (${partyCode})` : baseQuote,
            readOn: today,
            ...(savedAt === undefined ? {} : { savedAt }),
          }),
        );
      }
    }
  }
  if (counties.size !== 114 || county !== 'Wright County') return invalid;
  const { rows, droppedContact } = cleanRows(
    [...all.values()].filter((r): r is DirectoryRow => r !== null),
  );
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

// The reviewed digest binds this single edition to the official URL. A filename or the
// owner-saves index alone cannot establish origin. Recheck the object's bytes before parsing.
async function manualSave(ctx: RunContext): Promise<OwnerSaveEntry | null> {
  if (!inManualPeriod(ctx.today)) return null;
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return null;
  return (
    index.saves.find(
      (save) =>
        save.item_id === MO_MANUAL.key &&
        save.folder === 'mo' &&
        save.name.trim().toLowerCase() === '8_counties.pdf' &&
        save.content_type === 'application/pdf' &&
        save.sha256 === EDITION &&
        save.bytes <= MAX_BYTES &&
        (save.via === 'folder'
          ? save.save_id === saveIdOf(EDITION)
          : save.save_id.startsWith('u-')) &&
        inManualPeriod(save.saved_at.slice(0, 10)) &&
        Date.parse(save.saved_at) <= Date.parse(index.generated_at),
    ) ?? null
  );
}

/** A matching save can fill a refused read without waiting for the weekly refresh. */
export async function missouriManualDue(
  ctx: RunContext,
  outcome: string | undefined,
): Promise<boolean> {
  if (!inManualPeriod(ctx.today)) return false;
  return outcome === undefined || (outcome === 'refused' && (await manualSave(ctx)) !== null);
}

export async function readMissouriManual(
  ctx: RunContext,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url } = MO_MANUAL;
  if (!inManualPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const body = await fetchBody(ctx, url, { class: 'adapter', state: 'MO', maxBytes: MAX_BYTES });
  // A refusal never triggers another request.
  if (body.kind === 'refused') {
    const save = await manualSave(ctx);
    if (!save) return readFailure(directory, body);
    const key = bucketKeys.ownerSave(save.folder, save.save_id, 'pdf');
    const invalid = { kind: 'format', directory, url } as const;
    if ((await ctx.bucket.head(key))?.size !== save.bytes) return invalid;
    const bytes = await ctx.bucket.getBytes(key);
    if (
      !bytes ||
      bytes.length !== save.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== EDITION
    )
      return invalid;
    let pages: PdfItem[][];
    try {
      pages = await parsePdf(bytes);
    } catch {
      return invalid;
    }
    return readManualPages(pages, save.saved_at.slice(0, 10), save.saved_at, ctx.today);
  }
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  const digest = createHash('sha256').update(body.bytes).digest('hex');
  if (digest !== EDITION) {
    ctx.log.info('local.mo_manual_edition_changed', { directory, digest });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(body.bytes);
  } catch {
    return { kind: 'format', directory, url };
  }
  return readManualPages(pages, ctx.today);
}
