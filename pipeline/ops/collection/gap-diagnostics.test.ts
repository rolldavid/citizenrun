import { describe, expect, it } from 'vitest';
import { dispatchFor } from './dispatch.ts';
import { bit, prepare } from './engine.ts';
import type { Observation } from './feedback.ts';
import {
  computeGapDiagnostics,
  createGapDiagnosticsAccumulator,
  renderGapDiagnosticsMarkdown,
} from './gap-diagnostics.ts';

const version = '20270501T120000Z-full';
const day = '2027-05-01';

function obs(unit: string, type: string, hits: number, due: string | null = null): Observation {
  return {
    unit,
    type,
    district: null,
    hits,
    due,
    page: false,
  };
}

describe('automated gap-closure priority diagnostics (ENG-09)', () => {
  it('separates reader-backed gaps from no-reader gaps and identifies leading office types', () => {
    const txOffices = new Map<string, Observation>([
      ['tx-council-1', obs('census:100001', 'city-council', bit('nonPlaceholder'), '2027-05-15')],
      ['tx-council-2', obs('census:100002', 'city-council', bit('nonPlaceholder'), '2027-05-15')],
      [
        'tx-clerk-1',
        obs('census:100003', 'county-clerk', bit('nonPlaceholder') | bit('sourcedRoster')),
      ],
    ]);
    const { plan: txPlan } = prepare({
      state: 'TX',
      version,
      day,
      offices: txOffices,
      previous: null,
      receipts: [],
      pending: 0,
      access: [],
    });
    const txQueue = dispatchFor(txPlan);
    txQueue.note(
      { unit: 'census:100001', type: 'city-council', due: '2027-05-15' },
      'sourcedRoster',
      'state-directory',
      '2027-04-10',
      false,
      true,
      true,
    );
    txQueue.note(
      { unit: 'census:100002', type: 'city-council', due: '2027-05-15' },
      'sourcedRoster',
      'body-page',
      '2027-04-15',
      false,
      true,
      false,
    );
    // Unassigned method routes to source-review (no automated reader).
    txQueue.note(
      { unit: 'census:100001', type: 'city-council', due: '2027-05-15' },
      'citedPay',
      'budget',
      '2027-04-12',
      false,
      true,
      false,
    );
    txQueue.note(
      { unit: 'census:100002', type: 'city-council', due: '2027-05-15' },
      'citedPay',
      'budget',
      '2027-04-12',
      false,
      true,
      false,
    );
    txQueue.note(
      { unit: 'census:100003', type: 'county-clerk', due: null },
      'citedPay',
      'pay-schedule',
      '2027-04-20',
      false,
      true,
      false,
    );
    const { dispatch: txDispatch } = txQueue.finish(3);

    const iaOffices = new Map<string, Observation>([
      ['ia-board-1', obs('census:200001', 'school-board', bit('nonPlaceholder'))],
    ]);
    const { plan: iaPlan } = prepare({
      state: 'IA',
      version,
      day,
      offices: iaOffices,
      previous: null,
      receipts: [],
      pending: 0,
      access: [],
    });
    const iaQueue = dispatchFor(iaPlan);
    iaQueue.note(
      { unit: 'census:200001', type: 'school-board', due: null },
      'cutoffTime',
      'unassigned-filing-source',
      '2027-04-01',
      false,
      true,
      false,
    );
    const { dispatch: iaDispatch } = iaQueue.finish(1);

    const report = computeGapDiagnostics([
      { dispatch: txDispatch, plan: txPlan },
      { dispatch: iaDispatch, plan: iaPlan },
    ]);

    expect(report.totalMissing).toBe(6);
    expect(report.totalOverdue).toBe(6);
    expect(report.totalLost).toBe(1);
    expect(report.readerMissing).toBe(3);
    expect(report.noReaderMissing).toBe(3);

    expect(report.topBottlenecks).toEqual([
      {
        state: 'TX',
        field: 'citedPay',
        topOfficeType: 'city-council',
        missing: 3,
        deficit: 3,
        overdue: 3,
        lost: 0,
        readerMissing: 1,
        noReaderMissing: 2,
        action: 'mixed',
      },
      {
        state: 'TX',
        field: 'sourcedRoster',
        topOfficeType: 'city-council',
        missing: 2,
        deficit: 2,
        overdue: 2,
        lost: 1,
        readerMissing: 2,
        noReaderMissing: 0,
        action: 'run-or-fix-reader',
      },
      {
        state: 'IA',
        field: 'cutoffTime',
        topOfficeType: 'school-board',
        missing: 1,
        deficit: 1,
        overdue: 1,
        lost: 0,
        readerMissing: 0,
        noReaderMissing: 1,
        action: 'build-reader',
      },
    ]);

    expect(report.noReaderByField).toEqual([
      {
        field: 'citedPay',
        states: 1,
        noReaderMissing: 2,
        noReaderDue: 2,
        noReaderOverdue: 2,
        readerMissing: 1,
        readerDue: 1,
        readerOverdue: 1,
      },
      {
        field: 'cutoffTime',
        states: 1,
        noReaderMissing: 1,
        noReaderDue: 1,
        noReaderOverdue: 1,
        readerMissing: 0,
        readerDue: 0,
        readerOverdue: 0,
      },
    ]);

    // Streaming accumulator produces identical results and markdown omits PII/URLs/slugs (D-116).
    const acc = createGapDiagnosticsAccumulator();
    acc.add(iaDispatch, iaPlan);
    acc.add(txDispatch, txPlan);
    expect(acc.finish()).toEqual(report);

    const md = renderGapDiagnosticsMarkdown(report).join('\n');
    expect(md).toContain('#### Automated gap-closure repair queue');
    expect(md).toContain('| TX | citedPay | city-council | 3 | 3 | 1 | 2 | mixed |');
    expect(md).toContain(
      '| TX | sourcedRoster | city-council | 2 | 2 | 2 | 0 | run-or-fix-reader |',
    );
    expect(md).toContain('| IA | cutoffTime | school-board | 1 | 1 | 0 | 1 | build-reader |');
    expect(md).toContain('#### Coverage gaps without automated reader');
    expect(md).not.toMatch(/census:|tx-council|ia-board|https?:/u);
    expect(JSON.stringify(report)).not.toMatch(/census:|tx-council|ia-board|https?:/u);
  });
});
