import { describe, expect, it } from 'vitest';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import {
  DEFAULT_REPAIR_LANE_CONFIG,
  buildRepairDrillReport,
  buildSideBySideNameComparison,
  diagnoseReaderFailure,
  planNightlyRepairs,
  repairDrillLines,
  validateRepairProposal,
} from './repair-drill.ts';
import type { RepairCaseInput, RepairProposal } from './repair-drill.ts';

function sampleCase(overrides: Partial<RepairCaseInput> = {}): RepairCaseInput {
  return {
    directory: 'oh-trumbull-townships',
    state: 'OH',
    parserFile: 'pipeline/sources/state-local-rosters/oh-county-bulk-rosters.ts',
    failureKind: 'format',
    sourceUrl: 'https://www.co.trumbull.oh.us/planning/pdfs/officials.pdf',
    consecutiveFailures: 2,
    triesUsed: 0,
    estimatedPatchCostUsd: 0.05,
    lastGoodRowCount: 187,
    ...overrides,
  };
}

function sampleProposal(overrides: Partial<RepairProposal> = {}): RepairProposal {
  const row = directoryRow({
    directory: 'oh-trumbull-townships',
    unit: { state: 'OH', name: 'Howland', kind: 'township', county: 'Trumbull' },
    officeTitle: 'Fiscal Officer',
    holder: holderName('Alice Carter'),
    sourceUrl: 'https://www.co.trumbull.oh.us/planning/pdfs/officials.pdf',
    quote: 'Howland Township | Fiscal Officer | Alice Carter',
    readOn: '2026-12-24',
  });
  return {
    directory: 'oh-trumbull-townships',
    targetParserFile: 'pipeline/sources/state-local-rosters/oh-county-bulk-rosters.ts',
    modifiedFiles: ['pipeline/sources/state-local-rosters/oh-county-bulk-rosters.ts'],
    touchesStopDateOrYear: false,
    editionPrintsNewYear: false,
    loosensDeliberateHold: false,
    readerTestsPassed: true,
    fixtureReplayPassed: true,
    rowsBefore: 83,
    rowsAfter: 187,
    previousHoldersTotal: 83,
    previousHoldersKept: 83,
    droppedRowsFailedSeatCheck: false,
    verificationInput: {
      directory: 'oh-trumbull-townships',
      sourceUrl: 'https://www.co.trumbull.oh.us/planning/pdfs/officials.pdf',
      rows: [row],
      expectedHosts: ['co.trumbull.oh.us'],
      seatLimits: new Map([['fiscal officer', 1]]),
      expectedPlaceHeadings: 1,
    },
    tokensUsed: 12_000,
    costUsd: 0.02,
    triesUsed: 1,
    ...overrides,
  };
}

