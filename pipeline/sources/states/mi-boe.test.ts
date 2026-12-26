import { Readable } from 'node:stream';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import { contributorHasher } from '../../money/state/rows-individuals.ts';
import type { StateClassifier, StateWindow } from '../../money/state/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MI_DATASET_ID,
  MI_EXPORT_LIST_URL,
  MiFieldsChanged,
  MiSourceNotCleared,
  MiSourceRefused,
  makeMiBoeAdapter,
  miChamberOf,
  miDistrictOf,
  miExportFileUrl,
  miStatewideOfficeOf,
} from './mi-boe.ts';

// All candidate, committee, and donor names below are synthetic test fixtures.
const NOW = new Date('2026-12-25T12:00:00.000Z');

const CLEARED_SOURCE: SourceEntry = {
  id: MI_DATASET_ID,
  kind: 'dataset',
  name: 'Michigan Bureau of Elections campaign finance nightly exports',
  publisher: 'Michigan Bureau of Elections',
  url: MI_EXPORT_LIST_URL,
  terms_url: 'https://www.michigan.gov/sos/elections/disclosure/cfr',
  terms_read_on: '2026-12-24',
  basis: 'Public Michigan Bureau of Elections campaign finance export archives.',
  licence_spdx: null,
  attribution: 'Michigan Bureau of Elections',
  robots_checked_on: '2026-12-24',
  ci_status: 'unknown',
  state: 'MI',
  forbidden: false,
  hosts: ['mi-boe.entellitrak.com'],
  fetch_class: 'dataset',
  cadence: 'daily',
  notes: '',
  results_host: false,
  election_night_reads: false,
  mode: 'http',
};

