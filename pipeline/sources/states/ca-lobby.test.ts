import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { writeStateEditions } from '../../money/lobbying-state/editions.ts';
import { buildStateLobbyingRows, lobbyingYears } from '../../money/lobbying-state/run.ts';
import { StateLobbyingRowSchema, personalFields } from '../../money/lobbying-state/rows.ts';
import { fixtureReview, term } from '../../money/lobbying-state/testing.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type {
  LobbyCrossCheck,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
} from '../../money/lobbying-state/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { CA_CALACCESS_SOURCE_PAGE } from '../ca-calaccess.ts';
import {
  CA_LOBBY_CALACCESS,
  CA_LOBBY_FIELDS_CHANGED,
  caLobbyAmountText,
  caLobbyDate,
  createCaLobbyAdapter,
} from './ca-lobby.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'ca-lobby');
const NOW = new Date('2026-12-13T12:00:00.000Z');
const ZIP_URL = 'https://campaignfinance.cdn.sos.ca.gov/dbwebexport.zip';
const ZIP_KEY = 'datasets/ca-calaccess/2026-12-13/dbwebexport.zip';
const LAST_MODIFIED = 'Sun, 13 Dec 2026 10:06:08 GMT';
const ETAG = '"fixture-etag-1"';
const YEARS = [2024, 2025, 2026];
/** The made-up tables, among other members, in the order the export holds its entries. */
const MEMBERS = [
  'CVR2_LOBBY_DISCLOSURE_CD.TSV',
  'CVR_LOBBY_DISCLOSURE_CD.TSV',
  'LEXP_CD.TSV',
  'LOBBYIST_EMPLOYER1_CD.TSV',
  'LPAY_CD.TSV',
  'SMRY_CD.TSV',
  'TEXT_MEMO_CD.TSV',
] as const;
const MADE_UP = new Set([
  'CVR_LOBBY_DISCLOSURE_CD.TSV',
  'LEXP_CD.TSV',
  'LPAY_CD.TSV',
  'SMRY_CD.TSV',
]);

let sourcesCache: Promise<readonly SourceEntry[]> | null = null;
function sources(): Promise<readonly SourceEntry[]> {
  sourcesCache ??= loadSources();
  return sourcesCache;
}

async function zip(omit: readonly string[] = []): Promise<Buffer> {
  const entries = [{ name: 'CalAccess/', data: Buffer.alloc(0) }];
  for (const name of MEMBERS) {
    if (omit.includes(name)) continue;
    entries.push({
      name: `CalAccess/DATA/${name}`,
      data: MADE_UP.has(name)
        ? await readFile(join(DIR, `zz-${name}`))
        : Buffer.from('FIXTURE_ID\tFIXTURE_TEXT\r\n1\tFixture text\r\n'),
    });
  }
  return storedZip(entries);
}

type ZipFetcher = Fetcher & { readonly requests: FetchRequest[] };

/**
 * Downloads the zip into the bucket as the fetcher does, or answers 304 to a conditional request
 * naming `notModifiedSince`; `stream` serves the conditional request of `changed`.
 */