describe('diagnoseReaderFailure', () => {
  it('retries once on a first transient error and retains last good rows', () => {
    const d = diagnoseReaderFailure(
      sampleCase({ failureKind: 'fetch_error', consecutiveFailures: 1 }),
    );
    expect(d.action).toBe('retry_next_run');
    expect(d.retainLastGoodRows).toBe(true);
    expect(d.autoApplyPermitted).toBe(false);
  });

  it('never repairs refusals, challenges, logins, empty 202s, or barred hosts', () => {
    for (const kind of [
      'refused',
      'terms_refused',
      'challenge',
      'login_required',
      'barred_host',
      'empty_202',
    ] as const) {
      const d = diagnoseReaderFailure(sampleCase({ failureKind: kind }));
      expect(d.action).toBe('route_to_new_publisher');
      expect(d.estimatedCostUsd).toBe(0);
    }
  });

  it('reports every hold explicitly rather than silently dropping rows', () => {
    const d = diagnoseReaderFailure(
      sampleCase({ failureKind: 'held', holdReason: 'checksum_changed_review_required' }),
    );
    expect(d.action).toBe('report_hold');
    expect(d.reportedHold).toBe('checksum_changed_review_required');
    expect(d.requiresHumanReview).toBe(true);
  });

  it('prefers same-host URL updates, escalates cross-host moves, and prefers straightening when overlap >= 50%', () => {
    const sameHost = diagnoseReaderFailure(
      sampleCase({
        redirectedUrl: 'https://co.trumbull.oh.us/planning/pdfs/2027-officials.pdf',
      }),
    );
    expect(sameHost.action).toBe('update_same_host_url');

    const newHost = diagnoseReaderFailure(
      sampleCase({
        redirectedUrl: 'https://downloads.othervendor.example/officials.pdf',
      }),
    );
    expect(newHost.action).toBe('escalate_new_host');

    const straighten = diagnoseReaderFailure(
      sampleCase({
        fingerprintDiff: {
          holderOverlapRatio: 0.8,
          sharedHolders: 80,
          previousHolders: 100,
          currentHolders: 100,
          rowDelta: 0,
          editionDateChanged: false,
          layoutChanged: true,
          canStraighten: true,
        },
      }),
    );
    expect(straighten.action).toBe('straighten_layout');

    // Post-election turnover (<50% overlap) skips straightening and moves to scoped patch proposal.
    const postElection = diagnoseReaderFailure(
      sampleCase({
        fingerprintDiff: {
          holderOverlapRatio: 0.3,
          sharedHolders: 30,
          previousHolders: 100,
          currentHolders: 100,
          rowDelta: 0,
          editionDateChanged: true,
          layoutChanged: true,
          canStraighten: false,
        },
      }),
    );
    expect(postElection.action).toBe('propose_parser_patch');
    expect(postElection.requiresHumanReview).toBe(true);
  });

  it('stops after two tries and enforces the nightly cost budget', () => {
    const overTries = diagnoseReaderFailure(sampleCase({ triesUsed: 2 }));
    expect(overTries.action).toBe('escalate_try_limit');

    const overBudget = diagnoseReaderFailure(
      sampleCase({ estimatedPatchCostUsd: 0.25 }),
      { ...DEFAULT_REPAIR_LANE_CONFIG, nightlyBudgetUsd: 0.2 },
      0,
    );
    expect(overBudget.action).toBe('defer_budget_cap');
  });
});

describe('validateRepairProposal', () => {
  it('accepts a clean scoped proposal passing all structural and test gates', () => {
    const verdict = validateRepairProposal(sampleProposal());
    expect(verdict.accepted).toBe(true);
    expect(verdict.publishViaPullRequest).toBe(true);
    expect(verdict.rollbackRetained).toBe(true);
    expect(verdict.rejections).toEqual([]);
  });

  it('rejects test edits, unproven stop-date moves, loosened holds, and failed verification', () => {
    const bad = validateRepairProposal(
      sampleProposal({
        modifiedFiles: [
          'pipeline/sources/state-local-rosters/oh-county-bulk-rosters.ts',
          'pipeline/sources/state-local-rosters/oh-county-bulk-rosters.test.ts',
        ],
        touchesStopDateOrYear: true,
        editionPrintsNewYear: false,
        loosensDeliberateHold: true,
        readerTestsPassed: false,
        fixtureReplayPassed: false,
        previousHoldersKept: 60,
        droppedRowsFailedSeatCheck: false,
      }),
    );
    expect(bad.accepted).toBe(false);
    expect(bad.rejections.some((r) => r.startsWith('prohibited_test_edit'))).toBe(true);
    expect(bad.rejections).toContain('unproven_date_or_stop_change');
    expect(bad.rejections).toContain('loosened_deliberate_hold');
    expect(bad.rejections).toContain('reader_tests_failed');
    expect(bad.rejections).toContain('fixture_replay_failed');
    expect(bad.rejections.some((r) => r.startsWith('lost_previous_holders'))).toBe(true);
  });

  it('allows dropping prior rows when every lost row itself violated a seat check', () => {
    const whitesideStyle = validateRepairProposal(
      sampleProposal({
        previousHoldersTotal: 152,
        previousHoldersKept: 130,
        droppedRowsFailedSeatCheck: true,
      }),
    );
    expect(whitesideStyle.accepted).toBe(true);
  });
});

