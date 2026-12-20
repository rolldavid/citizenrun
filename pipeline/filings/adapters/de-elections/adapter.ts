import { load } from 'cheerio';
import { z } from 'zod';
import { AllowedFilingRowSchema, looksPersonal } from '@citizenrun/shared';
import type { FetchResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { mapStatus } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParsedFiling,
  ParseResult,
  RawSnapshot,
} from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import { DE_STATUS, deParty } from './status-map.ts';

const INDEX = 'https://elections.delaware.gov/candidates/candidatelist/';
const LISTS = {
  general: { prefix: 'genl', heading: 'general election' },
  primary: { prefix: 'prim', heading: 'primary election' },
  'school-board': { prefix: 'sb', heading: 'school board election' },
} as const;
type List = keyof typeof LISTS;
const OFFICE_COLUMNS = ['Office', 'County', 'Party', 'Candidate', 'Status', 'Filed'];
const SCHOOL_COLUMNS = ['Nominating District', 'Term', 'Candidate', 'Status', 'Date Filed'];

function listUrl(list: List, year: string): string {
  return INDEX + LISTS[list].prefix + '_fcddt_' + year + '.html';
}

function refusal(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  return new FilingFetchError(
    result.kind === 'challenge' || result.kind === 'disallowed' ? result.kind : 'fetch_failed',
  );
}

// Discover each series independently. The school year can be ahead of the statewide lists.
async function fetchList(
  list: List,
  id: string,
  { run, previous }: AdapterContext,
): Promise<RawSnapshot | null> {
  const page = await run.fetcher.fetch({ url: INDEX, class: 'adapter', state: 'DE' });
  if (page.kind !== 'ok') throw refusal(page);
  const bytes = await run.bucket.getBytes(page.cacheKey);
  if (!bytes) throw new FilingFetchError('fetch_failed');
  const $ = load(new TextDecoder().decode(bytes));
  let url = '';
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href') ?? '';
    const year = /_(\d{4})\.html$/u.exec(href)?.[1];
    if (!year || !URL.canParse(href, INDEX)) continue;
    const target = new URL(href, INDEX).href;
    if (target === listUrl(list, year) && target > url) url = target;
  }
  if (!url) throw new FilingFetchError('fetch_failed');
  const bodyKey = rawSnapshotKey('DE', id, run.now, 'html');
  const same = previous?.url === url;
  const result = await run.fetcher.download(
    {
      url,
      state: 'DE',
      class: 'adapter',
      purpose: 'snapshot:' + id,
      ...(same
        ? { conditional: { etag: previous.etag, lastModified: previous.lastModified } }
        : {}),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified' && same) return null;
  if (result.kind !== 'ok') throw refusal(result);
  return recordRawSnapshot(run.bucket, {
    bodyKey,
    url,
    fetchedAt: run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    bytes: result.bytes,
    sha256: result.sha256,
  });
}

const CalendarDateSchema = z.iso.date();

function dateOf(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value);
  if (!match?.[1] || !match[2]) return null;
  const date = CalendarDateSchema.safeParse(
    [match[3], match[1].padStart(2, '0'), match[2].padStart(2, '0')].join('-'),
  );
  return date.success ? date.data : null;
}

