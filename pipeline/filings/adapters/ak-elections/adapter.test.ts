import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, filingKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { UnmappedStatusError } from '../../status-map.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseResult, RawPart } from '../../types.ts';
import { akParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  AK_CANDIDATES_PAGE,
  AK_COLUMNS,
  AK_COMBINED_COLUMNS,
  AK_JUDICIAL_COLUMNS,
  akElection,
  akElections,
  akLabels,
  akSourceUrl,
  combineAkParts,
  createAkElections,
  fetchAkList,
  listLink,
  pageLinks,
} from './adapter.ts';
import { AK_STATUS_MAP, akParty, akStatus } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'ak-elections-2026-12-15.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'ak-elections-malformed.csv'));
const PART = readFileSync(join(FIXTURES, 'ak-elections-part-2026-12-15.html'));
const LIST_URL = 'https://www.elections.alaska.gov/candidates/?election=26genr';
const PAGE_2 = `${LIST_URL}&frm-page-407=2`;
const PAGE_3 = `${LIST_URL}&frm-page-407=3`;
const ADDRESS = '123 Fixture St, Testville, ZZ 00000';
const PHONE = '919-555-0100';
const EMAIL = 'fixture@example.test';

const parsed: ParseResult = akElections.parse(LIST, akParseContext);

function find(name: string) {
  const found = parsed.rows.filter((filing) => filing.row.name === name);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error('the fixture has no single such row');
  }
  return only;
}

type Candidate = { name: string; labels: string; flag?: string; cells?: number };

