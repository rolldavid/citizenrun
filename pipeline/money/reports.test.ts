import { BMoneyFilerSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { REPORT_NAMES, buildReports, differenceBp, reportFileName } from './reports.ts';
import type { ReportInputs } from './reports.ts';
import type { BMoneyFiler, RawCheckLine } from './types.ts';

// Hand-made filers of fixture committees (the C99999xxx range); every count below is worked by hand.
const NOW = '2026-12-04T12:00:00.000Z';

function filer(
  id: string,
  cycle: number,
  line23: BMoneyFiler['line23_status'],
  spend: BMoneyFiler['spend_status'] = null,
): BMoneyFiler {
  const raw = line23 === 'reconciled' || line23 === 'unreconciled';
  return BMoneyFilerSchema.parse({
    source_key: `fec:${id}|${String(cycle)}`,
    entity_key: `fec:${id}`,
    cycle,
    line23_summary_cents: 100_000,
    line23_summary_through: '2026-09-30',
    line23_itemised_cents: line23 === 'over_itemised' ? 200_000 : 100_000,
    itemised_from: raw ? 'raw' : 'bulk',
    itemised_through: '2026-09-30',
    line23_status: line23,
    ie_summary_cents: spend === null ? null : 50_000,
    ie_summary_through: spend === null ? null : '2026-09-30',
    ie_itemised_cents: spend === null ? null : 90_000,
    ie_periodic_through: spend === null ? null : '2026-09-30',
    ie_notice_cents: null,
    ie_candidate_count: spend === null ? null : 1,
    spend_status: spend,
    refunds_reported_cents: null,
    receipts_cents: null,
    receipts_individuals_cents: null,
    receipts_orgs_cents: null,
    receipts_individual_contributors: null,
    tolerance_bp: null,
    raw_filings: raw ? [] : null,
    file_numbers: [],
    checked_at: NOW,
  });
}

function inputs(partial: Partial<ReportInputs>): ReportInputs {
  return {
    cycles: [2024, 2026],
    generatedAt: NOW,
    filers: [],
    designations: new Map(),
    rawChecks: [],
    readerFaults: [],
    gaps: [],
    rawUnfetched: [],
    headersPending: 0,
    linkQueue: [],
    heldSpenders: [],
    platformCandidates: [],
    displayNames: [],
    groups: [],
    quotesFailed: [],
    ...partial,
  };
}

function report(all: ReturnType<typeof buildReports>, name: string): Record<string, unknown> {
  const found = all.find((entry) => entry.name === name);
  if (found === undefined) {
    throw new Error(`no report ${name}`);
  }
  return found.json as Record<string, unknown>;
}

describe('the funding reports', () => {
  it('counts the filers of a hand-made set per status and per cycle', () => {
    const all = buildReports(
      inputs({
        filers: [
          filer('C99999001', 2026, 'complete'),
          filer('C99999002', 2026, 'complete', 'partial'),
          filer('C99999003', 2026, 'lagging', 'complete'),
          filer('C99999004', 2026, 'reconciled'),
          filer('C99999005', 2026, 'unreconciled'),
          filer('C99999006', 2024, 'no_report', 'held'),
        ],
      }),
    );
    const cycles = report(all, 'report-filers-by-status')['cycles'] as {
      cycle: number;
      filers: number;
      line23: Record<string, number>;
      spend: Record<string, number>;
    }[];
    const by = new Map(cycles.map((c) => [c.cycle, c]));
    expect(by.get(2026)?.filers).toBe(5);
    expect(by.get(2026)?.line23).toEqual({
      reconciled: 1,
      unreconciled: 1,
      complete: 2,
      lagging: 1,
      over_itemised: 0,
      no_report: 0,
      not_yet_due: 0,
    });
    expect(by.get(2026)?.spend['partial']).toBe(1);
    expect(by.get(2026)?.spend['complete']).toBe(1);
    expect(by.get(2026)?.spend['held']).toBe(0);
    expect(by.get(2024)?.filers).toBe(1);
    expect(by.get(2024)?.line23['no_report']).toBe(1);
    expect(by.get(2024)?.spend['held']).toBe(1);
  });

  it('a difference of one cent on a $1,000,000.00 line is 0 basis points rounded down and reported in cents', () => {
    expect(differenceBp(100_000_001, 100_000_000)).toBe(0);
    expect(differenceBp(99_990_000, 100_000_000)).toBe(1);
    expect(differenceBp(5, 0)).toBeNull();
    const line: RawCheckLine = {
      committeeId: 'C99999005',
      cycle: 2026,
      outcome: 'unreconciled',
      checks: [
        {
          fileNumber: 9_000_501,
          form: 'F3XN',
          coverageFrom: '2025-01-01',
          coverageThrough: '2026-09-30',
          amends: null,
          line23Cents: 100_000_000,
          rowsCents: 99_999_999,
          rows: 12,
          ownCents: 0,
          earmarkCents: 99_999_999,
          line16Cents: null,
          line16RowsCents: null,
        },
      ],
      through: '2026-09-30',
      gapAfter: null,
      fileNumbers: [9_000_501],
      ownCents: 0,
      earmarkCents: 99_999_999,
      line16Cents: null,
    };
    const failed = report(buildReports(inputs({ rawChecks: [line] })), 'report-failed-reads');
    expect(failed['unreconciled']).toEqual([
      {
        committee_id: 'C99999005',
        cycle: 2026,
        filings: [
          {
            file_number: 9_000_501,
            coverage_from: '2025-01-01',
            coverage_through: '2026-09-30',
            line23_cents: 100_000_000,
            rows_cents: 99_999_999,
            difference_cents: -1,
            difference_bp: 0,
          },
        ],
      },
    ]);
  });

  it('designation-J filers never appear in the over-itemised queue', () => {
    const all = buildReports(
      inputs({
        filers: [
          filer('C99999007', 2026, 'over_itemised', 'over_itemised'),
          filer('C99999008', 2026, 'over_itemised', 'over_itemised'),
        ],
        designations: new Map([
          ['fec:C99999007', 'J'],
          ['fec:C99999008', 'U'],
        ]),
      }),
    );
    const items = report(all, 'queue-over-itemised')['items'] as { entity_key: string }[];
    expect(items.map((item) => item.entity_key)).toEqual(['fec:C99999008', 'fec:C99999008']);
  });

  it('writes every report and queue, empty lists included, as one-row file names the runner accepts', () => {
    const all = buildReports(inputs({}));
    expect(all.map((entry) => entry.name)).toEqual(REPORT_NAMES);
    for (const entry of all) {
      expect(reportFileName(entry.name)).toMatch(/^[a-z0-9_]+$/);
      if (entry.name.startsWith('queue-')) {
        expect((entry.json as { items: unknown[] }).items).toEqual([]);
      }
    }
  });

  it('keeps only the link kinds in the links queue', () => {
    const all = buildReports(
      inputs({
        linkQueue: [
          {
            kind: 'u_link',
            personKey: 'bioguide:Z000001',
            cycle: 2026,
            candidateId: 'H6ZZ01001',
            committeeId: 'C99999009',
            evidence: { designation: 'U' },
          },
          {
            kind: 'platform_candidate',
            personKey: null,
            cycle: 2026,
            candidateId: null,
            committeeId: 'C99999010',
            evidence: { recipients: 1200 },
          },
        ],
      }),
    );
    const items = report(all, 'queue-links')['items'] as { kind: string }[];
    expect(items.map((item) => item.kind)).toEqual(['u_link']);
  });
});