function zipFetcher(
  bucket: DataBucket,
  body: Buffer,
  opts: { lastModified?: string; notModifiedSince?: string; refuse?: boolean } = {},
): ZipFetcher {
  const requests: FetchRequest[] = [];
  const lastModified = opts.lastModified ?? LAST_MODIFIED;
  const notModified = (req: FetchRequest): boolean =>
    opts.notModifiedSince !== undefined && req.conditional?.lastModified === opts.notModifiedSince;
  return {
    requests,
    fetch: () => Promise.reject(new Error('the reader never uses fetch')),
    async download(req, key): Promise<FetchResult> {
      requests.push(req);
      if (opts.refuse === true) return { kind: 'challenge', status: 403 };
      if (notModified(req)) return { kind: 'not_modified', finalUrl: req.url };
      const written = await bucket.putBytes(key, body, 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/zip',
        etag: ETAG,
        lastModified,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: `cache/raw/${createHash('sha256').update(body).digest('hex')}.zip`,
      };
    },
    async stream(req, consume): Promise<StreamResult> {
      requests.push(req);
      if (opts.refuse === true) return { kind: 'challenge', status: 403 };
      if (notModified(req)) return { kind: 'not_modified', finalUrl: req.url };
      const done = await consume(Readable.from([body]), {
        status: 200,
        contentType: 'application/zip',
        etag: ETAG,
        lastModified,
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

async function setup(
  opts: { omit?: readonly string[]; refuse?: boolean; bucket?: DataBucket } = {},
) {
  const bucket = opts.bucket ?? createMemoryBucket({ now: () => NOW });
  const fetcher = zipFetcher(bucket, await zip(opts.omit), {
    ...(opts.refuse === undefined ? {} : { refuse: opts.refuse }),
  });
  return { bucket, fetcher, ctx: fixtureContext({ bucket, fetcher, now: NOW }) };
}

/** The adapter's second source; California's adapter always has one. */
function crossChecks(
  adapter: StateLobbyingAdapter,
  ctx: RunContext,
): AsyncIterable<LobbyCrossCheck> {
  if (adapter.crossCheck === undefined) throw new Error('the adapter has no cross-check');
  return adapter.crossCheck(ctx, YEARS);
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

describe('California lobbying reader', () => {
  it('employer years parse from the summary of each Form 635 report', async () => {
    const { fetcher, ctx, bucket } = await setup();
    const adapter = createCaLobbyAdapter({ sources });
    const rows = await all(adapter.employerYears(ctx, YEARS));
    expect(rows).toEqual([
      {
        // Two reports of one period: the later filing stands.
        employerId: '1900004',
        employerNameAsFiled: 'Fixture Employer 14',
        year: 2024,
        compensationCents: 1_000,
        expensesCents: 0,
        sourceUrl: CA_CALACCESS_SOURCE_PAGE,
      },
      {
        // Two quarters, the first at its latest amendment; the newest report's spelling.
        employerId: '1900001',
        employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
        year: 2025,
        compensationCents: 400_000,
        expensesCents: 25_000,
        sourceUrl: CA_CALACCESS_SOURCE_PAGE,
      },
      {
        employerId: 'C900002',
        employerNameAsFiled: 'Fixture Employer 12',
        year: 2026,
        compensationCents: 120_000,
        expensesCents: 30_000,
        sourceUrl: CA_CALACCESS_SOURCE_PAGE,
      },
    ]);
    expect(fetcher.requests).toEqual([{ url: ZIP_URL, class: 'dataset', maxBytes: 3_000_000_000 }]);
    // The day's copy is kept in the export's dataset edition, shared with the finance reader.
    expect(await bucket.head(ZIP_KEY)).not.toBeNull();
    const report = adapter.report();
    expect(report.datasets[CA_LOBBY_CALACCESS]).toEqual({
      edition: '2026-12-13T10:06:08.000Z',
      downloaded_on: '2026-12-13',
      source_url: ZIP_URL,
    });
    expect(report.rowsDropped).toEqual([
      { reason: 'individual_employer', count: 1 },
      { reason: 'malformed_line', count: 1 },
      { reason: 'no_beneficiary', count: 1 },
      { reason: 'period_unreadable', count: 1 },
      { reason: 'superseded_filing', count: 1 },
      { reason: 'unparsable_amount', count: 1 },
    ]);
  });

  it('the cross-check sums Part III by filer and year', async () => {
    const { ctx } = await setup();
    const adapter = createCaLobbyAdapter({ sources });
    expect(await all(crossChecks(adapter, ctx))).toEqual([
      // In-house 1,000 + firms 1,500 + 1,000 + activity 150.50 + other 99.50, then 500.
      { employerId: '1900001', year: 2025, totalCents: 425_000 },
      // The firms itemized come to 1,000 where the summary says 1,200.
      { employerId: 'C900002', year: 2026, totalCents: 130_000 },
    ]);
    // Filer 1900004's report has no in-house total in Part III: no second figure.
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: 'cross_check_incomplete',
      count: 1,
    });
  });

  it('official records parse with the filed position and amount', async () => {
    const { ctx, fetcher } = await setup();
    const adapter = createCaLobbyAdapter({ sources });
    await all(adapter.employerYears(ctx, YEARS));
    const records = await all(adapter.officialRecords(ctx, YEARS));
    // The export is read once for every part.
    expect(fetcher.requests).toHaveLength(1);
    expect(records).toEqual<LobbyOfficialRecord[]>([
      {
        recordId: '900001-1',
        kind: 'official_benefit',
        employerId: '1900001',
        employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
        officialNameAsFiled: 'Fixture Member 1',
        roleText: 'Assemblymember',
        year: 2025,
        amountText: '$75.25',
        benefitKind: 'other',
        sourceUrl: CA_CALACCESS_SOURCE_PAGE,
      },
      {
        recordId: '900001-1.2',
        kind: 'official_benefit',
        employerId: '1900001',
        employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
        officialNameAsFiled: 'Fixture Member 2',
        roleText: 'Senator',
        year: 2025,
        amountText: '$75.30',
        benefitKind: 'other',
        sourceUrl: CA_CALACCESS_SOURCE_PAGE,
      },
      {
        recordId: '900003-2.1',
        kind: 'official_benefit',
        employerId: 'C900002',
        employerNameAsFiled: 'Fixture Employer 12',
        officialNameAsFiled: 'Fixture Member 3',
        roleText: 'Legislative Aide, Asm. Fixture Member 4',
        year: 2026,
        amountText: 'See attachment',
        benefitKind: 'other',
        sourceUrl: CA_CALACCESS_SOURCE_PAGE,
      },
    ]);
  });

  it('no lobbyist, firm or address value appears in the read', async () => {
    const { ctx } = await setup();
    const adapter = createCaLobbyAdapter({ sources });
    const read = JSON.stringify([
      await all(adapter.employerYears(ctx, YEARS)),
      await all(crossChecks(adapter, ctx)),
      await all(adapter.officialRecords(ctx, YEARS)),
      adapter.report(),
    ]);
    for (const value of [
      'Testville',
      '99999-9999',
      '0000000000',
      // A lobbying firm and a payee.
      'Fixture Employer 13',
      'Fixture Employer 17',
      'Fixture lunch',
      'Fixture Officer',
      'Fixture bills',
      // A superseded amendment's beneficiary, and one on a lobbying firm's report.
      'Member 5',
      'Member 6',
    ]) {
      expect(read).not.toContain(value);
    }
    // The lobbyists, the individual filer, the signer and the preparer are Members 91 to 97.
    expect(read).not.toMatch(/Member 9\d/i);
  });

  it('a changed field list fails with ca_lobby_fields_changed', async () => {
    const registered = await sources();
    const changed = registered.map((source) =>
      source.id === CA_LOBBY_CALACCESS
        ? {
            ...source,
            files: (source.files ?? []).map((file) =>
              file.name === 'CalAccess/DATA/LEXP_CD.TSV'
                ? {
                    ...file,
                    columns: file.columns.map((c) => (c === 'BENE_POSIT' ? 'BENE_TITLE' : c)),
                  }
                : file,
            ),
          }
        : source,
    );
    const { ctx } = await setup();
    const failure = await all(
      createCaLobbyAdapter({ sources: () => Promise.resolve(changed) }).employerYears(ctx, YEARS),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LobbyDatasetError);
    expect((failure as LobbyDatasetError).reason).toBe(CA_LOBBY_FIELDS_CHANGED);
    expect((failure as LobbyDatasetError).dataset).toBe(CA_LOBBY_CALACCESS);
  });

  it('an export without one of the tables read fails with ca_lobby_fields_changed', async () => {
    const { ctx } = await setup({ omit: ['SMRY_CD.TSV'] });
    const failure = await all(createCaLobbyAdapter({ sources }).officialRecords(ctx, YEARS)).catch(
      (error: unknown) => error,
    );
    expect((failure as LobbyDatasetError).reason).toBe(CA_LOBBY_FIELDS_CHANGED);
  });

  it('a refused host fails the dataset as refused and stores nothing', async () => {
    const { ctx, bucket } = await setup({ refuse: true });
    const failure = await all(createCaLobbyAdapter({ sources }).employerYears(ctx, YEARS)).catch(
      (error: unknown) => error,
    );
    expect((failure as LobbyDatasetError).reason).toBe('refused');
    expect(await bucket.head(ZIP_KEY)).toBeNull();
  });

  it('a later run of the day reads the stored copy after a 304', async () => {
    const first = await setup();
    await all(createCaLobbyAdapter({ sources }).employerYears(first.ctx, YEARS));
    const fetcher = zipFetcher(first.bucket, Buffer.alloc(0), { notModifiedSince: LAST_MODIFIED });
    const ctx = fixtureContext({ bucket: first.bucket, fetcher, now: NOW });
    const adapter = createCaLobbyAdapter({ sources });
    expect(await all(adapter.employerYears(ctx, YEARS))).toHaveLength(3);
    expect(fetcher.requests[0]?.conditional).toEqual({
      etag: ETAG,
      lastModified: LAST_MODIFIED,
    });
    expect(adapter.report().datasets[CA_LOBBY_CALACCESS]?.edition).toBe('2026-12-13T10:06:08.000Z');
  });

  it('changed asks with the stored Last-Modified and reads a 304 as unchanged', async () => {
    const body = await zip();
    const noneBucket = createMemoryBucket();
    const none = zipFetcher(noneBucket, body);
    // A state with no stored editions is changed, and nothing is asked.
    expect(
      await createCaLobbyAdapter({ sources }).changed(
        fixtureContext({ bucket: noneBucket, fetcher: none, now: NOW }),
      ),
    ).toBe(true);
    expect(none.requests).toHaveLength(0);

    const sameBucket = createMemoryBucket();
    const same = zipFetcher(sameBucket, body, { notModifiedSince: LAST_MODIFIED });
    const ctx = fixtureContext({ bucket: sameBucket, fetcher: same, now: NOW });
    await writeStateEditions(ctx, 'CA', { [CA_LOBBY_CALACCESS]: '2026-12-13T10:06:08.000Z' });
    expect(await createCaLobbyAdapter({ sources }).changed(ctx)).toBe(false);
    expect(same.requests[0]).toMatchObject({
      url: ZIP_URL,
      conditional: { etag: null, lastModified: LAST_MODIFIED },
    });

    const laterBucket = createMemoryBucket();
    const newer = zipFetcher(laterBucket, body, { lastModified: 'Mon, 14 Dec 2026 10:05:51 GMT' });
    const later = fixtureContext({ bucket: laterBucket, fetcher: newer, now: NOW });
    await writeStateEditions(later, 'CA', { [CA_LOBBY_CALACCESS]: '2026-12-13T10:06:08.000Z' });
    expect(await createCaLobbyAdapter({ sources }).changed(later)).toBe(true);
  });

  it('dates and amounts read as filed', () => {
    expect(caLobbyDate('4/1/2025 12:00:00 AM')).toBe('2025-04-01');
    expect(caLobbyDate('12/31/2026')).toBe('2026-12-31');
    expect(caLobbyDate('2/30/2025 12:00:00 AM')).toBeNull();
    expect(caLobbyDate('')).toBeNull();
    expect(caLobbyAmountText('75.25')).toBe('$75.25');
    expect(caLobbyAmountText('75.3')).toBe('$75.30');
    expect(caLobbyAmountText('41')).toBe('$41');
    expect(caLobbyAmountText(' See  attachment ')).toBe('See attachment');
    expect(caLobbyAmountText('')).toBeNull();
  });

  it('what it reads builds rows through the run under a reviewed table', async () => {
    const { ctx } = await setup();
    const adapter = createCaLobbyAdapter({ sources });
    const built = buildStateLobbyingRows({
      state: 'CA',
      review: fixtureReview({
        state: 'CA',
        employers: [
          {
            key: 'lobby-employer:CA:fixture-employer-11',
            display_name: 'Fixture Employer Eleven',
            spellings: ['Fixture Employer 11 Inc'],
            kind: 'organisation',
            entity: null,
          },
          {
            key: 'lobby-employer:CA:fixture-coalition-12',
            display_name: 'Fixture Coalition Twelve',
            spellings: ['Fixture Employer 12'],
            kind: 'organisation',
            entity: null,
          },
        ],
        officials: [
          {
            person_key: 'openstates:zz-member-1',
            filed_names: ['Fixture Member 1'],
            role_text: 'Assemblymember',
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
      crossChecks: await all(crossChecks(adapter, ctx)),
      checkedAt: NOW.toISOString(),
    });
    expect(
      built.rows.map((row) => [
        row.source_key,
        row.cross_check,
        row.cross_check_cents,
        row.amount_cents,
      ]),
    ).toEqual([
      [`lobby:CA:${CA_LOBBY_CALACCESS}:1900001-2025`, 'agrees', 425_000, null],
      [`lobby:CA:${CA_LOBBY_CALACCESS}:900001-1`, 'single_source', null, 7_525],
      [`lobby:CA:${CA_LOBBY_CALACCESS}:900001-1.2`, 'single_source', null, 7_530],
      [`lobby:CA:${CA_LOBBY_CALACCESS}:C900002-2026`, 'conflict', 130_000, null],
    ]);
    expect(built.conflicts).toEqual([
      {
        source_key: `lobby:CA:${CA_LOBBY_CALACCESS}:C900002-2026`,
        total_cents: 150_000,
        cross_check_cents: 130_000,
      },
    ]);
    // Filer 1900004 is not reviewed; Fixture Member 3 matches no reviewed official.
    expect(built.dropped.get('unreviewed_employer')).toBe(1);
    expect(built.dropped.get('official_unmatched')).toBe(1);
    for (const row of built.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(personalFields(row)).toEqual([]);
    }
  });
});

describe('California lobbying from 2018', () => {
  /** The export with its cover table passed through `edit`. */
  async function editedSetup(edit: (covers: string) => string) {
    const entries = [{ name: 'CalAccess/', data: Buffer.alloc(0) }];
    for (const name of MEMBERS) {
      const data = MADE_UP.has(name)
        ? await readFile(join(DIR, `zz-${name}`))
        : Buffer.from('FIXTURE_ID\tFIXTURE_TEXT\r\n1\tFixture text\r\n');
      entries.push({
        name: `CalAccess/DATA/${name}`,
        data:
          name === 'CVR_LOBBY_DISCLOSURE_CD.TSV' ? Buffer.from(edit(data.toString('utf8'))) : data,
      });
    }
    const bucket = createMemoryBucket({ now: () => NOW });
    const fetcher = zipFetcher(bucket, storedZip(entries));
    return { fetcher, ctx: fixtureContext({ bucket, fetcher, now: NOW }) };
  }

  it('the older years come from the same export: a 2021 report is read with the years from 2018, a 2017 one is not', async () => {
    const years = lobbyingYears('2026-12-14');
    const kept = await editedSetup((covers) => covers);
    const rows = await all(createCaLobbyAdapter({ sources }).employerYears(kept.ctx, years));
    // Fixture Employer 15's 2021 quarter, outside the old three-year window.
    expect(rows.map((row) => [row.employerId, row.year])).toEqual([
      ['1900005', 2021],
      ['1900004', 2024],
      ['1900001', 2025],
      ['C900002', 2026],
    ]);
    expect(kept.fetcher.requests).toHaveLength(1);

    const moved = await editedSetup((covers) =>
      covers
        .replaceAll('1/1/2021 12:00:00 AM', '1/1/2017 12:00:00 AM')
        .replaceAll('3/31/2021 12:00:00 AM', '3/31/2017 12:00:00 AM'),
    );
    const without = await all(createCaLobbyAdapter({ sources }).employerYears(moved.ctx, years));
    expect(without.map((row) => row.employerId)).toEqual(['1900004', '1900001', 'C900002']);
  });
});
