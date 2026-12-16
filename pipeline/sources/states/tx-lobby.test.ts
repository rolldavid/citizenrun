import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { writeStateEditions } from '../../money/lobbying-state/editions.ts';
import { buildStateLobbyingRows, lobbyingYears } from '../../money/lobbying-state/run.ts';
import { StateLobbyingRowSchema, personalFields } from '../../money/lobbying-state/rows.ts';
import { fixtureReview, term } from '../../money/lobbying-state/testing.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type { LobbyOfficialRecord } from '../../money/lobbying-state/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_LOBBY_ACTIVITIES,
  TX_LOBBY_FIELDS_CHANGED,
  createTxLobbyAdapter,
  txAmountText,
} from './tx-lobby.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'tx-lobby');
const NOW = new Date('2026-12-13T12:00:00.000Z');
const ZIP_URL = 'https://prd.tecprd.ethicsefile.com/public/lobby/public/TEC_LA_CSV.zip';
const LAST_MODIFIED = 'Sun, 13 Dec 2026 06:40:34 GMT';
const YEARS = [2024, 2025, 2026];
/** The made-up files, in the order the Commission's zip holds its entries. */
const ENTRIES = [
  'LaEvnt.csv',
  'LaTran.csv',
  'LaCvr.csv',
  'LaEnt.csv',
  'LaSub.csv',
  'LaGift.csv',
  'LaAwrd.csv',
  'LaFood.csv',
] as const;

let sourcesCache: Promise<readonly SourceEntry[]> | null = null;
function sources(): Promise<readonly SourceEntry[]> {
  sourcesCache ??= loadSources();
  return sourcesCache;
}

async function zip(omit: readonly string[] = []): Promise<Buffer> {
  const entries = [{ name: 'LobbyLAR-ReadMe.txt', data: Buffer.from('Fixture record layouts\n') }];
  for (const name of ENTRIES) {
    if (omit.includes(name)) continue;
    entries.push({ name, data: await readFile(join(DIR, `zz-${name}`)) });
  }
  return storedZip(entries);
}

type ZipFetcher = Fetcher & { readonly requests: FetchRequest[] };

/** Answers the zip, or 304 to a conditional request naming `notModifiedSince`. */
function zipFetcher(
  body: Buffer,
  opts: { lastModified?: string | null; notModifiedSince?: string; refuse?: boolean } = {},
): ZipFetcher {
  const requests: FetchRequest[] = [];
  return {
    requests,
    fetch: () => Promise.reject(new Error('the reader never uses fetch')),
    download: () => Promise.reject(new Error('the reader never downloads')),
    async stream(req, consume): Promise<StreamResult> {
      requests.push(req);
      if (opts.refuse === true) return { kind: 'challenge', status: 403 };
      if (
        opts.notModifiedSince !== undefined &&
        req.conditional?.lastModified === opts.notModifiedSince
      ) {
        return { kind: 'not_modified', finalUrl: req.url };
      }
      const done = await consume(Readable.from([body]), {
        status: 200,
        contentType: 'application/zip',
        etag: null,
        lastModified: opts.lastModified === undefined ? LAST_MODIFIED : opts.lastModified,
        contentRange: null,
        contentLength: body.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: body.byteLength,
        aborted: done === 'abort',
      };
    },
  };
}

function contextOf(fetcher: Fetcher) {
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW });
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

