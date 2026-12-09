import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, filingKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { filingParty } from '../../status-map.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseContext, ParseResult, PreviousSnapshot } from '../../types.ts';
import { moParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  MO_FRONT_PAGE,
  MO_SOS_COLUMNS,
  MO_SOS_NAME_FORMAT,
  createMoSos,
  fetchMoList,
  listLink,
  moElection,
  moFiledDate,
  moSos,
} from './adapter.ts';
import { MO_SOS_PRESENCE_STATUS } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'mo-sos-2026-12-04.html'));
const MALFORMED = readFileSync(join(FIXTURES, 'mo-sos-malformed.html'));
const LIST_URL =
  'https://s1.sos.mo.gov/candidatesonweb/DisplayCandidatesPlacement.aspx?ElectionCode=750006905';

const parsed: ParseResult = moSos.parse(LIST, moParseContext);

type Cells = readonly [string, string, string, string];

/** A list page in the layout of the saved one: one office heading per entry, its party tables and rows. */
function page(
  offices: readonly {
    office: string;
    tables: readonly { party: string; rows: readonly Cells[] }[];
  }[],
  opts: { election?: string; header?: readonly string[] } = {},
): Uint8Array {
  const header = (opts.header ?? MO_SOS_COLUMNS).map((h) => `<th>${h}</th>`).join('');
  const body = offices
    .map(
      (o) =>
        `<h3>${o.office}</h3>` +
        o.tables
          .map(
            (t) =>
              `<table><caption>${t.party}</caption><tbody><tr>${header}</tr>${t.rows
                .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
                .join('')}</tbody></table>`,
          )
          .join(''),
    )
    .join('');
  return new TextEncoder().encode(
    `<html><body><form id="form1" action="./DisplayCandidatesPlacement.aspx?ElectionCode=750006905"><div id="main"><h1>Certified Candidate List</h1><h2>${opts.election ?? '2026 Primary Election'}</h2><table><caption>Summary</caption><tr><th>Offices</th></tr></table>${body}</div></form></body></html>`,
  );
}

