import { load } from 'cheerio';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { FetchResult } from '../../../lib/fetch/types.ts';
import { readSheetsSync } from '../../../lib/xlsx-sync.ts';
import { datasetFact } from '../../cross-check.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { recordRawSnapshot } from '../../raw-snapshot.ts';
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
import { VT_SOS_STATUS, vtParty } from './status-map.ts';

export const VT_LIST_PAGE = 'https://sos.vermont.gov/elections/election-info-resources/candidates';
const FILES =
  'https://outside.vermont.gov/dept/sos/Elections_Division/election_info_resources/candidates/';
const LISTS = {
  general: {
    id: 'vt-sos',
    file: 'general_election',
    regular: ['Candidate Listing'],
    writeIn: 'Registered Write-in Candidates',
  },
  primary: {
    id: 'vt-sos-primary-election',
    file: 'statewide_primary',
    regular: ['DEMOCRATIC', 'PROGRESSIVE', 'REPUBLICAN'],
    writeIn: 'REGISTERED WRITE-IN',
  },
} as const;
type List = keyof typeof LISTS;
type Cells = readonly (string | null)[];

export const VT_SOS_COLUMNS = [
  'Contest',
  'District Name',
  'Name On Ballot',
  'Town Of Residence',
  'Party',
  'Address',
  'City',
  'State',
  'Zip',
  'Day Time Phone',
  'Evening Phone',
  'Email',
  'Website',
  'Term Length(Years)',
  'Vote for Count',
  'Financial Disclosure',
] as const;
const WRITE_IN = [
  'Office',
  'Senate District',
  'Representative (House) District',
  'First Name',
  'Middle Name',
  'Last Name',
];
const VOTES = [
  'ONE',
  'TWO',
  'THREE',
  'FOUR',
  'FIVE',
  'SIX',
  'SEVEN',
  'EIGHT',
  'NINE',
  'TEN',
  'ELEVEN',
  'TWELVE',
  'THIRTEEN',
  'FOURTEEN',
  'FIFTEEN',
];

function listUrl(list: List, year: string): string {
  return FILES + year + '_' + LISTS[list].file + '_qualified_candidates.xlsx';
}

function latestLink(html: string, list: List): string | null {
  const $ = load(html);
  let latest: string | null = null;
  for (const link of $('a[href]').toArray()) {
    const href = $(link).attr('href') ?? '';
    if (!URL.canParse(href, VT_LIST_PAGE)) continue;
    const url = new URL(href, VT_LIST_PAGE);
    const year = /\/(\d{4})_/u.exec(url.pathname)?.[1];
    if (year && url.href === listUrl(list, year) && (latest === null || url.href > latest))
      latest = url.href;
  }
  return latest;
}

function refusal(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  return new FilingFetchError(
    result.kind === 'disallowed' || result.kind === 'challenge' ? result.kind : 'fetch_failed',
  );
}

