import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { StateWindow } from '../../money/state/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CaLaethicsFieldsChanged,
  LAC_CF,
  LAC_CF_DATASET,
  LAC_EXP,
  LAC_EXP_COLUMNS,
  LAC_EXP_DATASET,
  LAC_EXP_METADATA,
  LAC_EXP_NEVER_READ,
  LAC_METADATA,
  LAC_STMTS,
  LAC_STMTS_DATASET,
  LAC_STMTS_METADATA,
  LAC_STMT_COLUMNS,
  SOURCE_IDS,
  classifyLaExpenditureType,
  createCaLaethicsAdapter,
  parseExpenditureSumRows,
  parseStatementRows,
} from './ca-laethics.ts';

const NOW = new Date('2027-01-02T12:00:00.000Z');
const TODAY = '2027-01-02';

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

function makeFetcher(
  routes: Readonly<Record<string, { body: string; lastModified?: string }>>,
): Fetcher & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch: () => Promise.reject(new Error('stream only')),
    download: () => Promise.reject(new Error('stream only')),
    async stream(req, onBody) {
      urls.push(req.url);
      const key = Object.keys(routes).find((prefix) => req.url.startsWith(prefix));
      const matched = key === undefined ? undefined : routes[key];
      if (matched === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const stream = Readable.from([Buffer.from(matched.body, 'utf8')]);
      await onBody(stream, {
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: matched.lastModified ?? 'Sat, 02 Jan 2027 12:00:00 GMT',
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: matched.lastModified ?? 'Sat, 02 Jan 2027 12:00:00 GMT',
        bytes: Buffer.byteLength(matched.body, 'utf8'),
      };
    },
  };
}

function metaBody(fields: readonly string[]): string {
  return JSON.stringify({ columns: fields.map((fieldName) => ({ fieldName })) });
}