/** One contest section in the list's layout; the contact cells carry the test's synthetic values. */
function section(contest: string, candidates: readonly Candidate[], header?: readonly string[]) {
  const columns = header ?? (/court/iu.test(contest) ? AK_JUDICIAL_COLUMNS : AK_COLUMNS);
  const rows = candidates
    .map((c) => {
      const cells = [
        `<td><div class="candidates-table-content"><span style="color: #e50000;">${c.flag ?? ''}</span><br><a id="x"></a><strong>${c.name}</strong><br><small>${c.labels}</small><br><em>Incumbent</em></div></td>`,
        `<td><div>${ADDRESS}</div></td>`,
        `<td><div>${PHONE}<br>${EMAIL}</div></td>`,
        '<td><div></div></td>',
      ].slice(0, c.cells ?? 4);
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');
  return `<section class="candidates-table"><h4><a id="c"></a>${contest}</h4><table><thead><tr>${columns.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></section>`;
}

/** A list page: the election heading and date line, the sections, and links to the given pages. */
function page(
  sections: readonly string[],
  opts: { election?: string; date?: string; pages?: readonly number[] } = {},
): string {
  const links = (opts.pages ?? [])
    .map(
      (n) =>
        `<a href="/candidates/?election=26genr&amp;frm-page-407=${String(n)}">${String(n)}</a>`,
    )
    .join('');
  return `<html><body><div class="election-info"><h2>${opts.election ?? '2026 General Election'}</h2><p><strong><em>${opts.date ?? 'Election Date November 3, 2026'}</em></strong></p></div>${sections.join('')}<div class="frm_pagination_cont">${links}</div></body></html>`;
}

function part(url: string, html: string): RawPart {
  return {
    url,
    label: null,
    fetchedAt: '2026-12-15T20:24:32.000Z',
    body: new TextEncoder().encode(html),
  };
}

/** The parse of one page combined alone. */
function parsePage(html: string, url = LIST_URL): ParseResult {
  return akElections.parse(combineAkParts([part(url, html)]), akParseContext);
}

describe('the Alaska adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.errors).toBe(0);
    // Twenty records: four tickets give two rows each, and the Supreme Court row repeated on page
    // 2 is one filing.
    expect(parsed.rows).toHaveLength(23);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
      expect(filing.row.jurisdiction_text).toBe('Alaska');
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.row.filed_on).toBeNull();
      expect(filing.facts).toEqual([]);
    }
    expect(find('Bronson, Dave')).toMatchObject({
      row: {
        office_text: 'GOVERNOR',
        district_text: null,
        party: 'republican',
        status: 'on_ballot',
        source_url: LIST_URL,
      },
      electionKind: 'general',
      officeHint: 'ak-governor-of-alaska',
    });
    expect(find('Church, Josh')).toMatchObject({
      row: { office_text: 'LIEUTENANT GOVERNOR', party: 'republican' },
      officeHint: 'ak-lieutenant-governor-of-alaska',
    });
    expect(find('Stedman, Bert K.')).toMatchObject({
      row: { office_text: 'SENATE DISTRICT A', district_text: 'DISTRICT A' },
      officeHint: 'ak-alaska-state-senate-district-a',
    });
    expect(find('Bynum, Jeremy T.')).toMatchObject({
      row: { office_text: 'HOUSE DISTRICT 01', district_text: 'DISTRICT 01' },
      officeHint: 'ak-alaska-state-house-district-1',
    });
    expect(find('Elam, William H. “Bill”')).toMatchObject({
      row: { source_url: PAGE_2 },
      officeHint: 'ak-alaska-state-house-district-8',
    });
    expect(find('Kennedy, Kathleen M. “Kit”')).toMatchObject({
      row: { source_url: PAGE_3 },
      officeHint: 'ak-alaska-state-house-district-28',
    });
    expect(find('Sullivan, Dan S.').officeHint).toBe('ak-alaska-u-s-senator-class-2');
    expect(find('Dutchess, Lady Donna').officeHint).toBe(
      'ak-alaska-u-s-representative-congressional-district-at-large',
    );
    expect(find('Jude Pate')).toMatchObject({
      row: { office_text: 'SUPREME COURT', party: null, status: 'on_ballot', source_url: LIST_URL },
      electionKind: 'retention',
      officeHint: 'ak-justice-of-the-alaska-supreme-court',
    });
  });

  it('refuses a changed header', () => {
    expect(() => akElections.parse(MALFORMED, akParseContext)).toThrow(FilingFormatError);
    const renamed = page([
      section(
        'HOUSE DISTRICT 01',
        [{ name: 'Person, Fixture', labels: '(Certified)' }],
        ['Candidate Name on Ballot', 'Address', 'Contact', 'Election Pamphlet Information'],
      ),
    ]);
    expect(() => combineAkParts([part(LIST_URL, renamed)])).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    const error = new TextEncoder().encode('<html><body>Service Unavailable</body></html>');
    expect(() => akElections.parse(error, akParseContext)).toThrow(FilingFormatError);
    expect(() =>
      combineAkParts([part(LIST_URL, '<html><body>Service Unavailable</body></html>')]),
    ).toThrow(FilingFormatError);
    expect(() => akElections.parse(new Uint8Array(), akParseContext)).toThrow(FilingFormatError);
    // The heading with no contest, and a contest with no date line.
    expect(() => combineAkParts([part(LIST_URL, page([]))])).toThrow(FilingFormatError);
    expect(() =>
      combineAkParts([
        part(
          LIST_URL,
          page([section('SUPREME COURT', [{ name: 'Fixture Person', labels: '(Certified)' }])], {
            date: 'Fixture',
          }),
        ),
      ]),
    ).toThrow(FilingFormatError);
    expect(() => combineAkParts([])).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    const html = page([
      section('HOUSE DISTRICT 01', [
        { name: 'Person, Fixture', labels: '(Registered Republican) (Certified)' },
      ]),
    ]);
    // The page carries an address, a ten-digit phone and an email in its contact cells.
    expect(html).toContain(ADDRESS);
    expect(html).toContain(PHONE);
    expect(html).toContain(EMAIL);
    const body = combineAkParts([part(LIST_URL, html)]);
    const result = akElections.parse(body, akParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    for (const text of [new TextDecoder().decode(body), JSON.stringify(result)]) {
      for (const value of [ADDRESS, '123 Fixture St', PHONE, '555-0100', EMAIL]) {
        expect(text).not.toContain(value);
      }
    }
  });

  it('name parts of five rows', () => {
    const expected = [
      {
        name: 'Sullivan, Daniel J. Jr.',
        first: 'Daniel',
        middle: 'J.',
        last: 'Sullivan',
        suffix: 'jr',
      },
      { name: 'Bauer, Paul A. Jr.', first: 'Paul', middle: 'A.', last: 'Bauer', suffix: 'jr' },
      { name: 'Bynum, Jeremy T.', first: 'Jeremy', middle: 'T.', last: 'Bynum', suffix: null },
      { name: 'Jude Pate', first: 'Jude', middle: null, last: 'Pate', suffix: null },
      {
        name: 'Christina L. Reigh “Tina”',
        first: 'Christina',
        middle: 'L.',
        last: 'Reigh',
        suffix: null,
      },
    ];
    for (const e of expected) {
      const row = find(e.name).row;
      expect({
        first: row.first_name,
        middle: row.middle_name,
        last: row.last_name,
        suffix: row.suffix,
      }).toEqual({ first: e.first, middle: e.middle, last: e.last, suffix: e.suffix });
    }
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual(['Certified', 'Certified Write-In']);
    expect(parsed.statusLabels.map((label) => akStatus(label))).toEqual(['on_ballot', 'qualified']);
    expect(find('Parkin, James W. “JP4”').row.status).toBe('qualified');
    expect(find('Short, Sarah D.').row.status).toBe('qualified');
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(
      new Set(['on_ballot', 'qualified']),
    );
    // The primary list's other statuses.
    expect(akStatus('Withdrawn')).toBe('withdrawn');
    expect(akStatus('Denied')).toBe('disqualified');
    expect([...AK_STATUS_MAP.values()]).not.toContain('won');
  });

  it('an unknown status label fails', () => {
    expect(() => akStatus('Pending')).toThrow(UnmappedStatusError);
    const result = parsePage(
      page([
        section('HOUSE DISTRICT 01', [
          { name: 'Person, Fixture', labels: '(Registered Republican) (Pending)' },
          { name: 'Other, Fixture', labels: '(Registered Republican) (Certified)' },
        ]),
      ]),
    );
    expect(result.errors).toBe(1);
    expect(result.rows.map((filing) => filing.row.name)).toEqual(['Other, Fixture']);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Nonpartisan',
      'Registered Democrat',
      'Registered Libertarian',
      'Registered Republican',
      'Undeclared',
    ]);
    expect(parsed.partyLabels.map((label) => akParty(label))).toEqual([
      null,
      'democratic',
      'libertarian',
      'republican',
      null,
    ]);
    expect(akParty(null)).toBeNull();
    expect(akParty('Registered Alaskan Independence')).toBe('alaskan_independence');
  });

  it("a row's party is the candidate's own", () => {
    const governor = find('Bronson, Dave');
    expect(governor.row.party).toBe('republican');
    // The contest the row is placed on has no party: the top-four general.
    const election = akParseContext.elections.find(
      (e) => e.officeSlug === governor.officeHint && e.date === governor.row.election_date,
    );
    expect(election?.party).toBeNull();
    // A ticket's two designations go one to each person.
    expect(find('Kreiss-Tomkins, Jonathan S. “JKT”').row.party).toBe('democratic');
    expect(find('Johnson, Zac').row.party).toBeNull();
    expect(find('Parkin, James W. “JP4”').row.party).toBe('republican');
    expect(find('Greer, Ramadhani “Ram”').row.party).toBe('democratic');
    expect(find('Sullivan, Daniel J. Jr.').row.party).toBeNull();
  });

  it('a ticket written without a space before the slash is two rows', () => {
    expect(find('Taylor, Treg').row.office_text).toBe('GOVERNOR');
    expect(find('English, Candi').row.office_text).toBe('LIEUTENANT GOVERNOR');
    // A ticket that names one person for two contests is not read.
    const result = parsePage(
      page([
        section('GOVERNOR / LIEUTENANT GOVERNOR', [
          { name: 'Person, Fixture', labels: '(Registered Republican) (Certified)' },
        ]),
      ]),
    );
    expect(result).toMatchObject({ rows: [], errors: 1 });
  });

  it('a row outside the rules keeps a null hint', () => {
    const superior = find('Christina L. Reigh “Tina”');
    expect(superior.row.office_text).toBe('STATE SUPERIOR COURT 03');
    expect(superior.row.district_text).toBe('COURT 03');
    expect(superior.officeHint).toBeNull();
    expect(superior.electionKind).toBe('retention');
    expect(find('Martin C. Fallon').officeHint).toBeNull();
    // House District 13 is placed by its rule, but the context holds no such office.
    expect(find('Short, Sarah D.').officeHint).toBeNull();
    expect(parsed.rows.filter((filing) => filing.officeHint === null)).toHaveLength(3);
  });

  it('filing key of one row', () => {
    const filing = find('Stedman, Bert K.');
    expect(
      filingKey({
        state: 'AK',
        source: 'ak-elections',
        electionDate: filing.row.election_date,
        officeText: filing.row.office_text,
        rawName: filing.row.name,
      }),
    ).toBe('AK|ak-elections|2026-11-03|senate district a|Stedman, Bert K.');
  });

  it('the same candidate on two pages is one filing; a copy that disagrees is counted', () => {
    const contest = (labels: string) =>
      section('SUPREME COURT', [{ name: 'Fixture Person', labels }]);
    const same = combineAkParts([
      part(LIST_URL, page([contest('(Certified)')])),
      part(PAGE_2, page([contest('(Certified)')])),
    ]);
    expect(akElections.parse(same, akParseContext)).toMatchObject({ errors: 0 });
    expect(akElections.parse(same, akParseContext).rows).toHaveLength(1);
    const differ = combineAkParts([
      part(LIST_URL, page([contest('(Certified)')])),
      part(PAGE_2, page([contest('(Withdrawn)')])),
    ]);
    const result = akElections.parse(differ, akParseContext);
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toBe(1);
  });

  it('counts a short row or a row with no name as an error', () => {
    const result = parsePage(
      page([
        section('HOUSE DISTRICT 01', [
          { name: 'Person, Fixture', labels: '(Certified)', cells: 2 },
          { name: '', labels: '(Certified)' },
          { name: 'Other, Fixture', labels: '' },
        ]),
      ]),
    );
    expect(result).toMatchObject({ rows: [], errors: 3 });
  });

  it('a list with no candidate is listed empty', () => {
    const header = `${AK_COMBINED_COLUMNS.map((c) => `"${c}"`).join(',')}\r\n`;
    expect(akElections.parse(new TextEncoder().encode(header), akParseContext)).toMatchObject({
      rows: [],
      errors: 0,
      listedEmpty: true,
    });
  });

  it('a primary list places its rows in the primary, the courts kept out of retention', () => {
    const result = parsePage(
      page(
        [
          section('HOUSE DISTRICT 01', [
            { name: 'Person, Fixture', labels: '(Registered Republican) (Withdrawn)' },
          ]),
        ],
        { election: '2026 Primary Election', date: 'Election Date August 18, 2026' },
      ),
    );
    expect(result.rows[0]).toMatchObject({
      row: { election_date: '2026-08-18', status: 'withdrawn', party: 'republican' },
      electionKind: 'primary',
      officeHint: 'ak-alaska-state-house-district-1',
    });
  });

  it('elections: the heading and date line name one election', () => {
    expect(
      akElection('2026 General Election', 'Election Date November 3, 2026', 'HOUSE DISTRICT 01'),
    ).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
    expect(
      akElection('2026 General Election', 'Election Date November 3, 2026', 'SUPREME COURT'),
    ).toEqual({
      date: '2026-11-03',
      kind: 'retention',
    });
    // A heading whose year is not the date's, and a date that is not a calendar date.
    expect(
      akElection('2024 General Election', 'Election Date November 3, 2026', 'SUPREME COURT'),
    ).toBeNull();
    expect(
      akElection('2026 General Election', 'Election Date November 31, 2026', 'SUPREME COURT'),
    ).toBeNull();
  });

  it('labels: the designation and the status', () => {
    expect(akLabels('(Registered Republican) (Certified)', '')).toEqual({
      designation: 'Registered Republican',
      status: 'Certified',
    });
    expect(akLabels('(Certified)', '')).toEqual({ designation: null, status: 'Certified' });
    expect(akLabels('(Nonpartisan) (Certified)', 'Certified Write-In')).toEqual({
      designation: 'Nonpartisan',
      status: 'Certified Write-In',
    });
    expect(akLabels('', '')).toEqual({ designation: null, status: null });
  });

  it('cites the page a row came from, or the Candidates page', () => {
    expect(akSourceUrl(PAGE_2)).toBe(PAGE_2);
    expect(akSourceUrl('https://example.test/candidates/?election=26genr')).toBe(
      AK_CANDIDATES_PAGE,
    );
    expect(akSourceUrl('http://www.elections.alaska.gov/candidates/?election=26genr')).toBe(
      AK_CANDIDATES_PAGE,
    );
    expect(akSourceUrl('not a url')).toBe(AK_CANDIDATES_PAGE);
  });

  it('declares the source', () => {
    expect(akElections).toMatchObject({
      id: 'ak-elections',
      state: 'AK',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
  });
});