/** Builds a valid single-entry deflated ZIP archive in memory for streaming tests. */
function zipOf(fileName: string, content: Buffer): Buffer {
  const nameBuf = Buffer.from(fileName, 'utf8');
  const compressed = deflateRawSync(content);
  const local = Buffer.alloc(30 + nameBuf.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  nameBuf.copy(local, 30);

  const central = Buffer.alloc(46 + nameBuf.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  nameBuf.copy(central, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(local.length + compressed.length, 16);

  return Buffer.concat([local, compressed, central, eocd]);
}

function makeClassifier(): StateClassifier {
  const hash = contributorHasher();
  return {
    classify(text) {
      if (text.kind === 'individual' && text.occupation?.toLowerCase().includes('engineer')) {
        return { code: 'engineering', method: 'rule' };
      }
      if (text.kind === 'organisation' && text.name.toLowerCase().includes('auto')) {
        return { code: 'automotive', method: 'rule' };
      }
      return { code: null, method: null };
    },
    hash,
  };
}

function makeFetcher(
  handler: (
    req: FetchRequest,
  ) => Buffer | { kind: 'challenge' } | { kind: 'disallowed'; reason: string },
): { fetcher: Fetcher; calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const fetcher: Fetcher = {
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      calls.push(req);
      const reply = handler(req);
      if (!Buffer.isBuffer(reply)) {
        return reply as StreamResult;
      }
      const outcome = await consume(Readable.from([reply]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: reply.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: reply.length,
        aborted: outcome === 'abort',
      };
    },
  };
  return { fetcher, calls };
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

describe('mi-boe office classification', () => {
  it('classifies Michigan legislative chambers, districts, and statewide offices', () => {
    expect(miChamberOf('State Representative')).toBe('house');
    expect(miChamberOf('State Senator')).toBe('senate');
    expect(miDistrictOf('045')).toBe('45');
    expect(miDistrictOf('12th District')).toBe('12');
    expect(miStatewideOfficeOf('Governor')).toBe('governor');
    expect(miStatewideOfficeOf('Michigan Attorney General')).toBe('attorney-general');
  });
});

describe('mi-boe adapter', () => {
  const window2026: StateWindow = {
    rule: 'two_year_dated',
    cycle: 2026,
    from: '2025-01-01',
    to: '2026-12-31',
    chamber: null,
    filerIds: ['500001', '500002', '500003'],
  };

  it('streams nightly ZIP TSV exports once, applies all money rules, and drops non-Candidate committees', async () => {
    const header = [
      'cfr_com_id',
      'com_type',
      'com_legal_name',
      'doc_seq_no',
      'doc_type_desc',
      'contribution_id',
      'received_date',
      'amount',
      'contribtype',
      'f_name',
      'l_name',
      'employer',
      'occupation',
      'zip',
      'can_office_sought',
      'can_district_sought',
      'description',
    ].join('\t');

    const tsv = [
      header,
      // Non-candidate PAC committee -> skipped
      '999999\tIndependent\tGreat Lakes PAC\t100\tQ1\tT0\t02/01/2026\t1000.00\tPAC\t\tMotor PAC\t\t\t\tState Representative\t045\t',
      // Filer 500001: original + amended doc_seq_no for same contribution_id
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t101\tQ1\tT1\t03/15/2026\t500.00\tPAC\t\tGreat Lakes Auto PAC\t\t\t\tState Representative\t045\t',
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\tQ1 Amended\tT1\t03/15/2026\t800.00\tPAC\t\tGreat Lakes Auto PAC\t\t\t\tState Representative\t045\t',
      // Filer 500001: in-kind org contribution -> kept
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\tQ1 Amended\tT2\t04/01/2026\t300.00\tBusiness\t\tPeninsula Print LLC\t\t\t\tState Representative\t045\tIn-Kind mailers',
      // Filer 500001: individual contribution -> hashed in memory, never exposes person name
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\tQ1 Amended\tT3\t04/10/2026\t150.00\tDirect\tPat\tSample\tNorth Auto\tEngineer\t48104\tState Representative\t045\t',
      // Filer 500001: loan -> dropped
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\tQ1 Amended\tT4\t04/12/2026\t2500.00\tLoan\tAda\tFixture\t\t\t\tState Representative\t045\tCandidate Loan',
      // Filer 500001: own-committee transfer -> dropped
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\tQ1 Amended\tT5\t04/15/2026\t1200.00\tPAC\t\tFriends of Fixture Committee\t\t\t\tState Representative\t045\t',
      // Filer 500001: future date -> dropped
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\tQ1 Amended\tT6\t02/01/2027\t100.00\tPAC\t\tFuture PAC\t\t\t\tState Representative\t045\t',
      // Filer 500002: negative org group -> emits no line
      '500002\tCandidate\tBo Example for Senate\t301\tQ1\tT7\t05/01/2026\t-250.00\tBusiness\t\tWolverine Media Corp\t\t\t\tState Senator\t012\tAdjustment',
      // Filer 500003: unreadable amount -> entire filer withheld in cycle
      '500003\tCandidate\tCy Test for Governor\t401\tQ1\tT8\t05/10/2026\t400.00\tPAC\t\tHuron Health PAC\t\t\t\tGovernor\t\t',
      '500003\tCandidate\tCy Test for Governor\t401\tQ1\tT9\t05/11/2026\tBAD_AMT\tPAC\t\tHuron Health PAC\t\t\t\tGovernor\t\t',
    ].join('\n');

    const expHeader = [
      'cfr_com_id',
      'com_type',
      'com_legal_name',
      'doc_seq_no',
      'exp_date',
      'amount',
      'f_name',
      'l_name',
      'exp_desc',
    ].join('\t');
    const expTsv = [
      expHeader,
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\t04/20/2026\t600.00\t\tLakeshore Signs LLC\tLawn signs',
      '500001\tCandidate\tCommittee to Elect Ada Fixture\t202\t04/21/2026\t200.00\tJane\tDoe\tField work',
    ].join('\n');

    const contribZip = zipOf('2026_mi_cfr_contributions.txt', Buffer.from(tsv, 'latin1'));
    const expZip = zipOf('2026_mi_cfr_expenditures.txt', Buffer.from(expTsv, 'latin1'));

    const catalog = [
      {
        transactiontype: 'Contributions',
        year: 2026,
        lastupdatedraw: '2026-12-24 03:19:00',
        download: 'contrib-2026',
      },
      {
        transactiontype: 'Expenditures',
        year: 2026,
        lastupdatedraw: '2026-12-24 03:19:00',
        download: 'exp-2026',
      },
    ];

    const { fetcher, calls } = makeFetcher((req) => {
      if (req.url === MI_EXPORT_LIST_URL) return Buffer.from(JSON.stringify(catalog), 'utf8');
      if (req.url === miExportFileUrl('contrib-2026')) return contribZip;
      if (req.url === miExportFileUrl('exp-2026')) return expZip;
      throw new Error(`unexpected URL ${req.url}`);
    });

    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW });
    const adapter = makeMiBoeAdapter({
      sources: () => Promise.resolve([CLEARED_SOURCE]),
      classifier: makeClassifier(),
    });
    adapter.planWindows?.([window2026]);

    const filers = await collect(adapter.filers(ctx));
    expect(filers).toEqual([
      {
        filerId: '500001',
        officeText: 'State Representative',
        district: '45',
        candidateName: 'Committee to Elect Ada Fixture',
        electionYear: null,
      },
      {
        filerId: '500002',
        officeText: 'State Senator',
        district: '12',
        candidateName: 'Bo Example for Senate',
        electionYear: null,
      },
      {
        filerId: '500003',
        officeText: 'Governor',
        district: null,
        candidateName: 'Cy Test for Governor',
        electionYear: null,
      },
    ]);

    const contribs = await collect(adapter.contributions(ctx, window2026));
    // Calling a second time reuses cached export (no duplicate ZIP download).
    await collect(adapter.contributions(ctx, window2026));
    expect(calls.filter((c) => c.url === miExportFileUrl('contrib-2026'))).toHaveLength(1);

    expect(contribs).toHaveLength(3);
    expect(contribs.find((r) => r.organisationName === 'Great Lakes Auto PAC')?.amountCents).toBe(
      80_000,
    );
    expect(contribs.find((r) => r.organisationName === 'Peninsula Print LLC')?.amountCents).toBe(
      30_000,
    );
    expect(contribs.find((r) => r.contributorClass === 'Individual')).toMatchObject({
      filerId: '500001',
      amountCents: 15_000,
      organisationName: null,
      industryKey: 'engineering',
      contributorsCapped: 1,
    });
    expect(JSON.stringify(contribs)).not.toContain('Sample');

    const exps = adapter.expenditures ? await collect(adapter.expenditures(ctx, window2026)) : [];
    expect(exps).toHaveLength(2);
    expect(exps[0]?.payeeName).toBe('Lakeshore Signs LLC');
    expect(exps[1]?.payeeName).toBeNull();

    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toEqual(
      expect.arrayContaining([
        { reason: 'not_candidate_committee', count: 1 },
        { reason: 'loan', count: 1 },
        { reason: 'transfer', count: 1 },
        { reason: 'future_date', count: 1 },
        { reason: 'negative_or_zero_group', count: 1 },
        { reason: 'row_unreadable', count: 1 },
        { reason: 'filer_withheld_unreadable', count: 1 },
      ]),
    );
  });

  it('rejects missing headers, challenge responses, and forbidden entries', async () => {
    const badZip = zipOf('bad.txt', Buffer.from('col1\tcol2\n1\t2\n', 'latin1'));
    const ctxBad = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeFetcher((req) =>
        req.url === MI_EXPORT_LIST_URL
          ? Buffer.from(
              JSON.stringify([
                {
                  transactiontype: 'Contributions',
                  year: 2026,
                  lastupdatedraw: '2026-12-24',
                  download: 'bad',
                },
              ]),
            )
          : badZip,
      ).fetcher,
      now: NOW,
    });
    const bad = makeMiBoeAdapter({ sources: () => Promise.resolve([CLEARED_SOURCE]) });
    await expect(collect(bad.filers(ctxBad))).rejects.toThrow(MiFieldsChanged);

    const ctxChallenge = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeFetcher(() => ({ kind: 'challenge' })).fetcher,
      now: NOW,
    });
    const challenged = makeMiBoeAdapter({ sources: () => Promise.resolve([CLEARED_SOURCE]) });
    await expect(collect(challenged.filers(ctxChallenge))).rejects.toThrow(MiSourceRefused);

    const forbidden = makeMiBoeAdapter({
      sources: () => Promise.resolve([{ ...CLEARED_SOURCE, forbidden: true }]),
    });
    await expect(collect(forbidden.filers(ctxBad))).rejects.toThrow(MiSourceNotCleared);
  });
});
