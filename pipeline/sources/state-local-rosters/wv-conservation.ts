// West Virginia sitting elected Conservation District supervisors from the West Virginia
// Conservation Agency (`https://www.wvca.us/district/<slug>.cfm`). Under W. Va. Code § 19-21A-7,
// West Virginia's 14 conservation districts cover all 55 counties and are governed by publicly
// elected District Supervisors serving four-year terms.
//
// Reads only the `District Supervisors` section (board role and supervisor name) on each of the
// 14 official district pages; Administrative Specialist staff, phone numbers, fax numbers,
// email addresses, and street addresses are never parsed or retained.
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

export const SOURCE_IDS = ['wv-conservation-supervisors'] as const;

export const WV_CONSERVATION_BASE_URL = 'https://www.wvca.us/district/';

export const WV_CONSERVATION_DISTRICTS = [
  { slug: 'ccd', name: 'Capitol Conservation District' },
  { slug: 'epcd', name: 'Eastern Panhandle Conservation District' },
  { slug: 'ecd', name: 'Elk Conservation District' },
  { slug: 'gvcd', name: 'Greenbrier Valley Conservation District' },
  { slug: 'gcd', name: 'Guyan Conservation District' },
  { slug: 'lkcd', name: 'Little Kanawha Conservation District' },
  { slug: 'mcd', name: 'Monongahela Conservation District' },
  { slug: 'npcd', name: 'Northern Panhandle Conservation District' },
  { slug: 'pvcd', name: 'Potomac Valley Conservation District' },
  { slug: 'scd', name: 'Southern Conservation District' },
  { slug: 'tvcd', name: 'Tygarts Valley Conservation District' },
  { slug: 'uocd', name: 'Upper Ohio Conservation District' },
  { slug: 'wfcd', name: 'West Fork Conservation District' },
  { slug: 'wcd', name: 'Western Conservation District' },
] as const;

export const WV_CONSERVATION_SUPERVISORS: DirectorySource = {
  key: 'wv-conservation-supervisors',
  state: 'WV',
  name: 'West Virginia Conservation Agency District Supervisors Directory',
  publisher: 'West Virginia Conservation Agency',
  url: 'https://www.wvca.us/',
  hosts: ['www.wvca.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.wv.gov/policies/legal-notices',
    sentence:
      'No terms of use page is published on www.wvca.us, and the State of West Virginia legal notices place no restriction on reading or reusing public officer listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Official West Virginia Conservation Agency pages for all 14 conservation districts (covering all 55 WV counties). Extracts only sitting District Supervisors and board officer roles; staff, phone numbers, emails, and addresses are never retained.',
};

const MAX_PAGE_BYTES = 500_000;
const VALID_ROLES = new Set([
  'chairperson',
  'chair',
  'chairman',
  'chairwoman',
  'vice-chair',
  'vice chair',
  'vice-chairman',
  'vice chairman',
  'vice-chairperson',
  'treasurer',
  'secretary',
  'secretary/treasurer',
  'secretary-treasurer',
  'supervisor',
]);
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|pending|none|tbd|open|office|district|supervisor|staff|specialist|deceased|resigned|retired)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one West Virginia Conservation Agency district page HTML into `DirectoryRow` entries for
 * its sitting elected District Supervisors. Supports both the standard `- Name` text layout and
 * the `• <strong>Name</strong>` layout used on Guyan Conservation District.
 */
export function parseWvDistrictHtml(
  html: string,
  districtName: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const heading = $('h5')
    .filter((_, el) => /^District\s+Supervisors$/iu.test(words($(el).text())))
    .first();
  if (heading.length === 0) return null;

  const entries: { readonly role: string; readonly name: string }[] = [];
  let curRole: string | null = null;
  let awaitingName = false;
  let node = heading[0]?.next ?? null;

  while (node !== null) {
    if ('name' in node && /^h[1-6]$/iu.test(node.name)) break;

    if ('name' in node && node.name === 'b') {
      const roleText = words($(node).text());
      if (VALID_ROLES.has(roleText.toLowerCase())) {
        curRole = roleText;
        awaitingName = true;
      }
    } else if ('name' in node && node.name === 'strong' && curRole !== null && awaitingName) {
      const nameText = words($(node).text());
      if (nameText !== '') {
        entries.push({ role: curRole, name: nameText });
        awaitingName = false;
      }
    } else if ('data' in node && curRole !== null && awaitingName) {
      const txt = words(node.data);
      if (txt.startsWith('-')) {
        const nameText = words(txt.replace(/^-\s*/u, ''));
        if (nameText !== '') {
          entries.push({ role: curRole, name: nameText });
          awaitingName = false;
        }
      }
    } else if ('name' in node && node.name === 'hr') {
      curRole = null;
      awaitingName = false;
    }

    node = node.next;
  }

  if (entries.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const cleanedName = words(entry.name);
    if (cleanedName === '' || BLOCKED_NAME.test(cleanedName)) {
      unread.push(`${districtName} | ${cleanedName}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${districtName} | ${cleanedName}`);
      continue;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = entry.role.toLowerCase() === 'supervisor' ? null : entry.role;
    rows.push(
      directoryRow({
        directory: WV_CONSERVATION_SUPERVISORS.key,
        unit: { state: 'WV', name: districtName, kind: 'special_district', county: null },
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${districtName} | ${entry.role} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Fetches and parses all 14 West Virginia Conservation Agency district pages. */
export async function readWvConservationSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WV_CONSERVATION_SUPERVISORS.key;
  const allRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;
  let firstFailure: Exclude<Awaited<ReturnType<typeof fetchBody>>, { kind: 'ok' }> | null = null;

  for (const dist of WV_CONSERVATION_DISTRICTS) {
    const url = `${WV_CONSERVATION_BASE_URL}${dist.slug}.cfm`;
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'WV',
    });
    if (file.kind !== 'ok') {
      firstFailure ??= file;
      failed.push(url);
      continue;
    }
    pagesRead += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseWvDistrictHtml(html, dist.name, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      unreadLines.push(`unparsed:${dist.slug}`);
      continue;
    }
    allRows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  if (pagesRead === 0 && firstFailure !== null) {
    return readFailure(directory, firstFailure);
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory, url: WV_CONSERVATION_SUPERVISORS.url };
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, unreadLines.length),
    refused: [],
    failed,
    unreadLines,
  };
}