describe('the Alaska parts', () => {
  it('combines a saved page into the stored columns only', () => {
    const body = combineAkParts([part(LIST_URL, PART.toString('utf8'))]);
    const text = new TextDecoder().decode(body);
    expect(text.split('\r\n')[0]).toBe(AK_COMBINED_COLUMNS.map((c) => `"${c}"`).join(','));
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Incumbent']) {
      expect(text).not.toContain(value);
    }
    const result = akElections.parse(body, akParseContext);
    expect(result.errors).toBe(0);
    expect(result.rows.map((filing) => [filing.row.office_text, filing.row.status])).toEqual([
      ['GOVERNOR', 'on_ballot'],
      ['LIEUTENANT GOVERNOR', 'on_ballot'],
      ['GOVERNOR', 'qualified'],
      ['LIEUTENANT GOVERNOR', 'qualified'],
      ['HOUSE DISTRICT 01', 'on_ballot'],
      ['HOUSE DISTRICT 01', 'on_ballot'],
      ['SUPREME COURT', 'on_ballot'],
      ['STATE DISTRICT COURT 04', 'on_ballot'],
    ]);
  });

  it('same parts, same bytes, sorted by URL', () => {
    const one = part(LIST_URL, PART.toString('utf8'));
    const two = part(
      PAGE_2,
      page([section('HOUSE DISTRICT 08', [{ name: 'Person, Fixture', labels: '(Certified)' }])]),
    );
    const forward = combineAkParts([one, two]);
    expect(Buffer.from(combineAkParts([two, one])).equals(Buffer.from(forward))).toBe(true);
    const lines = new TextDecoder().decode(forward).trimEnd().split('\r\n');
    expect(lines.at(-1)).toContain(PAGE_2);
  });

  it("finds the list's other pages", () => {
    expect(pageLinks(PART.toString('utf8'), LIST_URL, LIST_URL)).toEqual([PAGE_2, PAGE_3]);
    // Page 1, another election's pages, an extra parameter and another path are not pages of the list.
    const html = [
      '/candidates/?election=26genr&frm-page-407=1',
      '/candidates/?election=26prim&frm-page-407=2',
      '/candidates/?election=26genr&frm-page-407=2&x=1',
      '/other/?election=26genr&frm-page-407=2',
      'https://example.test/candidates/?election=26genr&frm-page-407=2',
    ]
      .map((href) => `<a href="${href.replaceAll('&', '&amp;')}">x</a>`)
      .join('');
    expect(pageLinks(html, LIST_URL, LIST_URL)).toEqual([]);
  });
});

