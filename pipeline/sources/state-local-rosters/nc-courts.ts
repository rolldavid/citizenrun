// North Carolina sitting elected Superior Court and District Court judges from the official
// North Carolina Judicial Branch directory (`www.nccourts.gov/judicial-directory`).
//
// Reads group 555 (District Court: Judge District Court, Chief Judge District Court) and group 560
// (Superior Court: Superior Court Judge, Senior Resident Superior Court Judge), ten entries per
// page. Appointed Special Judges and Business Court judges are excluded, and telephone numbers,
// emails, and mailing addresses are never parsed or retained.
//
// Because the statewide directory does not print seat numbers, it serves as a weekly signal of
// sitting judges and interim gubernatorial appointments alongside certified NC SBE election
// results by seat number. Per-district lookups (`field_district_target_id`) narrow individual
// district rosters when checking unexplained appointees.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudicialHolder } from './judicial-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nc-courts-judges'] as const;

export const NC_JUDICIAL_DIRECTORY_BASE_URL = 'https://www.nccourts.gov/judicial-directory';

/** Judicial group taxonomy ids in the nccourts.gov directory filter. */
export const NC_JUDICIAL_GROUPS = {
  district: '555',
  superior: '560',
} as const;

export type NcJudicialGroup = keyof typeof NC_JUDICIAL_GROUPS;

export const NC_COURTS_JUDGES: DirectorySource = {
  key: 'nc-courts-judges',
  state: 'NC',
  name: 'North Carolina Judicial Branch Directory: Superior and District Court Judges',
  publisher: 'North Carolina Administrative Office of the Courts',
  url: NC_JUDICIAL_DIRECTORY_BASE_URL,
  hosts: ['www.nccourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: NC_JUDICIAL_DIRECTORY_BASE_URL,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Public statewide directory of sitting elected North Carolina Superior Court (group 560) and District Court (group 555) judges used as a weekly appointment signal. Excludes appointed Special Judges and Business Court judges; omits all phone numbers, emails, and addresses at parse.',
};

const MAX_HTML_BYTES = 1_500_000;
const PAGE_SIZE = 10;
const MAX_PAGES_PER_GROUP = 40;
/** Alarm floor: fails closed when total sitting elected judges across both divisions drops below 250. */
export const NC_COURTS_MIN_EXPECTED_JUDGES = 250;

const IsoDateSchema = z.iso.date();

const ELECTED_DISTRICT_TITLES: ReadonlySet<string> = new Set([
  'judge district court',
  'chief judge district court',
]);

const ELECTED_SUPERIOR_TITLES: ReadonlySet<string> = new Set([
  'superior court judge',
  'senior resident superior court judge',
]);

/** Builds a paginated nccourts.gov judicial directory URL for a court division and optional district filter id. */
export function ncJudicialDirectoryUrl(
  group: NcJudicialGroup,
  page = 0,
  districtTargetId = 'All',
): string {
  const params = new URLSearchParams({
    contains: 'judge',
    field_judicial_group_target_id: NC_JUDICIAL_GROUPS[group],
    field_county_target_id: 'All',
    field_district_target_id: districtTargetId,
    page: String(page),
  });
  return `${NC_JUDICIAL_DIRECTORY_BASE_URL}?${params.toString()}`;
}

export type ParsedNcDirectoryPage = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  /** Total `<article class="list__item">` entries on this page (before filtering appointed titles). */
  readonly itemCount: number;
  /** True when the page renders a pager next link (`rel="next"`). */
  readonly hasNextPage: boolean;
};

/**
 * Parses one HTML page from `nccourts.gov/judicial-directory` for `group` (`district` or `superior`).
 * Reads only `itemprop="givenName"`, `itemprop="familyName"`, and `itemprop="jobTitle"`.
 * Excludes appointed Special Judges and Business Court judges and drops all contact fields.
 */