describe('Texas lobbying reader', () => {
  it('employer years parse from the reports of entity registrants', async () => {
    const fetcher = zipFetcher(await zip());
    const adapter = createTxLobbyAdapter({ sources });
    const rows = await all(adapter.employerYears(contextOf(fetcher), YEARS));
    expect(rows).toEqual([
      {
        employerId: '00900001',
        // The newest report's spelling; its two reports' expenditure totals summed.
        employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
        year: 2025,
        compensationCents: null,
        expensesCents: 17_050,
        sourceUrl: ZIP_URL,
      },
      {
        employerId: '00900002',
        employerNameAsFiled: 'Fixture Employer 12',
        year: 2026,
        compensationCents: null,
        expensesCents: null,
        sourceUrl: ZIP_URL,
      },
    ]);
    expect(fetcher.requests).toEqual([
      { url: ZIP_URL, class: 'dataset', state: 'TX', maxBytes: 200_000_000 },
    ]);
    const report = adapter.report();
    expect(report.datasets[TX_LOBBY_ACTIVITIES]).toEqual({
      edition: '2026-12-13T06:40:34.000Z',
      downloaded_on: '2026-12-13',
      source_url: ZIP_URL,
    });
    expect(report.rowsDropped).toEqual([
      { reason: 'individual_filer', count: 1 },
      { reason: 'recipient_not_individual', count: 1 },
    ]);
  });

  it('official records parse with the filed title, amount and kind', async () => {
    const fetcher = zipFetcher(await zip());
    const adapter = createTxLobbyAdapter({ sources });
    const ctx = contextOf(fetcher);
    await all(adapter.employerYears(ctx, YEARS));
    const records = await all(adapter.officialRecords(ctx, YEARS));
    // The zip is read once for both kinds.
    expect(fetcher.requests).toHaveLength(1);
    expect(records.map((r) => r.recordId)).toEqual([
      'travel-800001',
      'gift-700020',
      'food-700001',
      'food-700002',
    ]);
    expect(records[2]).toEqual<LobbyOfficialRecord>({
      recordId: 'food-700001',
      kind: 'official_benefit',
      employerId: '00900001',
      employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
      officialNameAsFiled: 'Fixture Member 1',
      roleText: 'REPRESENTATIVE',
      year: 2025,
      amountText: '$100.00 to $149.99',
      benefitKind: 'entertainment',
      sourceUrl: ZIP_URL,
    });
    expect(records[3]).toMatchObject({ roleText: 'SENATOR', amountText: '$64.25' });
    expect(records[0]).toMatchObject({
      employerId: '00900002',
      roleText: null,
      amountText: null,
      benefitKind: 'travel',
      year: 2026,
    });
    expect(records[1]).toMatchObject({ benefitKind: 'gift', amountText: '$0.00 to $99.99' });
    // A benefit on an individual lobbyist's report has no employer on the file.
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: 'benefit_individual_filer',
      count: 1,
    });
  });

  it('no lobbyist, firm or address value appears in the read', async () => {
    const adapter = createTxLobbyAdapter({ sources });
    const ctx = contextOf(zipFetcher(await zip()));
    const read = JSON.stringify([
      await all(adapter.employerYears(ctx, YEARS)),
      await all(adapter.officialRecords(ctx, YEARS)),
      adapter.report(),
    ]);
    for (const value of [
      'Testville',
      '00000',
      '123 Fixture St',
      'Fixture Grill',
      'Fixture Hotel',
      'Fixture Org',
      'Fixture memo',
      'Fixture visit',
      'Fixture book',
      'Member 5',
    ]) {
      expect(read).not.toContain(value);
    }
    // The lobbyists of the made-up files are Fixture Member 91, 98 and 99.
    expect(read).not.toMatch(/Member 9\d/i);
  });

  it('a changed field list fails with tx_lobby_fields_changed', async () => {
    const registered = await sources();
    const changed = registered.map((source) =>
      source.id === TX_LOBBY_ACTIVITIES
        ? {
            ...source,
            files: (source.files ?? []).map((file) =>
              file.name === 'LaFood.csv'
                ? {
                    ...file,
                    columns: file.columns.map((c) =>
                      c === 'recipientNameLast' ? 'recipientSurname' : c,
                    ),
                  }
                : file,
            ),
          }
        : source,
    );
    const failure = await all(
      createTxLobbyAdapter({ sources: () => Promise.resolve(changed) }).employerYears(
        contextOf(zipFetcher(await zip())),
        YEARS,
      ),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LobbyDatasetError);
    expect((failure as LobbyDatasetError).reason).toBe(TX_LOBBY_FIELDS_CHANGED);
    expect((failure as LobbyDatasetError).dataset).toBe(TX_LOBBY_ACTIVITIES);
  });

  it('a zip without one of the files read fails with tx_lobby_fields_changed', async () => {
    const failure = await all(
      createTxLobbyAdapter({ sources }).officialRecords(
        contextOf(zipFetcher(await zip(['LaAwrd.csv']))),
        YEARS,
      ),
    ).catch((error: unknown) => error);
    expect((failure as LobbyDatasetError).reason).toBe(TX_LOBBY_FIELDS_CHANGED);
  });

  it('a refused host fails the dataset as refused', async () => {
    const failure = await all(
      createTxLobbyAdapter({ sources }).employerYears(
        contextOf(zipFetcher(await zip(), { refuse: true })),
        YEARS,
      ),
    ).catch((error: unknown) => error);
    expect((failure as LobbyDatasetError).reason).toBe('refused');
  });

  it('changed asks with the stored Last-Modified and reads a 304 as unchanged', async () => {
    const body = await zip();
    const none = zipFetcher(body);
    // A state with no stored editions is changed, and nothing is asked.
    expect(await createTxLobbyAdapter({ sources }).changed(contextOf(none))).toBe(true);
    expect(none.requests).toHaveLength(0);

    const same = zipFetcher(body, { notModifiedSince: LAST_MODIFIED });
    const ctx = contextOf(same);
    await writeStateEditions(ctx, 'TX', { [TX_LOBBY_ACTIVITIES]: '2026-12-13T06:40:34.000Z' });
    expect(await createTxLobbyAdapter({ sources }).changed(ctx)).toBe(false);
    expect(same.requests[0]?.conditional).toEqual({ etag: null, lastModified: LAST_MODIFIED });

    const newer = zipFetcher(body, { lastModified: 'Mon, 14 Dec 2026 06:40:51 GMT' });
    const later = contextOf(newer);
    await writeStateEditions(later, 'TX', { [TX_LOBBY_ACTIVITIES]: '2026-12-13T06:40:34.000Z' });
    expect(await createTxLobbyAdapter({ sources }).changed(later)).toBe(true);
  });

  it('a file without Last-Modified is dated by its hash', async () => {
    const adapter = createTxLobbyAdapter({ sources });
    await all(
      adapter.employerYears(contextOf(zipFetcher(await zip(), { lastModified: null })), YEARS),
    );
    expect(adapter.report().datasets[TX_LOBBY_ACTIVITIES]?.edition).toMatch(
      /^sha256:[0-9a-f]{64}$/,
    );
  });

  it('an amount reads as filed: the exact figure or the range chosen', () => {
    expect(txAmountText({ activityExactAmount: '12.00' })).toBe('$12.00');
    expect(txAmountText({ activityAmountRangeLow: '5.00', activityAmountRangeHigh: '5.00' })).toBe(
      '$5.00',
    );
    expect(
      txAmountText({ activityAmountRangeLow: '450.00', activityAmountRangeHigh: '499.99' }),
    ).toBe('$450.00 to $499.99');
    expect(txAmountText({})).toBeNull();
  });

  it('what it reads builds rows through the run under a reviewed table', async () => {
    const adapter = createTxLobbyAdapter({ sources });
    const ctx = contextOf(zipFetcher(await zip()));
    const built = buildStateLobbyingRows({
      state: 'TX',
      review: fixtureReview({
        state: 'TX',
        employers: [
          {
            key: 'lobby-employer:TX:fixture-employer-1',
            display_name: 'Fixture Employer One',
            spellings: ['Fixture Employer 11 Inc'],
            kind: 'organisation',
            entity: null,
          },
        ],
        officials: [
          {
            person_key: 'openstates:zz-member-1',
            filed_names: ['Fixture Member 1'],
            role_text: null,
          },
          {
            person_key: 'openstates:zz-member-2',
            filed_names: ['Fixture Member 2'],
            role_text: null,
          },
        ],
        not_organisation: [],
      }),
      people: {
        terms: [
          term({ personKey: 'openstates:zz-member-1' }),
          term({ personKey: 'openstates:zz-member-2', officeTypeId: 'state-senate' }),
        ],
        missing: [],
      },
      keyDatasets: adapter.keyDatasets,
      employerYears: await all(adapter.employerYears(ctx, YEARS)),
      officials: await all(adapter.officialRecords(ctx, YEARS)),
      crossChecks: null,
      checkedAt: NOW.toISOString(),
    });
    expect(built.rows.map((row) => [row.source_key, row.amount_cents, row.expenses_cents])).toEqual(
      [
        [`lobby:TX:${TX_LOBBY_ACTIVITIES}:00900001-2025`, null, 17_050],
        [`lobby:TX:${TX_LOBBY_ACTIVITIES}:food-700001`, null, null],
        [`lobby:TX:${TX_LOBBY_ACTIVITIES}:food-700002`, 6425, null],
      ],
    );
    for (const row of built.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(personalFields(row)).toEqual([]);
      expect(row.cross_check).toBe('single_source');
    }
  });
});