const PAGE_CACHE_KEY = 'cache/raw/fixture-page.html';

function candidatesPage(hrefs: readonly string[]): string {
  return `<html><body>${hrefs.map((href) => `<a href="${href}">Fixture link</a>`).join('')}</body></html>`;
}

type Call = { method: 'fetch' | 'download'; req: FetchRequest; key: string | null };

function fakeFetcher(input: {
  html: string;
  pageResult?: FetchResult;
  pages?: Readonly<Record<string, string>>;
  download?: FetchResult;
}) {
  const bucket = memoryBucket();
  const calls: Call[] = [];
  const ok = (bytes: number, url: string): FetchResult => ({
    kind: 'ok',
    finalUrl: url,
    status: 200,
    contentType: 'text/html',
    etag: null,
    lastModified: null,
    sha256: 'a'.repeat(64),
    bytes,
    cacheKey: PAGE_CACHE_KEY,
  });
  const fetcher: Fetcher = {
    async fetch(req) {
      calls.push({ method: 'fetch', req, key: null });
      if (input.pageResult !== undefined) {
        return input.pageResult;
      }
      const bytes = new TextEncoder().encode(input.html);
      await bucket.putBytes(PAGE_CACHE_KEY, bytes, 'text/html');
      return ok(bytes.length, AK_CANDIDATES_PAGE);
    },
    async download(req, key) {
      calls.push({ method: 'download', req, key });
      if (input.download !== undefined) {
        return input.download;
      }
      const bytes = new TextEncoder().encode(input.pages?.[req.url] ?? '');
      await bucket.putBytes(key, bytes, 'text/html');
      return ok(bytes.length, req.url);
    },
    stream() {
      return Promise.reject(new Error('stream is not used'));
    },
  };
  return { fetcher, calls, bucket };
}

