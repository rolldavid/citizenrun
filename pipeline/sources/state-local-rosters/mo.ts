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
  fields: ['officeTitle', 'holder'],
  notes:
    'County submissions for the manual. Appointed entries and unnumbered commissioner seats are excluded. Recheck the publication before extending the edition.',
};

const EDITION = 'fa9df62ceda2d9aaed79516a8909fd404ccf2ea21aafcd451643c8bca508089f';
const MAX_BYTES = 4_000_000;

export function inManualPeriod(day: string): boolean {
  return day >= '2025-01-01' && day <= '2026-12-31';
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
): DirectoryRead {
  const { key: directory, url } = MO_MANUAL;
  const invalid = { kind: 'format', directory, url } as const;
  if (!inManualPeriod(today) || pages.length !== 94) return invalid;
  const all = new Map<string, DirectoryRow | null>();
  const counties = new Set<string>();
  let county: string | null = null,
    unread = 0;
  // The independent city and the municipal tables start after the county listing.
  for (let n = 1; n <= 71; n++) {
    const left = n % 2 === 1 ? 36 : 48;
    for (const x of [left, left + 180]) {
      for (const line of column(pages[n] ?? [], x)) {
        if (/^[A-Z][A-Za-z. ’'-]{2,30} County$/u.test(line)) {
          if (counties.has(line)) return invalid;
          county = line;
          counties.add(county);
          continue;
        }
        if (county === null) continue;
        const officeTitle = [...titles.keys()].find((title) => line.startsWith(title + ', '));
        if (officeTitle === undefined) continue;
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
        all.set(
          id,
          directoryRow({
            directory,
            unit: { state: 'MO', kind: 'county', name: county, county: null },
            officeTitle,
            holder,
            sourceUrl: url + '#page=' + String(n + 1),
            quote: line.slice(0, officeTitle.length + 2 + name.length),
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

export async function readMissouriManual(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = MO_MANUAL;
  if (!inManualPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const body = await fetchBody(ctx, url, { class: 'adapter', state: 'MO', maxBytes: MAX_BYTES });
  // A refusal never triggers another request. A revised live file must still stop the read.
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
    return readManualPages(await pdfItems(bytes), save.saved_at.slice(0, 10), save.saved_at);
  }
  if (body.kind !== 'ok') return readFailure(directory, body);
  // A new issue or revised file needs a fresh layout review.
  if (body.finalUrl !== url || createHash('sha256').update(body.bytes).digest('hex') !== EDITION)
    return { kind: 'format', directory, url };
  return readManualPages(await pdfItems(body.bytes), ctx.today);
}
