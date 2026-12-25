import { describe, expect, it } from 'vitest';
import { bit, prepare, selfImproveFromPlan } from './engine.ts';
import type { Observation, Receipt } from './feedback.ts';
import {
  renderSelfImproveMarkdown,
  SelfImproveReportSchema,
  synthesizeSelfImprovement,
  toMethodPriorityOverrides,
} from './self-improve.ts';

const DAY = '2026-12-24';

function makeReceipt(
  i: number,
  method: Receipt['method'],
  outcome: Receipt['outcome'] = 'zero_yield',
  date = DAY,
): Receipt {
  return {
    office: 'office-clerk',
    unit: 'census:211111',
    district: 'district:one',
    type: 'county-clerk',
    method,
    date,
    digest: i.toString(16).padStart(64, '0'),
    rejected: outcome === 'rejected',
    outcome,
    cost: 1,
  };
}

describe('daily self-improvement synthesizer', () => {
  it('produces automatic method rotations, host backoff tiers, selector healing queue, and winner-key retrain trigger', () => {
    const sample: Observation = {
      unit: 'census:211111',
      district: 'district:one',
      type: 'county-clerk',
      due: null,
      page: true,
      hits: bit('nonPlaceholder'),
    };
    const offices = new Map([['office-clerk', sample]]);
    const zeroYieldReceipts = Array.from({ length: 12 }, (_, i) =>
      makeReceipt(
        i + 1,
        'state-directory',
        'zero_yield',
        `2026-12-${String(10 + i).padStart(2, '0')}`,
      ),
    );
    const { plan } = prepare({
      state: 'KY',
      version: '20261224T000000Z-full',
      day: DAY,
      offices,
      previous: null,
      receipts: zeroYieldReceipts,
      pending: 0,
      access: [],
    });

    const report = synthesizeSelfImprovement({
      day: DAY,
      plans: [plan],
      adapterRuns: [
        {
          adapterId: 'wv-officers',
          state: 'WV',
          method: 'state-directory',
          runs: [
            { day: '2026-12-21', status: 'ok', rowsExtracted: 110 },
            { day: '2026-12-22', status: 'ok', rowsExtracted: 0, layoutDriftEvents: 3 },
            { day: '2026-12-23', status: 'ok', rowsExtracted: 0, layoutDriftEvents: 2 },
          ],
        },
        {
          adapterId: 'tn-comptroller',
          state: 'TN',
          method: 'state-directory',
          runs: [
            { day: '2026-12-22', status: 'ok', rowsExtracted: 177 },
            { day: '2026-12-23', status: 'format', rowsExtracted: 0, parserMisses: 10 },
          ],
        },
      ],
      unplacedContests: [
        { state: 'NC', contestName: 'County Commissioner District 1', count: 14 },
        { state: 'NC', contestName: 'County Commissioner District 2', count: 16 },
        { state: 'NC', contestName: 'Jane Smith', count: 100 },
        { state: 'NC', contestName: 'County Clerk jane@example.com', count: 50 },
      ],
      hostRefusals: [
        {
          host: 'terms-blocked.example.gov',
          state: 'MN',
          refusedCount: 0,
          termsRefusedCount: 2,
          totalRequests: 2,
        },
        {
          host: 'results.enr.clarityelections.com',
          state: 'WV',
          refusedCount: 0,
          empty202Count: 39,
          totalRequests: 41,
          consecutiveRefusalDays: 1,
        },
        {
          host: 'slow-county.example.gov',
          state: 'TX',
          refusedCount: 3,
          totalRequests: 10,
          consecutiveRefusalDays: 1,
        },
      ],
      missingCoverage: [
        {
          state: 'NH',
          officeTypeId: 'township-board',
          field: 'filingBasics',
          missingCount: 218,
          totalOffices: 221,
          hasExistingReader: true,
        },
        {
          state: 'WV',
          officeTypeId: 'city-council',
          field: 'sourcedRoster',
          missingCount: 150,
          totalOffices: 229,
          missingWebsiteUnits: 120,
          hasExistingReader: false,
        },
      ],
      holderSnapshots: [
        {
          state: 'MI',
          previousHolders: 7000,
          currentHolders: 6400,
          scheduledTurnoverSeats: 50,
        },
        {
          state: 'OH',
          previousHolders: 5000,
          currentHolders: 4800,
          scheduledTurnoverSeats: 200,
        },
      ],
      expiryCliffs: [
        {
          id: 'tn-comptroller-tax-year',
          state: 'TN',
          kind: 'roster_reader',
          expiresOn: '2026-12-31',
          affectedOffices: 177,
        },
        {
          id: 'far-future-rule',
          state: 'WA',
          kind: 'pay_schedule',
          expiresOn: '2027-07-01',
          affectedOffices: 400,
        },
      ],
      winnerKeyCorpus: {
        newlyCorroboratedRows: 310,
        newlyLabeledPages: 30,
        lastTrainedOn: '2026-12-10',
        currentAgreementRate: 0.96,
      },
    });

    expect(() => SelfImproveReportSchema.parse(report)).not.toThrow();

    // Host backoff tiers prioritize terms_stop -> owner_review (empty-202) -> elevated.
    expect(report.parameterUpdates.hostBackoffOverrides.map((h) => [h.host, h.tier])).toEqual([
      ['terms-blocked.example.gov', 'terms_stop'],
      ['results.enr.clarityelections.com', 'owner_review'],
      ['slow-county.example.gov', 'elevated'],
    ]);

    // Selector healing queue catches both format failure and silent empty-ok streak.
    expect(report.parameterUpdates.selectorHealingQueue.map((s) => s.adapterId)).toContain(
      'wv-officers',
    );
    expect(report.parameterUpdates.selectorHealingQueue.map((s) => s.adapterId)).toContain(
      'tn-comptroller',
    );

    // Winner-key retrain triggers when corroborated rows exceed threshold and cooldown elapsed.
    expect(report.parameterUpdates.winnerKeyRetrain.shouldRetrain).toBe(true);
    expect(report.parameterUpdates.winnerKeyRetrain.promoteGuard).toBe('require_non_regression');

    // Ranked high-ROI actions group normalized contests, drop personal-looking names & emails, and sort by offices/unit.
    expect(report.gapClosureActions.some((a) => a.target.includes('Jane Smith'))).toBe(false);
    expect(report.gapClosureActions.some((a) => a.target.includes('jane@example.com'))).toBe(false);
    expect(report.gapClosureActions[0]?.officesUnlockedPerUnit).toBeGreaterThanOrEqual(
      report.gapClosureActions[1]?.officesUnlockedPerUnit ?? 0,
    );
    expect(
      report.gapClosureActions.some(
        (a) =>
          a.category === 'contest_mapping' && a.target === 'NC:County Commissioner District <N>',
      ),
    ).toBe(true);
    expect(
      report.gapClosureActions.some((a) => a.category === 'website_discovery' && a.state === 'WV'),
    ).toBe(true);
    expect(
      report.gapClosureActions.some(
        (a) =>
          a.category === 'field_rule' && a.state === 'NH' && a.estimatedOfficesUnlocked === 218,
      ),
    ).toBe(true);

    // Alarms detect unexplained MI holder drop (ignoring OH scheduled turnover), adapter drops,
    // silent empty-ok streak, and TN expiry cliff within 7 days (ignoring far-future WA cliff).
    const alarmKinds = report.alarms.map((a) => `${a.severity}:${a.kind}:${a.target}`);
    expect(alarmKinds).toContain('critical:state_holder_drop:MI:holders');
    expect(alarmKinds.some((k) => k.includes('OH:holders'))).toBe(false);
    expect(alarmKinds).toContain('warning:silent_empty_ok_streak:wv-officers');
    expect(alarmKinds).toContain('critical:adapter_holder_drop:tn-comptroller');
    expect(alarmKinds).toContain('critical:statutory_expiry_cliff:tn-comptroller-tax-year');
    expect(alarmKinds.some((k) => k.includes('far-future-rule'))).toBe(false);

    // Markdown output stays strictly privacy-safe.
    const md = renderSelfImproveMarkdown(report).join('\n');
    expect(md).toContain('Daily self-improvement report (2026-12-24)');
    expect(md).not.toContain('Jane Smith');
    expect(md).not.toContain('office-clerk');
    expect(md).not.toContain('census:211111');
  });

  it('integrates with engine.ts to apply bounded method rotation overrides without adding ineligible methods', () => {
    const sample: Observation = {
      unit: 'census:211111',
      district: 'district:one',
      type: 'county-clerk',
      due: null,
      page: true,
      hits: bit('nonPlaceholder'),
    };
    const offices = new Map([['clerk', sample]]);
    const day1 = prepare({
      state: 'KY',
      version: '20261221T000000Z-full',
      day: '2026-12-21',
      offices,
      previous: null,
      receipts: [],
      pending: 0,
      access: [],
    }).plan;
    const day2 = prepare({
      state: 'KY',
      version: '20261222T000000Z-full',
      day: '2026-12-22',
      offices,
      previous: day1,
      receipts: [],
      pending: 0,
      access: [],
    }).plan;
    const day3 = prepare({
      state: 'KY',
      version: '20261223T000000Z-full',
      day: '2026-12-23',
      offices,
      previous: day2,
      receipts: [],
      pending: 0,
      access: [],
    }).plan;

    const report = selfImproveFromPlan(day3);
    const overrides = toMethodPriorityOverrides(report, 'KY');
    expect(overrides.size).toBeGreaterThan(0);

    // Inject an ineligible method into an override and verify prepare() strips it cleanly.
    const augmented = new Map(overrides);
    augmented.set('county-clerk|sourcedRoster', ['disallowed-method', 'body-page', 'roster-page']);

    const next = prepare({
      state: 'KY',
      version: '20261224T000000Z-full',
      day: DAY,
      offices,
      previous: day3,
      receipts: [],
      pending: 0,
      access: [],
      methodOverrides: augmented,
    }).plan;

    const rosterAction = next.actions.find((a) => a.field === 'sourcedRoster');
    expect(rosterAction?.methods[0]).toBe('body-page');
    expect(rosterAction?.methods).not.toContain('disallowed-method');
  });

  it('defers winner-key retrain during cooldown unless held-out agreement falls below floor', () => {
    const cooled = synthesizeSelfImprovement({
      day: DAY,
      winnerKeyCorpus: {
        newlyCorroboratedRows: 500,
        lastTrainedOn: '2026-12-22',
        currentAgreementRate: 0.97,
      },
    });
    expect(cooled.parameterUpdates.winnerKeyRetrain.shouldRetrain).toBe(false);
    expect(cooled.parameterUpdates.winnerKeyRetrain.reasons.join(' ')).toContain('cooldown');

    const degraded = synthesizeSelfImprovement({
      day: DAY,
      winnerKeyCorpus: {
        newlyCorroboratedRows: 20,
        lastTrainedOn: '2026-12-22',
        currentAgreementRate: 0.89,
      },
    });
    expect(degraded.parameterUpdates.winnerKeyRetrain.shouldRetrain).toBe(true);
    expect(degraded.alarms.some((a) => a.kind === 'winner_key_agreement_drop')).toBe(true);
  });

  it('is strictly deterministic across repeated invocations with reordered inputs', () => {
    const a = synthesizeSelfImprovement({
      day: DAY,
      unplacedContests: [
        { state: 'WV', contestName: 'Town Council Ward 2', count: 5 },
        { state: 'NH', contestName: 'Selectman Seat 1', count: 5 },
      ],
      hostRefusals: [
        { host: 'b.example.gov', refusedCount: 4, totalRequests: 5 },
        { host: 'a.example.gov', refusedCount: 4, totalRequests: 5 },
      ],
    });
    const b = synthesizeSelfImprovement({
      day: DAY,
      unplacedContests: [
        { state: 'NH', contestName: 'Selectman Seat 1', count: 5 },
        { state: 'WV', contestName: 'Town Council Ward 2', count: 5 },
      ],
      hostRefusals: [
        { host: 'a.example.gov', refusedCount: 4, totalRequests: 5 },
        { host: 'b.example.gov', refusedCount: 4, totalRequests: 5 },
      ],
    });
    expect(a).toEqual(b);
  });
});