function find(name: string) {
  const found = parsed.rows.find((filing) => filing.row.name === name);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

describe('the Missouri adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(13);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
      expect(filing.row.source_url).toBe(LIST_URL);
      expect(filing.row.jurisdiction_text).toBe('Missouri');
      expect(filing.row.election_date).toBe('2026-08-04');
      expect(filing.electionKind).toBe('primary');
      expect(filing.facts).toEqual([]);
    }
    expect(find('Paul Berry III')).toMatchObject({
      row: {
        office_text: 'U.S. REPRESENTATIVE - DISTRICT 1',
        district_text: 'DISTRICT 1',
        party: 'republican',
        filed_on: '2026-02-24',
        status: 'filed',
      },
      officeHint: 'mo-missouri-u-s-representative-congressional-district-1',
    });
    expect(find('Dustin Coffell')).toMatchObject({
      row: {
        office_text: 'State Auditor',
        district_text: null,
        party: 'libertarian',
        filed_on: '2026-03-20',
      },
      officeHint: 'mo-missouri-state-auditor',
    });
    expect(find('Kacey L. Proctor').row.district_text).toBe('Circuit 36');
  });

  it('refuses a changed header', () => {
    expect(() => moSos.parse(MALFORMED, moParseContext)).toThrow(FilingFormatError);
    const renamed = page(
      [{ office: 'State Auditor', tables: [{ party: 'Republican', rows: [] }] }],
      {
        header: ['Name', 'Address', 'Random Number', 'Date Filed'],
      },
    );
    expect(() => moSos.parse(renamed, moParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    for (const text of ['<html><body>Fixture error page</body></html>', '']) {
      expect(() => moSos.parse(new TextEncoder().encode(text), moParseContext)).toThrow(
        FilingFormatError,
      );
    }
    // The list's heading with no election heading, and a list with no candidate table.
    expect(() =>
      moSos.parse(
        new TextEncoder().encode(
          '<div id="main"><h1>Certified Candidate List</h1><h2>Fixture</h2></div>',
        ),
        moParseContext,
      ),
    ).toThrow(FilingFormatError);
    expect(() => moSos.parse(page([]), moParseContext)).toThrow(FilingFormatError);
  });

  it('refuses a candidate table with no office heading', () => {
    const body = new TextEncoder().encode(
      `<div id="main"><h1>Certified Candidate List</h1><h2>2026 Primary Election</h2><table><caption>Republican</caption><tr>${MO_SOS_COLUMNS.map((h) => `<th>${h}</th>`).join('')}</tr></table></div>`,
    );
    expect(() => moSos.parse(body, moParseContext)).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    // The mailing address column is never read; contact values in it never reach a row.
    const result = moSos.parse(
      page([
        {
          office: 'State Auditor',
          tables: [
            {
              party: 'Republican',
              rows: [
                [
                  'FIXTURE PERSON',
                  '123 Fixture St, Testville, ZZ 00000 919-555-0100 fixture@example.test',
                  '101',
                  '2/24/2026',
                ],
              ],
            },
          ],
        },
      ]),
      moParseContext,
    );
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test', '555-0100']) {
      expect(text).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    const expected = [
      {
        name: 'Gerald (Jerry) Wistrand Jr.',
        first: 'Gerald',
        middle: null,
        last: 'Wistrand',
        suffix: 'jr',
      },
      { name: 'Paul Berry III', first: 'Paul', middle: null, last: 'Berry', suffix: 'iii' },
      { name: 'Peter A. Pfeifer', first: 'Peter', middle: 'A.', last: 'Pfeifer', suffix: null },
      {
        name: 'Emanuel Cleaver, II',
        first: 'Emanuel',
        middle: null,
        last: 'Cleaver',
        suffix: 'ii',
      },
      {
        name: 'Elizabeth Sparks-Holmes',
        first: 'Elizabeth',
        middle: null,
        last: 'Sparks-Holmes',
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
    expect(nameFormatOf(parsed.rows.map((filing) => filing.row.name))).toBe(MO_SOS_NAME_FORMAT);
  });

  it('every status label is mapped', () => {
    // The list has no status column: every row takes the presence status of a list of filings.
    expect(parsed.statusLabels).toEqual([]);
    expect(MO_SOS_PRESENCE_STATUS).toBe('filed');
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(new Set(['filed']));
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual(['Democratic', 'Libertarian', 'Republican']);
    expect(parsed.partyLabels.map((label) => filingParty(label))).toEqual([
      'democratic',
      'libertarian',
      'republican',
    ]);
    // Each label is a party whose primary the state holds.
    const primaries = new Set(
      moParseContext.elections.filter((e) => e.kind === 'primary').map((e) => e.party),
    );
    for (const key of ['democratic', 'libertarian', 'republican']) {
      expect(primaries.has(key)).toBe(true);
    }
  });

  it('a row outside the rules keeps a null hint', () => {
    // Circuit 19's seats are named by the year each was first elected, not by division, and two of
    // them are up in 2026: the row is not placed.
    const unplaced = find('Daniel Green');
    expect(unplaced.row.office_text).toBe('Circuit Judge - Circuit 19 Division 2');
    expect(unplaced.officeHint).toBeNull();
    expect(unplaced.row.election_date).toBe('2026-08-04');
    expect(parsed.rows.filter((filing) => filing.officeHint === null)).toHaveLength(1);
    const outside = moSos.parse(
      page([
        {
          office: 'Fixture Office - District 1',
          tables: [{ party: 'Republican', rows: [['FIXTURE PERSON', 'x', '1', '2/24/2026']] }],
        },
      ]),
      moParseContext,
    );
    expect(outside.rows[0]?.officeHint).toBeNull();
    // Unplaced, the row still takes the state's primary of its party.
    expect(outside.rows[0]?.row.election_date).toBe('2026-08-04');
  });

  it('filing key of one row', () => {
    const filing = find('Scott Fitzpatrick');
    expect(
      filingKey({
        state: 'MO',
        source: 'mo-sos',
        electionDate: filing.row.election_date,
        officeText: filing.row.office_text,
        rawName: filing.row.name,
      }),
    ).toBe('MO|mo-sos|2026-08-04|state auditor|Scott Fitzpatrick');
  });

  it('gives a candidate in two parties’ primaries for one office a party suffix on each row', () => {
    const result = moSos.parse(
      page([
        {
          office: 'State Representative - District 1',
          tables: [
            { party: 'Republican', rows: [['FIXTURE PERSON', 'x', '1', '2/24/2026']] },
            { party: 'Libertarian', rows: [['FIXTURE PERSON', 'x', '2', '2/24/2026']] },
            { party: 'Democratic', rows: [['FIXTURE OTHER', 'x', '3', '2/24/2026']] },
          ],
        },
      ]),
      moParseContext,
    );
    expect(result.errors).toBe(0);
    expect(
      result.rows.map((filing) => [filing.row.office_text, filing.row.party, filing.officeHint]),
    ).toEqual([
      [
        'State Representative - District 1 (Republican)',
        'republican',
        'mo-missouri-state-house-district-1',
      ],
      [
        'State Representative - District 1 (Libertarian)',
        'libertarian',
        'mo-missouri-state-house-district-1',
      ],
      ['State Representative - District 1', 'democratic', 'mo-missouri-state-house-district-1'],
    ]);
    const keys = result.rows.map((filing) =>
      filingKey({
        state: 'MO',
        source: 'mo-sos',
        electionDate: filing.row.election_date,
        officeText: filing.row.office_text,
        rawName: filing.row.name,
      }),
    );
    expect(new Set(keys).size).toBe(3);
  });

  it('counts a row with an empty name, a bad date or missing cells as an error, and a repeated row once', () => {
    const result = moSos.parse(
      page([
        {
          office: 'State Auditor',
          tables: [
            {
              party: 'Republican',
              rows: [
                ['FIXTURE PERSON', 'x', '1', '2/24/2026'],
                ['FIXTURE PERSON', 'x', '1', '2/24/2026'],
                ['', 'x', '2', '2/24/2026'],
                ['FIXTURE OTHER', 'x', '3', '2/30/2026'],
              ],
            },
          ],
        },
      ]),
      moParseContext,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toBe(2);
    const short = new TextEncoder().encode(
      new TextDecoder()
        .decode(page([{ office: 'State Auditor', tables: [{ party: 'Republican', rows: [] }] }]))
        .replace('</tbody>', '<tr><td>FIXTURE PERSON</td><td>x</td></tr></tbody>'),
    );
    expect(moSos.parse(short, moParseContext)).toMatchObject({ rows: [], errors: 1 });
  });

  it('a general election list places rows in the general, the party kept on the row', () => {
    const result = moSos.parse(
      page(
        [
          {
            office: 'State Auditor',
            tables: [{ party: 'Republican', rows: [['FIXTURE PERSON', 'x', '1', '7/1/2026']] }],
          },
        ],
        { election: '2026 General Election' },
      ),
      moParseContext,
    );
    expect(result.rows[0]).toMatchObject({
      row: { election_date: '2026-11-03', party: 'republican', filed_on: '2026-07-01' },
      electionKind: 'general',
      officeHint: 'mo-missouri-state-auditor',
    });
  });

  it('a row with no election in the list year is an error', () => {
    const empty: ParseContext = { ...moParseContext, elections: [] };
    const result = moSos.parse(
      page([
        {
          office: 'State Auditor',
          tables: [{ party: 'Republican', rows: [['FIXTURE PERSON', 'x', '1', '2/24/2026']] }],
        },
      ]),
      empty,
    );
    expect(result.rows).toEqual([]);
    expect(result.errors).toBe(1);
  });

  it('elections: the placed office first, else the state date of the kind and party', () => {
    expect(
      moElection(
        {
          year: 2026,
          kind: 'primary',
          party: 'libertarian',
          officeSlug: 'mo-missouri-state-auditor',
        },
        moParseContext,
      ),
    ).toBe('2026-08-04');
    expect(
      moElection(
        { year: 2026, kind: 'general', party: 'republican', officeSlug: null },
        moParseContext,
      ),
    ).toBe('2026-11-03');
    // A party with no primary that year has no election.
    expect(
      moElection(
        { year: 2026, kind: 'primary', party: 'fixture_party', officeSlug: null },
        moParseContext,
      ),
    ).toBeNull();
    expect(
      moElection(
        { year: 2027, kind: 'primary', party: 'republican', officeSlug: null },
        moParseContext,
      ),
    ).toBeNull();
  });

  it('reads a filed date only when it is a calendar date', () => {
    expect(moFiledDate('2/24/2026')).toBe('2026-02-24');
    expect(moFiledDate('12/1/2026')).toBe('2026-12-01');
    expect(moFiledDate('2/30/2026')).toBeNull();
    expect(moFiledDate('2026-02-24')).toBeNull();
  });

  it('declares the source', () => {
    expect(moSos).toMatchObject({
      id: 'mo-sos',
      state: 'MO',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
  });
});

const PAGE_CACHE_KEY = 'cache/raw/fixture-page.html';
const OTHER_LIST =
  'https://s1.sos.mo.gov/candidatesonweb/DisplayCandidatesPlacement.aspx?ElectionCode=750006906';

function frontPage(hrefs: readonly string[]): string {
  return `<html><body>${hrefs.map((href) => `<a href="${href}">Fixture link</a>`).join('')}</body></html>`;
}

type Call = { method: 'fetch' | 'download'; req: FetchRequest; key: string | null };

function fakeFetcher(input: { html: string; pageResult?: FetchResult; download?: FetchResult }) {
  const bucket = memoryBucket();
  const calls: Call[] = [];
  const fetcher: Fetcher = {
    async fetch(req) {
      calls.push({ method: 'fetch', req, key: null });
      if (input.pageResult !== undefined) {
        return input.pageResult;
      }
      const bytes = new TextEncoder().encode(input.html);
      await bucket.putBytes(PAGE_CACHE_KEY, bytes, 'text/html');
      return {
        kind: 'ok',
        finalUrl: MO_FRONT_PAGE,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: 'a'.repeat(64),
        bytes: bytes.length,
        cacheKey: PAGE_CACHE_KEY,
      };
    },
    async download(req, key) {
      calls.push({ method: 'download', req, key });
      const result = input.download ?? {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: 'b'.repeat(64),
        bytes: 4,
        cacheKey: 'unused',
      };
      if (result.kind === 'ok') {
        await bucket.putBytes(key, new TextEncoder().encode('<p>'), 'text/html');
      }
      return result;
    },
    stream() {
      return Promise.reject(new Error('stream is not used'));
    },
  };
  return { fetcher, calls, bucket };
}

function adapterContext(
  bucket: ReturnType<typeof memoryBucket>,
  previous: PreviousSnapshot | null,
): AdapterContext {
  return {
    run: filingsRunContext({ bucket, now: '2026-12-09T10:29:00.000Z' }),
    parse: moParseContext,
    previous,
  };
}

const PREVIOUS: PreviousSnapshot = {
  url: LIST_URL,
  rawKey: 'raw/filings/MO/2026-12-04/mo-sos/065012Z.html',
  sha256: 'b'.repeat(64),
  etag: null,
  lastModified: null,
  fetchedAt: '2026-12-04T06:50:12.716Z',
};

describe('the Missouri fetch', () => {
  it('downloads the linked list into an html key with its sidecar, the front page through the cache', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({
      html: frontPage([
        'DisplayCandidatesPlacement.aspx?OfficeCode=1&ElectionCode=750006905',
        'DisplayCandidatesPlacement.aspx?ElectionCode=750006905',
        'CandidatesRemoved.aspx?ElectionCode=750006905',
      ]),
    });
    const result = await fetchMoList(adapterContext(bucket, null), fetcher);
    const download = calls.find((call) => call.method === 'download');
    expect(download?.req).toMatchObject({
      url: LIST_URL,
      class: 'adapter',
      state: 'MO',
      purpose: 'snapshot:mo-sos',
    });
    expect(download?.req.conditional).toBeUndefined();
    expect(download?.key).toBe('raw/filings/MO/2026-12-09/mo-sos/102900Z.html');
    expect(result).toMatchObject({
      bodyKey: 'raw/filings/MO/2026-12-09/mo-sos/102900Z.html',
      url: LIST_URL,
    });
    expect(bucket.keys()).toContain('raw/filings/MO/2026-12-09/mo-sos/102900Z.json');
    expect(calls.filter((call) => call.method === 'fetch').map((call) => call.req.purpose)).toEqual(
      [undefined],
    );
  });

  it('a body equal to the last snapshot of the same list is not modified', async () => {
    const { fetcher, bucket } = fakeFetcher({
      html: frontPage(['DisplayCandidatesPlacement.aspx?ElectionCode=750006905']),
    });
    expect(await fetchMoList(adapterContext(bucket, PREVIOUS), fetcher)).toBeNull();
    expect(bucket.keys().filter((key) => key.endsWith('.html') && key.startsWith('raw/'))).toEqual(
      [],
    );
    expect(bucket.keys()).toContain('raw/filings/MO/2026-12-09/mo-sos/102900Z.json');
    // A new election's list is a new snapshot even with an equal hash.
    const next = fakeFetcher({ html: frontPage([OTHER_LIST]) });
    expect(await fetchMoList(adapterContext(next.bucket, PREVIOUS), next.fetcher)).toMatchObject({
      url: OTHER_LIST,
    });
  });

  it('takes only an https list link, resolved against the front page', () => {
    expect(listLink(frontPage([LIST_URL.replace('https:', 'http:')]), MO_FRONT_PAGE)).toBeNull();
    expect(
      listLink(
        frontPage(['DisplayCandidatesPlacement.aspx?ElectionCode=750006905']),
        MO_FRONT_PAGE,
      ),
    ).toBe(LIST_URL);
    expect(
      listLink(
        frontPage(['DisplayCandidatesPlacement.aspx?OfficeCode=1&ElectionCode=750006905']),
        MO_FRONT_PAGE,
      ),
    ).toBeNull();
  });

  it("fetch maps the fetch layer's refusals", async () => {
    const challenged = fakeFetcher({ html: '', pageResult: { kind: 'challenge', status: 403 } });
    await expect(
      fetchMoList(adapterContext(challenged.bucket, null), challenged.fetcher),
    ).rejects.toMatchObject({ reason: 'challenge' });
    const robots = fakeFetcher({
      html: '',
      pageResult: { kind: 'disallowed', reason: 'blocked_host' },
    });
    await expect(
      fetchMoList(adapterContext(robots.bucket, null), robots.fetcher),
    ).rejects.toMatchObject({ reason: 'disallowed' });
    const noLink = fakeFetcher({ html: frontPage([]) });
    await expect(
      fetchMoList(adapterContext(noLink.bucket, null), noLink.fetcher),
    ).rejects.toMatchObject({ reason: 'fetch_failed' });
    const failed = fakeFetcher({
      html: frontPage([LIST_URL]),
      download: { kind: 'error', status: 500, reason: 'http_status' },
    });
    const error: unknown = await fetchMoList(adapterContext(failed.bucket, null), failed.fetcher)
      .then(() => null)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
  });

  it("the adapter's fetch is fetchMoList's, with the run's fetcher by default", async () => {
    const run = async (go: (ctx: AdapterContext, fetcher: Fetcher) => Promise<unknown>) => {
      const fake = fakeFetcher({ html: frontPage([LIST_URL]) });
      expect(await go(adapterContext(fake.bucket, PREVIOUS), fake.fetcher)).toBeNull();
      return fake.calls.map((call) => [call.method, call.req.url]);
    };
    const direct = await run((ctx, fetcher) => fetchMoList(ctx, fetcher));
    expect(direct).toEqual([
      ['fetch', MO_FRONT_PAGE],
      ['download', LIST_URL],
    ]);
    expect(await run((ctx, fetcher) => createMoSos({ fetcher }).fetch(ctx))).toEqual(direct);
    expect(
      await run((ctx, fetcher) => moSos.fetch({ ...ctx, run: { ...ctx.run, fetcher } })),
    ).toEqual(direct);
  });
});