function clean(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function parseList(list: List, id: string, raw: Uint8Array, ctx: ParseContext): ParseResult {
  const $ = load(new TextDecoder().decode(raw));
  const school = list === 'school-board';
  const headings = $('h1')
    .toArray()
    .map((h) => clean($(h).text()).toLowerCase())
    .filter((h) => Object.values(LISTS).some(({ heading }) => h.startsWith(heading)));
  // The school page joins its date and subtitle without a space.
  const prefix = LISTS[list].heading;
  const heading = headings[0] ?? '';
  const suffix = heading.slice(prefix.length).trim();
  const dates = suffix.match(/\d+\/\d+\/\d+/gu) ?? [];
  const date =
    dates.length === 1 && dates[0] && suffix.startsWith(dates[0]) ? dateOf(dates[0]) : null;
  if (headings.length !== 1 || !heading.startsWith(prefix) || !date)
    throw new FilingFormatError('unexpected Delaware election');
  const url = listUrl(list, date.slice(0, 4));
  const columns = school ? SCHOOL_COLUMNS : OFFICE_COLUMNS;
  const rows: ParsedFiling[] = [];
  const statuses = new Set<string>();
  const parties = new Set<string>();
  const seen = new Set<string>();
  let errors = 0;
  let tables = 0;
  for (const table of $('table').toArray()) {
    const caption = clean($(table).children('caption').text());
    if (school && caption === 'Table of Contents') continue;
    const district = /^(.+? School District)/iu.exec(caption)?.[1];
    const tableRows = $(table).find('tr');
    const headers = tableRows
      .first()
      .children('th')
      .toArray()
      .map((th) => clean($(th).text()));
    if (
      (school && (!district || /School District/iu.test(caption.slice(district.length)))) ||
      headers.length !== columns.length ||
      headers.some((h, i) => h !== columns[i])
    ) {
      throw new FilingFormatError('unexpected Delaware candidate table');
    }
    tables++;
    for (const tr of tableRows.slice(1).toArray()) {
      const cells = $(tr).children('td');
      const field = (i: number) => clean(cells.eq(i).text());
      if (cells.length !== columns.length) {
        errors++;
        continue;
      }
      if (school && clean(cells.text()) === '') continue;
      // The same cell also contains hidden contact data. Never fall back to the cell's text.
      const candidate = cells.eq(school ? 2 : 3);
      candidate
        .find('.sub-span, [hidden], [aria-hidden="true"], a[href^="mailto:"], a[href^="tel:"]')
        .remove();
      candidate
        .find('[style]')
        .filter((_, node) =>
          /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/iu.test(
            $(node).attr('style') ?? '',
          ),
        )
        .remove();
      const element = candidate.find(school ? 'strong' : '.main-span');
      if (element.length !== 1) {
        errors++;
        continue;
      }
      const name = clean(element.text())
        .replace(/\s*[-–—(]*\s*WITHDRAWN\b.*$/iu, '')
        .trim();
      const filed = dateOf(field(columns.length - 1));
      const label = school ? '' : field(2);
      const party = deParty(label);
      const status = field(columns.length - 2);
      const unit = school ? district : field(1);
      const office = school
        ? clean([district, 'Board of Education', field(0)].join(' '))
        : field(0);
      if (
        !name ||
        !filed ||
        !unit ||
        !status ||
        !office ||
        (list === 'primary' && !party) ||
        [name, unit, office, label].some((s) => looksPersonal(s) || s.includes('�'))
      ) {
        errors++;
        continue;
      }
      const parsed = AllowedFilingRowSchema.safeParse({
        name,
        ...nameParts(name, 'first_last'),
        office_text: office,
        jurisdiction_text: school
          ? unit
          : office.startsWith('City of Wilmington ')
            ? 'Wilmington city'
            : /^(New Castle|Kent|Sussex) County /iu.test(office)
              ? unit + ' County'
              : 'Delaware',
        district_text: school ? field(0) || null : (/\bDistrict \d+$/iu.exec(office)?.[0] ?? null),
        party,
        status: mapStatus(DE_STATUS, status),
        filed_on: filed,
        election_date: date,
        source_url: url,
      });
      if (!parsed.success) {
        errors++;
        continue;
      }
      const key = filingKey({
        state: 'DE',
        source: id,
        electionDate: date,
        officeText: office,
        rawName: name,
      });
      if (seen.has(key)) {
        errors++;
        continue;
      }
      seen.add(key);
      statuses.add(status);
      if (label) parties.add(label);
      rows.push({
        row: parsed.data,
        electionKind: list === 'primary' ? 'primary' : 'general',
        officeHint: resolveOffice(parsed.data, ctx),
        facts: [],
      });
    }
  }
  if (!tables) throw new FilingFormatError('missing Delaware candidate table');
  return {
    rows,
    errors,
    partyLabels: [...parties].sort(),
    statusLabels: [...statuses].sort(),
    ...(rows.length === 0 && errors === 0 ? { listedEmpty: true } : {}),
  };
}

function adapter(list: List): FilingAdapter {
  const id = 'de-elections-' + list;
  return {
    id,
    state: 'DE',
    class: 'fragmented',
    conditional: true,
    coversLocalOffices: true,
    fetch: (ctx) => fetchList(list, id, ctx),
    parse: (raw, ctx) => parseList(list, id, raw, ctx),
  };
}

export const deElectionsGeneral = adapter('general');
export const deElectionsPrimary = adapter('primary');
export const deElectionsSchoolBoard = adapter('school-board');