describe('planNightlyRepairs', () => {
  it('keeps autoApply disabled by default and tracks budget and holds across a batch', () => {
    const plan = planNightlyRepairs(
      [
        sampleCase({ directory: 'a', estimatedPatchCostUsd: 0.06 }),
        sampleCase({ directory: 'b', estimatedPatchCostUsd: 0.06 }),
        sampleCase({ directory: 'c', failureKind: 'held', holdReason: 'notice_hold' }),
        sampleCase({ directory: 'd', failureKind: 'refused' }),
      ],
      '2027-01-10',
      {
        autoApply: true,
        maxTriesPerReader: 2,
        nightlyBudgetUsd: 0.1,
        humanReviewedRepairs: 4, // below the 10-repair unlock threshold
      },
    );

    expect(plan.autoApplyEnabled).toBe(false);
    expect(plan.plannedSpendUsd).toBe(0.06);
    expect(plan.counts.propose_parser_patch).toBe(1);
    expect(plan.counts.defer_budget_cap).toBe(1);
    expect(plan.counts.report_hold).toBe(1);
    expect(plan.counts.route_to_new_publisher).toBe(1);
    expect(plan.reportedHolds).toEqual([{ directory: 'c', reason: 'notice_hold' }]);
  });
});

describe('buildRepairDrillReport (dry-run human review proposals)', () => {
  it('runs strictly dry-run with autoApply disabled and produces side-by-side old-vs-new name diffs per broken reader', () => {
    const diff = buildSideBySideNameComparison(
      [
        { officeKey: 'zz-town-council', name: 'Alice One' },
        { officeKey: 'zz-town-council', name: 'Bob Two' },
        { officeKey: 'zz-mayor', name: 'Carol Three' },
      ],
      [
        { officeKey: 'zz-town-council', name: 'Alice One' },
        { officeKey: 'zz-town-council', name: 'David Four' },
        { officeKey: 'zz-clerk', name: 'Elena Five' },
      ],
    );
    expect(diff).toEqual({
      previousCount: 3,
      proposedCount: 3,
      keptCount: 1,
      changedCount: 1,
      addedCount: 1,
      removedCount: 1,
      rows: [
        { officeKey: 'zz-clerk', oldName: null, newName: 'Elena Five', status: 'added' },
        { officeKey: 'zz-mayor', oldName: 'Carol Three', newName: null, status: 'removed' },
        {
          officeKey: 'zz-town-council',
          oldName: 'Alice One',
          newName: 'Alice One',
          status: 'kept',
        },
        {
          officeKey: 'zz-town-council',
          oldName: 'Bob Two',
          newName: 'David Four',
          status: 'changed',
        },
      ],
    });

    const report = buildRepairDrillReport({
      version: '20270205T080000Z-full',
      day: '2027-02-05',
      brokenReaders: [
        {
          state: 'OH',
          source: 'oh-sample-townships',
          reason: 'format',
          oldSamples: [{ officeKey: 'oh-sample-trustee', name: 'Alice One' }],
          newSamples: [{ officeKey: 'oh-sample-trustee', name: 'Bob Two' }],
        },
        {
          state: 'TX',
          source: 'tx-sample-water',
          reason: 'not_found',
        },
      ],
    });

    expect(report.dryRun).toBe(true);
    expect(report.autoApply).toBe(false);
    expect(report.totalBrokenReaders).toBe(2);
    expect(report.statesAffected).toBe(2);
    expect(report.proposals.map((p) => p.requiresHumanReview)).toEqual([true, true]);
    expect(report.proposals.map((p) => p.autoApplied)).toEqual([false, false]);
    expect(report.proposals[0]?.comparisonStatus).toBe('proposal_ready');
    expect(report.proposals[0]?.comparison?.changedCount).toBe(1);
    expect(report.proposals[1]?.comparisonStatus).toBe('pending_dry_run_read');

    const markdown = repairDrillLines(report).join('\n');
    expect(markdown).toContain('oh-sample-townships');
    expect(markdown).toContain('tx-sample-water');
    expect(markdown).toContain('human review');
    expect(markdown).toContain('1 -> 1 (kept=0, changed=1, added=0, removed=0)');
  });
});
