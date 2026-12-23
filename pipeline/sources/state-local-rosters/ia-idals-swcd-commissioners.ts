// Iowa sitting elected Soil and Water Conservation District (SWCD) Commissioners across all 100
// Iowa SWCDs from the Iowa Department of Agriculture and Land Stewardship (IDALS) Financial and
// Reports Management System (`costshare.iowaagriculture.gov/districts`).
//
// Under Iowa Code § 161A.5, each of Iowa's 100 Soil and Water Conservation Districts is governed
// by five commissioners elected on a nonpartisan ballot. Each district page has a `Staff` table and
// a `Commissioners` table. Only the `Commissioners` table (First Name, Last Name, Job Title) is
// parsed; staff, street addresses, phones, faxes, and contact links are never read or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeIaSwcdName } from './ia-swcd-websites.ts';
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

export const SOURCE_IDS = ['ia-idals-swcd-commissioners'] as const;

export const IA_SWCD_INDEX_URL = 'https://costshare.iowaagriculture.gov/districts';
export const IA_SWCD_ORIGIN = 'https://costshare.iowaagriculture.gov';
export const IA_SWCD_EXPECTED_MIN = 90;

export const IA_IDALS_SWCD_COMMISSIONERS: DirectorySource = {
  key: 'ia-idals-swcd-commissioners',
  state: 'IA',
  name: 'Iowa Department of Agriculture and Land Stewardship SWCD Commissioners',
  publisher: 'Iowa Department of Agriculture and Land Stewardship',
  url: IA_SWCD_INDEX_URL,
  hosts: ['costshare.iowaagriculture.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.iowa.gov/policies',
    sentence:
      'State of Iowa web policies contain no restriction on automated reading of public directories for noncommercial civic use.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'officePage'],
  notes:
    'Reads sitting elected Soil and Water Conservation District Commissioners from the Commissioners table on each of the 100 Iowa SWCD pages on costshare.iowaagriculture.gov. Staff tables and all street, phone, fax and email contact fields are never parsed.',
};

const MAX_BYTES = 1_500_000;
const SLUG_RE = /^[a-z0-9-]+-swcd$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|tbd|tba|unknown|open|unfilled|none|n\/a|commissioner|district|swcd|staff|secretary|coordinator)\b/iu;

const IsoDateSchema = z.iso.date();

export type IaSwcdDistrictEntry = {
  readonly slug: string;
  readonly districtName: string;
  readonly county: string;
  readonly url: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the IDALS `/districts` index page into the 100 Iowa SWCD district entries. */
export function parseIaSwcdIndexHtml(html: string): readonly IaSwcdDistrictEntry[] {
  const $ = load(html);
  const seen = new Set<string>();
  const entries: IaSwcdDistrictEntry[] = [];

  $('select option[value], a[href^="/districts/"]').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    let slug = '';
    let label = '';
    if (tag === 'option') {
      slug = words($(el).attr('value') ?? '').toLowerCase();
      label = words($(el).text());
    } else {
      const href = words($(el).attr('href') ?? '');
      const m = /^\/districts\/([a-z0-9-]+-swcd)\/?$/iu.exec(href);
      if (!m?.[1]) return;
      slug = m[1].toLowerCase();
      label = `${slug.replace(/-swcd$/u, '').replace(/-/gu, ' ')} SWCD`;
    }
    if (!SLUG_RE.test(slug) || seen.has(slug)) return;
    const normalized = normalizeIaSwcdName(label);
    if (normalized === null) return;
    seen.add(slug);
    entries.push({
      slug,
      districtName: normalized.districtName,
      county: normalized.county,
      url: `${IA_SWCD_ORIGIN}/districts/${slug}`,
    });
  });

  entries.sort((a, b) => byteOrder(a.slug, b.slug));
  return entries;
}

function normalizeRole(rawTitle: string): string | null {
  const t = words(rawTitle);
  if (/^Commissioner$/iu.test(t)) return null;
  if (/\b(?:Chair(?:man|woman|person)?|Vice[- ]?Chair|Treasurer|Secretary)\b/iu.test(t)) {
    return t;
  }
  return null;
}

/** Parses the `Commissioners` table on one Iowa SWCD detail page into `DirectoryRow` records. */
export function parseIaSwcdDetailHtml(
  html: string,
  entry: Pick<IaSwcdDistrictEntry, 'districtName' | 'county' | 'url'>,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const $ = load(html);

  const headings = $('h2, h3, h4').toArray();
  const commHeading = headings.find((el) => /^Commissioners$/iu.test(words($(el).text())));
  if (!commHeading) return null;

  const table = $(commHeading).nextAll('table').first();
  if (table.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const trs = table.find('tbody tr').toArray();
  for (const trEl of trs) {
    const tds = $(trEl).find('td').toArray();
    if (tds.length < 3) continue;
    const first = words($(tds[0]).text());
    const last = words($(tds[1]).text());
    const jobTitle = words($(tds[2]).text());

    if (first === '' || last === '') continue;
    // Skip any non-commissioner/assistant/appointed entries inside the Commissioners table.
    if (
      jobTitle !== '' &&
      /\b(?:assistant|associate|honorary|emeritus|staff|coordinator|technician|secretary)\b/iu.test(
        jobTitle,
      ) &&
      !/\bcommissioner\b/iu.test(jobTitle)
    ) {
      continue;
    }

    const fullRaw = words(`${first} ${last}`)
      .replace(/^(?:Hon\.?|Dr\.?)\s+/iu, '')
      .trim();
    if (fullRaw === '' || BLOCKED_NAME_RE.test(fullRaw)) continue;

    const holder = holderName(fullRaw);
    if (holder === null || hasUnsafeComma(fullRaw, holder)) {
      unread.push(`${entry.districtName} | ${fullRaw}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = normalizeRole(jobTitle);
    const quote = `${entry.districtName} — ${jobTitle || 'Commissioner'}: ${holder.full}`;

    rows.push(
      directoryRow({
        directory: IA_IDALS_SWCD_COMMISSIONERS.key,
        unit: {
          state: 'IA',
          name: entry.districtName,
          kind: 'special_district',
          county: entry.county,
        },
        officeTitle: 'Commissioners',
        bodyName: 'Soil and Water Conservation District Commissioners',
        holder,
        role,
        selection: 'elected',
        officePage: entry.url,
        sourceUrl: entry.url,
        quote,
        readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Fetches the IDALS district index and all Iowa SWCD detail pages for elected Commissioners. */
export async function readIaIdalsSwcdCommissioners(
  ctx: RunContext,
  opts?: { readonly indexUrl?: string },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? IA_SWCD_INDEX_URL;
  const indexBody = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IA',
  });
  if (indexBody.kind !== 'ok') {
    return readFailure(IA_IDALS_SWCD_COMMISSIONERS.key, indexBody);
  }

  const indexHtml = new TextDecoder().decode(indexBody.bytes);
  const entries = parseIaSwcdIndexHtml(indexHtml);
  if (entries.length === 0) {
    return { kind: 'format', directory: IA_IDALS_SWCD_COMMISSIONERS.key, url: indexUrl };
  }

  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const entry of entries) {
    const body = await fetchBody(ctx, entry.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'IA',
    });
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(entry.url);
      else failed.push(entry.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder().decode(body.bytes);
    const parsed = parseIaSwcdDetailHtml(html, { ...entry, url: body.finalUrl }, ctx.today);
    if (parsed === null) {
      failed.push(entry.url);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory: IA_IDALS_SWCD_COMMISSIONERS.key, url: indexUrl };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: IA_IDALS_SWCD_COMMISSIONERS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