function adapterContext(bucket: ReturnType<typeof memoryBucket>): AdapterContext {
  return {
    run: filingsRunContext({ bucket, now: '2026-12-15T20:24:27.000Z' }),
    parse: akParseContext,
    previous: null,
  };
}

const CLOCK = () => new Date('2026-12-15T20:24:27.500Z');

describe('the Alaska fetch', () => {
  const pages = {
    [LIST_URL]: page(
      [section('HOUSE DISTRICT 01', [{ name: 'Person, Fixture', labels: '(Certified)' }])],
      { pages: [1, 2, 3] },
    ),
    [PAGE_2]: page(
      [section('HOUSE DISTRICT 08', [{ name: 'Second, Fixture', labels: '(Certified)' }])],
      { pages: [1, 2, 3] },
    ),
    [PAGE_3]: page(
      [section('HOUSE DISTRICT 28', [{ name: 'Third, Fixture', labels: '(Certified)' }])],
      { pages: [1, 2, 3] },
    ),
  };

  it('downloads the list and each of its pages into html keys, then stores the combined body', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({
      html: candidatesPage(['/candidates/?election=26genr', '/candidates/file-for-candidacy/']),
      pages,
    });
    const snapshot = await fetchAkList(adapterContext(bucket), { fetcher, clock: CLOCK });
    expect(calls.map((call) => [call.method, call.req.url, call.key])).toEqual([
      ['fetch', AK_CANDIDATES_PAGE, null],
      ['download', LIST_URL, 'raw/filings/AK/2026-12-15/ak-elections/202428Z.html'],
      ['download', PAGE_2, 'raw/filings/AK/2026-12-15/ak-elections/202429Z.html'],
      ['download', PAGE_3, 'raw/filings/AK/2026-12-15/ak-elections/202430Z.html'],
    ]);
    for (const call of calls.filter((c) => c.method === 'download')) {
      expect(call.req).toMatchObject({
        class: 'adapter',
        state: 'AK',
        purpose: 'snapshot:ak-elections',
      });
      expect(call.req.conditional).toBeUndefined();
    }
    expect(snapshot).toMatchObject({
      bodyKey: 'raw/filings/AK/2026-12-15/ak-elections/202427Z.csv',
      url: LIST_URL,
    });
    expect(bucket.keys()).toEqual(
      expect.arrayContaining([
        'raw/filings/AK/2026-12-15/ak-elections/202427Z.json',
        'raw/filings/AK/2026-12-15/ak-elections/202428Z.json',
        'raw/filings/AK/2026-12-15/ak-elections/202430Z.json',
      ]),
    );
    const stored = await bucket.getBytes(snapshot.bodyKey);
    const result = akElections.parse(stored ?? new Uint8Array(), akParseContext);
    expect(result.rows.map((filing) => filing.officeHint)).toEqual([
      'ak-alaska-state-house-district-1',
      'ak-alaska-state-house-district-8',
      'ak-alaska-state-house-district-28',
    ]);
  });

  it('takes only an https list link', () => {
    expect(
      listLink(candidatesPage([LIST_URL.replace('https:', 'http:')]), AK_CANDIDATES_PAGE),
    ).toBeNull();
    expect(listLink(candidatesPage(['/candidates/?election=26genr']), AK_CANDIDATES_PAGE)).toBe(
      LIST_URL,
    );
    expect(
      listLink(candidatesPage(['/candidates/?election=26genr&frm-page-407=2']), AK_CANDIDATES_PAGE),
    ).toBeNull();
  });

  it("fetch maps the fetch layer's refusals", async () => {
    const challenged = fakeFetcher({ html: '', pageResult: { kind: 'challenge', status: 403 } });
    await expect(
      fetchAkList(adapterContext(challenged.bucket), { fetcher: challenged.fetcher, clock: CLOCK }),
    ).rejects.toMatchObject({ reason: 'challenge' });
    const robots = fakeFetcher({
      html: '',
      pageResult: { kind: 'disallowed', reason: 'blocked_host' },
    });
    await expect(
      fetchAkList(adapterContext(robots.bucket), { fetcher: robots.fetcher, clock: CLOCK }),
    ).rejects.toMatchObject({ reason: 'disallowed' });
    const noLink = fakeFetcher({ html: candidatesPage([]) });
    await expect(
      fetchAkList(adapterContext(noLink.bucket), { fetcher: noLink.fetcher, clock: CLOCK }),
    ).rejects.toMatchObject({ reason: 'fetch_failed' });
    const failed = fakeFetcher({
      html: candidatesPage([LIST_URL]),
      download: { kind: 'error', status: null, reason: 'network' },
    });
    const error: unknown = await fetchAkList(adapterContext(failed.bucket), {
      fetcher: failed.fetcher,
      clock: CLOCK,
    })
      .then(() => null)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
    // A page that is not the list is the source's failure.
    const broken = fakeFetcher({
      html: candidatesPage([LIST_URL]),
      pages: { [LIST_URL]: '<html><body>Service Unavailable</body></html>' },
    });
    await expect(
      fetchAkList(adapterContext(broken.bucket), { fetcher: broken.fetcher, clock: CLOCK }),
    ).rejects.toMatchObject({ reason: 'fetch_failed' });
  });

  it("the adapter's fetch uses the run's fetcher by default", async () => {
    const fake = fakeFetcher({ html: candidatesPage([LIST_URL]), pages });
    const ctx = adapterContext(fake.bucket);
    await createAkElections({ fetcher: null, clock: CLOCK }).fetch({
      ...ctx,
      run: { ...ctx.run, fetcher: fake.fetcher },
    });
    expect(fake.calls.map((call) => call.req.url)).toEqual([
      AK_CANDIDATES_PAGE,
      LIST_URL,
      PAGE_2,
      PAGE_3,
    ]);
  });
});