describe('ca-laethics expenditures (5mrt-4zhe) and filed statements (br3a-db9a)', () => {
  it('registers all three datasets in data/sources.yaml with every queried column present and zero PII selected', async () => {
    expect([...SOURCE_IDS]).toEqual([LAC_CF_DATASET, LAC_EXP_DATASET, LAC_STMTS_DATASET]);
    const sources = await loadSources();
    const expFields = new Set(sources.find((s) => s.id === LAC_EXP_DATASET)?.fields ?? []);
    const stmtFields = new Set(sources.find((s) => s.id === LAC_STMTS_DATASET)?.fields ?? []);
    expect(expFields.size).toBeGreaterThan(0);
    expect(stmtFields.size).toBeGreaterThan(0);
    for (const col of LAC_EXP_COLUMNS) {
      expect(expFields.has(col), col).toBe(true);
    }
    for (const forbidden of LAC_EXP_NEVER_READ) {
      expect(LAC_EXP_COLUMNS).not.toContain(forbidden);
    }
    for (const col of LAC_STMT_COLUMNS) {
      expect(stmtFields.has(col), col).toBe(true);
    }
  });

  it('classifies Form 460 expenditure types and aggregates Schedule E + G totals per statement', () => {
    expect(classifyLaExpenditureType('Payment Made [Form 460, Schedule E]')).toEqual({
      kind: 'expenditure',
    });
    expect(
      classifyLaExpenditureType(
        'Payment by Agent or Independent Contractor [Form 460, Schedule G]',
      ),
    ).toEqual({ kind: 'expenditure' });
    expect(classifyLaExpenditureType('Debt Incurred [Form 460, Schedule F]')).toEqual({
      kind: 'drop',
      reason: 'debt_incurred',
    });
    expect(classifyLaExpenditureType('Loan Made [Form 460, Schedule H]')).toEqual({
      kind: 'drop',
      reason: 'loan_made',
    });
    expect(
      classifyLaExpenditureType('Contributions to Other Committee [Form 460, Schedule D]'),
    ).toEqual({ kind: 'drop', reason: 'contribution_other_committee' });

    const filerOf = (cmtId: string) => (cmtId === '1440001' ? '1440001-2026' : null);
    const parsed = parseExpenditureSumRows(
      [
        {
          cmt_id: '1440001',
          per_beg_date: '2026-01-01T00:00:00.000',
          per_end_date: '2026-04-18T00:00:00.000',
          exp_type: 'Payment Made [Form 460, Schedule E]',
          positive: true,
          amount_sum: '12500.50',
          row_count: '12',
        },
        {
          cmt_id: '1440001',
          per_beg_date: '2026-01-01T00:00:00.000',
          per_end_date: '2026-04-18T00:00:00.000',
          exp_type: 'Payment by Agent or Independent Contractor [Form 460, Schedule G]',
          positive: true,
          amount_sum: '3000.00',
          row_count: '3',
        },
        {
          cmt_id: '1440001',
          per_beg_date: '2026-01-01T00:00:00.000',
          per_end_date: '2026-04-18T00:00:00.000',
          exp_type: 'Debt Incurred [Form 460, Schedule F]',
          positive: true,
          amount_sum: '900.00',
          row_count: '2',
        },
        {
          cmt_id: '1440001',
          per_beg_date: '2026-01-01T00:00:00.000',
          per_end_date: '2026-04-18T00:00:00.000',
          exp_type: 'Payment Made [Form 460, Schedule E]',
          positive: false,
          amount_sum: '-150.00',
          row_count: '1',
        },
      ],
      filerOf,
    );
    expect(parsed.totals).toEqual([
      {
        filerId: '1440001-2026',
        reportId: '1440001-20260418',
        periodTo: '2026-04-18',
        totalCents: 1_550_050,
      },
    ]);
    expect(parsed.dropped).toEqual({ debt_incurred: 2, exp_refund: 1 });
  });

  it('parses Candidate statements from br3a-db9a and ignores non-candidate committees', () => {
    const filerOf = (cmtId: string, year: number) =>
      cmtId === '1440001' && year === 2026 ? '1440001-2026' : null;
    const parsed = parseStatementRows(
      [
        {
          cmt_id: '1440001',
          cmt_type_desc: 'Candidate',
          filing_type_desc: '1st Pre-Election',
          period_from_date: '2026-01-01T00:00:00.000',
          period_to_date: '2026-04-18T00:00:00.000',
          election_date: '2026-06-02T00:00:00.000',
          primary_general_flg: 'P',
          stmt_link: { url: 'https://ethics.lacity.org/view/?document_id=999001' },
        },
        {
          cmt_id: '1440001',
          cmt_type_desc: 'General Purpose',
          filing_type_desc: '1st Semi-Annual',
          period_from_date: '2026-01-01T00:00:00.000',
          period_to_date: '2026-06-30T00:00:00.000',
          election_date: '2026-06-02T00:00:00.000',
          primary_general_flg: 'P',
          stmt_link: { url: 'https://ethics.lacity.org/view/?document_id=999002' },
        },
      ],
      filerOf,
    );
    expect(parsed.statements).toEqual([
      {
        filerId: '1440001-2026',
        reportId: '1440001-20260418',
        committeeId: '1440001',
        filingType: '1st Pre-Election',
        periodFrom: '2026-01-01',
        periodTo: '2026-04-18',
        electionDate: '2026-06-02',
        primaryGeneralFlag: 'P',
        statementUrl: 'https://ethics.lacity.org/view/?document_id=999001',
      },
    ]);
    expect(parsed.dropped).toEqual({ stmt_not_candidate: 1 });
  });

  it('streams expenditures and filed statements through the adapter without selecting payee PII and records datasets in report()', async () => {
    const sources = await loadSources();
    const cfFields = sources.find((s) => s.id === LAC_CF_DATASET)?.fields ?? [];
    const expFields = sources.find((s) => s.id === LAC_EXP_DATASET)?.fields ?? [];
    const stmtFields = sources.find((s) => s.id === LAC_STMTS_DATASET)?.fields ?? [];

    const fetcher = makeFetcher({
      [LAC_METADATA]: { body: metaBody(cfFields) },
      [LAC_EXP_METADATA]: { body: metaBody(expFields) },
      [LAC_STMTS_METADATA]: { body: metaBody(stmtFields) },
      [LAC_CF]: {
        body: JSON.stringify([
          {
            cmt_id: '1440001',
            cand_name: 'Fixture, Ada',
            seat_desc: 'City Council Member - District 4',
            dist_num: '4',
            election_date: '2026-06-02T00:00:00.000',
            row_count: '5',
          },
        ]),
      },
      [LAC_EXP]: {
        body: JSON.stringify([
          {
            cmt_id: '1440001',
            per_beg_date: '2026-01-01T00:00:00.000',
            per_end_date: '2026-04-18T00:00:00.000',
            exp_type: 'Payment Made [Form 460, Schedule E]',
            positive: true,
            amount_sum: '8750.25',
            row_count: '6',
          },
        ]),
      },
      [LAC_STMTS]: {
        body: JSON.stringify([
          {
            cmt_id: '1440001',
            cmt_type_desc: 'Candidate',
            filing_type_desc: '1st Pre-Election',
            period_from_date: '2026-01-01T00:00:00.000',
            period_to_date: '2026-04-18T00:00:00.000',
            election_date: '2026-06-02T00:00:00.000',
            primary_general_flg: 'P',
            stmt_link: { url: 'https://ethics.lacity.org/view/?document_id=999100' },
          },
        ]),
      },
    });

    const adapter = createCaLaethicsAdapter();
    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW });
    const filers = await collect(adapter.filers(ctx));
    expect(filers.map((f) => f.filerId)).toEqual(['1440001-2026']);

    const win: StateWindow = {
      rule: 'latest_campaign',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: ['1440001-2026'],
    };
    const expTotals =
      adapter.expenditureTotals === undefined
        ? []
        : await collect(adapter.expenditureTotals(ctx, win));
    expect(expTotals).toEqual([
      {
        filerId: '1440001-2026',
        reportId: '1440001-20260418',
        periodTo: '2026-04-18',
        totalCents: 875_025,
      },
    ]);

    const statements = await collect(adapter.filedStatements(ctx, win));
    expect(statements).toEqual([
      {
        filerId: '1440001-2026',
        reportId: '1440001-20260418',
        committeeId: '1440001',
        filingType: '1st Pre-Election',
        periodFrom: '2026-01-01',
        periodTo: '2026-04-18',
        electionDate: '2026-06-02',
        primaryGeneralFlag: 'P',
        statementUrl: 'https://ethics.lacity.org/view/?document_id=999100',
      },
    ]);

    for (const url of fetcher.urls.filter((u) => u.startsWith(LAC_EXP))) {
      const select = new URL(url).searchParams.get('$select') ?? '';
      for (const forbidden of LAC_EXP_NEVER_READ) {
        expect(select).not.toContain(forbidden);
      }
    }

    expect(adapter.report().datasets).toEqual({
      [LAC_CF_DATASET]: { edition: TODAY, downloaded_on: TODAY, source_url: LAC_CF },
      [LAC_EXP_DATASET]: { edition: TODAY, downloaded_on: TODAY, source_url: LAC_EXP },
      [LAC_STMTS_DATASET]: { edition: TODAY, downloaded_on: TODAY, source_url: LAC_STMTS },
    });
  });

  it('throws CaLaethicsFieldsChanged when a required expenditure metadata column is missing', async () => {
    const sources = await loadSources();
    const cfFields = sources.find((s) => s.id === LAC_CF_DATASET)?.fields ?? [];
    const expFields = (sources.find((s) => s.id === LAC_EXP_DATASET)?.fields ?? []).filter(
      (f) => f !== 'exp_amount',
    );
    const fetcher = makeFetcher({
      [LAC_METADATA]: { body: metaBody(cfFields) },
      [LAC_EXP_METADATA]: { body: metaBody(expFields) },
      [LAC_CF]: {
        body: JSON.stringify([
          {
            cmt_id: '1440001',
            cand_name: 'Fixture, Ada',
            seat_desc: 'Mayor',
            dist_num: '',
            election_date: '2026-06-02T00:00:00.000',
            row_count: '2',
          },
        ]),
      },
    });
    const adapter = createCaLaethicsAdapter();
    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    const win: StateWindow = {
      rule: 'latest_campaign',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: ['1440001-2026'],
    };
    const expStream = adapter.expenditureTotals?.(ctx, win);
    if (expStream === undefined) throw new Error('missing expenditureTotals');
    await expect(collect(expStream)).rejects.toThrow(CaLaethicsFieldsChanged);
  });
});