async function fetchList(
  list: List,
  { run, previous }: AdapterContext,
): Promise<RawSnapshot | null> {
  const page = await run.fetcher.fetch({ url: VT_LIST_PAGE, class: 'adapter', state: 'VT' });
  if (page.kind !== 'ok') throw refusal(page);
  const html = await run.bucket.getBytes(page.cacheKey);
  const url = html === null ? null : latestLink(new TextDecoder().decode(html), list);
  if (url === null) throw new FilingFetchError('fetch_failed');
  const id = LISTS[list].id;
  const now = run.now.toISOString();
  const bodyKey = bucketKeys.rawFilings(
    'VT',
    now.slice(0, 10),
    id,
    now.slice(11, 19).replaceAll(':', ''),
    'xlsx',
  );
  const same = previous?.url === url;
  const result = await run.fetcher.download(
    {
      url,
      class: 'adapter',
      state: 'VT',
      purpose: 'snapshot:' + id,
      ...(same
        ? { conditional: { etag: previous.etag, lastModified: previous.lastModified } }
        : {}),
    },
    bodyKey,
  );
  if (same && result.kind === 'not_modified') return null;
  if (result.kind !== 'ok') throw refusal(result);
  return recordRawSnapshot(run.bucket, {
    bodyKey,
    url,
    fetchedAt: now,
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

function cell(row: Cells, index: number): string | null {
  return row[index]?.replace(/\s+/gu, ' ').trim() || null;
}

function headerMatches(row: Cells, expected: readonly string[]): boolean {
  return (
    expected.every((value, i) => cell(row, i) === value) &&
    row.slice(expected.length).every((v) => !v?.trim())
  );
}

function workbook(raw: Uint8Array) {
  try {
    return readSheetsSync(raw);
  } catch {
    throw new FilingFormatError('invalid Vermont candidate workbook');
  }
}

function parseList(raw: Uint8Array, ctx: ParseContext, list: List): ParseResult {
  const sheets = workbook(raw);
  const { regular, writeIn, id } = LISTS[list];
  const names = [...regular, writeIn, 'Last Updated'];
  if (
    sheets.length !== names.length ||
    names.some((name) => sheets.filter((s) => s.name === name).length !== 1)
  ) {
    throw new FilingFormatError('unexpected Vermont candidate sheets');
  }
  // The annual lists have no per-row date. Match the edition to a single
  // statewide contest date, never to town meeting or the day of replay.
  const updated = sheets
    .find((s) => s.name === 'Last Updated')
    ?.rows.flat()
    .find((v) => v?.startsWith('Last Updated:'));
  const year = /^Last Updated:\s*\d{1,2}\/\d{1,2}\/(\d{4})$/u.exec(updated?.trim() ?? '')?.[1];
  if (!year) throw new FilingFormatError('missing Vermont list year');
  const statewide = new Set(
    ctx.offices
      .filter(
        (o) =>
          o.jurisdictionKey === 'state:VT' &&
          o.districtKey === 'tiger:state:50' &&
          o.officeTypeId === 'governor',
      )
      .map((o) => o.slug),
  );
  const contests = ctx.elections.filter(
    (e) => statewide.has(e.officeSlug) && e.kind === list && e.date.startsWith(year + '-'),
  );
  const dates = new Set(contests.map((e) => e.date));
  const [date] = dates;
  if (dates.size !== 1 || !date) throw new FilingFormatError('no unique Vermont election date');
  const rows: ParsedFiling[] = [];
  const parties = new Set<string>();
  const statuses = new Set<string>();
  const seen = new Set<string>();
  let errors = 0;
  for (const sheet of sheets) {
    if (sheet.name === 'Last Updated') continue;
    const write = sheet.name === writeIn;
    const columns = !write
      ? VT_SOS_COLUMNS
      : list === 'primary'
        ? WRITE_IN.map((s) => s.toUpperCase())
        : [...WRITE_IN, 'Suffix'];
    // Primary tabs have up to two title lines. The reader omits empty rows.
    const limit = !write && list === 'primary' ? 3 : 1;
    const header = sheet.rows.slice(0, limit).findIndex((row) => headerMatches(row, columns));
    if (header < 0) throw new FilingFormatError('unexpected Vermont candidate header');
    for (const cells of sheet.rows.slice(header + 1)) {
      const contest = cell(cells, 0);
      const districtCell = cell(
        cells,
        write && contest?.toUpperCase() === 'STATE REPRESENTATIVE' ? 2 : 1,
      );
      const district = districtCell === 'N/A' ? null : districtCell;
      const name = write
        ? joinNameColumns({
            first: cell(cells, 3),
            middle: cell(cells, 4),
            last: cell(cells, 5),
            suffix: list === 'general' ? cell(cells, 6) : null,
          })
        : cell(cells, 2);
      const label = write ? null : cell(cells, 4);
      const party = vtParty(label);
      const status = write ? 'registered write-in' : 'qualified';
      if (label) parties.add(label);
      statuses.add(status);
      if (
        !contest ||
        !name ||
        (list === 'primary' &&
          !write &&
          (label !== sheet.name || !contests.some((e) => e.party === party)))
      ) {
        errors++;
        continue;
      }
      // Include the contest district in the key: two towns can each have a
      // justice candidate with the same ballot name. Never use residence.
      const parsed = AllowedFilingRowSchema.safeParse({
        name,
        ...nameParts(name, write ? 'last_first' : 'first_last'),
        office_text: district ? contest + ', ' + district : contest,
        district_text: district,
        jurisdiction_text: 'Vermont',
        party,
        filed_on: null,
        status: mapStatus(VT_SOS_STATUS, status),
        election_date: date,
        source_url: listUrl(list, year),
      });
      if (!parsed.success) {
        errors++;
        continue;
      }
      const row = parsed.data;
      const key = filingKey({
        state: 'VT',
        source: id,
        electionDate: date,
        officeText: row.office_text,
        rawName: name,
      });
      if (seen.has(key)) {
        errors++;
        continue;
      }
      seen.add(key);
      const officeHint = resolveOffice(row, ctx);
      const facts = [];
      if (
        !write &&
        officeHint &&
        ctx.offices.some((o) => o.slug === officeHint && !o.placeholder)
      ) {
        const term = cell(cells, 13) ?? '';
        const votes = cell(cells, 14) ?? '';
        const seats = VOTES.indexOf(votes) + 1;
        const proof = {
          table: 'offices',
          key: officeHint,
          sourceUrl: row.source_url,
          checkedAt: ctx.checkedAt,
        } as const;
        if (/^[1-9]$/u.test(term))
          facts.push(
            datasetFact({
              ...proof,
              field: 'term_years',
              value: Number(term),
              quote: row.office_text + '; Term Length(Years)=' + term,
            }),
          );
        if (seats > 0)
          facts.push(
            datasetFact({
              ...proof,
              field: 'seats',
              value: seats,
              quote: row.office_text + '; Vote for Count=' + votes,
            }),
          );
      }
      rows.push({ row, electionKind: list, officeHint, facts });
    }
  }
  return { rows, errors, partyLabels: [...parties].sort(), statusLabels: [...statuses].sort() };
}

function adapter(list: List): FilingAdapter {
  return {
    id: LISTS[list].id,
    state: 'VT',
    class: 'fragmented',
    conditional: true,
    coversLocalOffices: list === 'general',
    fetch: (ctx) => fetchList(list, ctx),
    parse: (raw, ctx) => parseList(raw, ctx, list),
  };
}

export const vtSos = adapter('general');
export const vtSosPrimaryElection = adapter('primary');