describe('Texas lobbying from 2018', () => {
  it('the older years come from the same zip: a 2019 report is read with the years from 2018, a 2017 one is not', async () => {
    const years = lobbyingYears('2026-12-14');
    // The made-up covers, one of Fixture Employer 11's reports moved to 2017.
    const covers = (await readFile(join(DIR, 'zz-LaCvr.csv'), 'utf8')).replace(
      'LOBBYACTMAR,900002,2025,',
      'LOBBYACTMAR,900002,2017,',
    );
    const entries = [];
    for (const name of ENTRIES) {
      entries.push({
        name,
        data: name === 'LaCvr.csv' ? Buffer.from(covers) : await readFile(join(DIR, `zz-${name}`)),
      });
    }
    const fetcher = zipFetcher(storedZip(entries));
    const adapter = createTxLobbyAdapter({ sources });
    const rows = await all(adapter.employerYears(contextOf(fetcher), years));
    expect(rows.map((row) => [row.employerId, row.year, row.expensesCents])).toEqual([
      // Fixture Employer 14's 2019 report, outside the old three-year window.
      ['00900004', 2019, 900],
      // Fixture Employer 11's 2025 total (17,050 with both reports) without the report moved
      // to 2017, and no 2017 employer year.
      ['00900001', 2025, 12_050],
      ['00900002', 2026, null],
    ]);
    // One download of the zip serves every year.
    expect(fetcher.requests).toHaveLength(1);
  });
});