export function parseNcJudicialDirectoryPage(
  html: string,
  group: NcJudicialGroup,
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    /** Optional canonical office title when reading a single-seat district filter page. */
    readonly districtOfficeTitle?: string | null;
  },
): ParsedNcDirectoryPage | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const items = $('article.list__item').toArray();
  const hasNextPage = $('a[rel="next"]').length > 0;
  const allowedTitles = group === 'district' ? ELECTED_DISTRICT_TITLES : ELECTED_SUPERIOR_TITLES;
  const defaultTitle =
    group === 'district'
      ? 'North Carolina District Court Judge'
      : 'North Carolina Superior Court Judge';
  const bodyName =
    group === 'district' ? 'North Carolina District Court' : 'North Carolina Superior Court';
  const officeTitle = source.districtOfficeTitle ?? defaultTitle;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of items) {
    const family = words($(item).find('[itemprop="familyName"]').first().text());
    const given = words($(item).find('[itemprop="givenName"]').first().text());
    const jobTitle = words($(item).find('[itemprop="jobTitle"]').first().text());
    if (family === '' || given === '' || jobTitle === '') {
      if (family !== '' || given !== '') {
        unread.push(words(`${given} ${family} | ${jobTitle}`));
      }
      continue;
    }

    const normalizedTitle = jobTitle.toLowerCase();
    // Skip appointed Special Judges and Business Court judges; only keep elected trial judges.
    if (!allowedTitles.has(normalizedTitle)) {
      continue;
    }

    const rawName = `${given} ${family}`;
    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(words(`${rawName} | ${jobTitle}`));
      continue;
    }

    rows.push(
      directoryRow({
        directory: NC_COURTS_JUDGES.key,
        unit: { state: 'NC', name: 'North Carolina', kind: null, county: null },
        officeTitle,
        bodyName,
        holder,
        role: jobTitle,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${family}, ${given} | ${jobTitle}`),
        readOn: source.readOn,
      }),
    );
  }

  return {
    rows,
    unread: withoutContact(unread),
    itemCount: items.length,
    hasNextPage,
  };
}

/** Reads all pages of one division (`district` or `superior`) through the fetcher. */
async function readDivision(
  ctx: RunContext,
  group: NcJudicialGroup,
): Promise<
  | {
      readonly kind: 'ok';
      readonly rows: readonly DirectoryRow[];
      readonly unread: readonly string[];
      readonly url: string;
      readonly pages: number;
    }
  | Exclude<DirectoryRead, { readonly kind: 'ok' }>
> {
  const directory = NC_COURTS_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let firstUrl = ncJudicialDirectoryUrl(group, 0);
  let pagesRead = 0;

  for (let page = 0; page < MAX_PAGES_PER_GROUP; page += 1) {
    const url = ncJudicialDirectoryUrl(group, page);
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'NC',
    });
    if (file.kind !== 'ok') {
      const fail = readFailure(directory, file);
      if (fail.kind === 'ok') return { kind: 'format', directory, url };
      return fail;
    }
    pagesRead += 1;
    if (page === 0) firstUrl = file.finalUrl;

    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseNcJudicialDirectoryPage(html, group, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      return { kind: 'format', directory, url: file.finalUrl };
    }

    unread.push(...parsed.unread);
    for (const row of parsed.rows) {
      const dedupeKey = `${group}|${(row.holder?.full ?? '').toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(row);
    }

    if (parsed.itemCount === 0 || (!parsed.hasNextPage && parsed.itemCount < PAGE_SIZE)) {
      break;
    }
  }

  return { kind: 'ok', rows, unread, url: firstUrl, pages: pagesRead };
}

/**
 * Reads sitting elected North Carolina Superior Court and District Court judges from
 * `www.nccourts.gov/judicial-directory`. Fails closed (`format`) if fewer than 250 elected
 * judges are parsed across both divisions.
 */
export async function readNcCourtsJudges(
  ctx: RunContext,
  minJudges = NC_COURTS_MIN_EXPECTED_JUDGES,
): Promise<DirectoryRead> {
  const directory = NC_COURTS_JUDGES.key;
  const district = await readDivision(ctx, 'district');
  if (district.kind !== 'ok') return district;

  const superior = await readDivision(ctx, 'superior');
  if (superior.kind !== 'ok') return superior;

  const combined = [...district.rows, ...superior.rows].sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(combined);
  if (clean.rows.length < minJudges) {
    return { kind: 'format', directory, url: district.url };
  }

  const unreadLines = withoutContact([...district.unread, ...superior.unread]);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      district.pages + superior.pages,
      clean.droppedContact,
      unreadLines.length,
    ),
    refused: [],
    failed: [],
    unreadLines,
  };
}
