import { describe, expect, it } from 'vitest';
import {
  BFinanceFilerLinkSchema,
  BMoneyPersonCycleSchema,
  BMoneyScopeSchema,
} from '@citizenrun/shared/kinds';
import type { RecordOverrideExportRow } from '@citizenrun/shared/kinds';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { composeScope } from './build.ts';
import { withGiftFigures } from './bundle-categories.ts';
import { applyMoneyOverrides } from './bundle-overrides.ts';
import type { MoneyRows } from './bundle-rows.ts';
import { computeGiftFigures } from './categories/gift-figures.ts';
import { gate12 } from './gates.ts';
import { secondSourceSum } from './state/rows.ts';
import { StateGiftFiguresAccumulator, contributorHasher } from './state/rows-individuals.ts';
import { buildStatePersonCycles, stateFinanceLinks, stateScopeRow } from './state/scope.ts';
import type { StatePerson } from './state/inputs.ts';
import type { UsedLink } from './state/join.ts';
import type { StateScopeEntry, StateSummaryRow, StateWindow } from './state/types.ts';
import { buildWindows } from './windows.ts';

const NOW = '2026-12-25T00:00:00.000Z';

const WA_SCOPE_ENTRY: StateScopeEntry = {
  scope: 'WA',
  topic_lines_live: false,
  window_rule: 'latest_campaign',
  topics_matched_on: null,
  official_hosts: ['data.wa.gov', 'www.pdc.wa.gov'],
  totals_as_filed: false,
  state_site_url: 'https://www.pdc.wa.gov/political-disclosure-reporting-data',
  itemisation_threshold_cents: 10_000,
  itemisation_rule_url:
    'https://www.pdc.wa.gov/registration-reporting/candidates-committees/registration-reporting-basics/choosing-mini-or-full-reporting',
  statewide: true,
};

const EMPTY_FUNDING_FILES: FundingFiles = {
  scopes: [],
  ruleM: {
    direct_cents: 0,
    independent_cents: 0,
    earmarked_cents: 0,
    window: 'current_or_previous_cycle',
    kept_for: 'cycle_and_next',
    excluded: [],
  },
  senateSpecialElections: [],
  links: [],
  platforms: [],
  rowCorrections: [],
  topics: {
    decisions: [],
    identityTerms: [],
  },
} as unknown as FundingFiles;

function emptyMoneyRows(overrides: Partial<MoneyRows> = {}): MoneyRows {
  return {
    money_scopes: [],
    donor_entities: [],
    donor_entity_names: [],
    entity_groups: [],
    entity_links: [],
    finance_filer_links: [],
    money_filers: [],
    money_receipts: [],
    money_person_cycles: [],
    money_comparisons: [],
    money_filings: [],
    label_changes: [],
    entity_topic_links: [],
    issue_money_lists: [],
    override_resolutions: [],
    record_report_resolutions: [],
    ...overrides,
  };
}

describe('Bundle Revision 34 money output wiring', () => {
  it('populates state gift figures, two-sided small_donor_cents, unitemised cents, itemisation threshold, and scope rule URL', () => {
    const hash = contributorHasher();
    const acc = new StateGiftFiguresAccumulator();
    const addGift = (filerId: string, name: string, zip: string, cents: number, date: string) => {
      acc.add({
        filerId,
        contributorClass: 'IND',
        category: { code: null, method: null },
        classified: true,
        amountCents: cents,
        date,
        reportId: 'R1',
        contributor: hash(name, zip),
        counted: true,
      });
    };
    // 5 small donors (<= $200 cumulative) + 5 large donors (> $200 cumulative) -> both sides >= 5.
    for (let i = 1; i <= 5; i += 1) {
      addGift('WA-F1', `Small Donor ${String(i)}`, `9810${String(i)}`, 10_000, '2026-10-15');
    }
    for (let i = 1; i <= 5; i += 1) {
      addGift('WA-F1', `Large Donor ${String(i)}`, `9820${String(i)}`, 50_000, '2026-10-20');
    }

    const window: StateWindow = {
      rule: 'latest_campaign',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: ['WA-F1'],
    };
    const summaries = new Map<string, StateSummaryRow>([
      [
        'R1',
        {
          filerId: 'WA-F1',
          reportId: 'R1',
          periodFrom: '2026-01-01',
          periodTo: '2026-10-20',
          contributionsCents: 325_000,
          unitemisedCents: 25_000,
        },
      ],
    ]);
    const second = secondSourceSum(['WA-F1'], window, summaries);
    expect(second?.unitemisedCents).toBe(25_000);

    const person: StatePerson = {
      personKey: 'openstates:wa-1',
      role: 'officeholder',
      name: 'Alex Rivera',
      officeKey: 'wa-house-district-1-pos-1',
      electionKey: 'wa-house-district-1-pos-1|2026-11-03|general|',
      raceKey: 'wa-house-district-1-pos-1|2026-11-03|general|',
      electionYear: 2026,
      chamber: 'house',
      district: 1,
      firstName: 'Alex',
      lastName: 'Rivera',
    };
    const link: UsedLink = {
      personKey: person.personKey,
      filerId: 'WA-F1',
      cycle: 2026,
      method: 'auto_link',
      reviewedOn: null,
      committeeName: 'Friends of Alex Rivera',
    };

    const { personCycles } = buildStatePersonCycles({
      state: 'WA',
      rule: 'latest_campaign',
      persons: [person],
      links: [link],
      termYears: null,
      totalsOf: () => ({
        rows: 10,
        totalCents: 300_000,
        organisationCents: 0,
        partyCaucusCents: 0,
        individualCents: 300_000,
        selfCents: 0,
        unclassifiedCents: 0,
        firstDate: '2026-10-15',
        lastDate: '2026-10-20',
      }),
      partyClassFiled: false,
      unitemisedCentsOf: () => second?.unitemisedCents ?? null,
      giftFiguresOf: () =>
        acc.computeForFilers(['WA-F1'], {
          unitemisedCents: second?.unitemisedCents ?? null,
          itemisationThresholdCents: WA_SCOPE_ENTRY.itemisation_threshold_cents ?? null,
        }),
      itemisationThresholdCents: WA_SCOPE_ENTRY.itemisation_threshold_cents ?? null,
      now: NOW,
    });

    expect(personCycles).toHaveLength(1);
    const parsedCycle = BMoneyPersonCycleSchema.parse(personCycles[0]);
    expect(parsedCycle.gift_donor_count).toBe(10);
    expect(parsedCycle.gift_count).toBe(10);
    expect(parsedCycle.gift_cents).toBe(300_000);
    expect(parsedCycle.gift_median_cents).toBe(30_000);
    expect(parsedCycle.gift_through).toBe('2026-10-20');
    expect(parsedCycle.small_donor_cents).toBe(75_000);
    expect(parsedCycle.individual_unitemised_cents).toBe(25_000);
    expect(parsedCycle.itemisation_threshold_cents).toBe(10_000);

    const scopeRow = stateScopeRow({
      state: 'WA',
      entry: WA_SCOPE_ENTRY,
      personCycles,
      periods: new Map([[2026, { summaryThrough: '2026-10-20', spendingThrough: '2026-12-25' }]]),
      now: NOW,
    });
    expect(scopeRow).not.toBeNull();
    expect(BMoneyScopeSchema.parse(scopeRow).itemisation_rule_url).toBe(
      WA_SCOPE_ENTRY.itemisation_rule_url,
    );

    const links = stateFinanceLinks('WA', [link], NOW);
    expect(BFinanceFilerLinkSchema.parse(links[0])).toMatchObject({
      method: 'auto_link',
      reviewed_on: null,
      filer_kind: 'state_filer',
    });

    // Gate 12 passes when threshold has backing itemisation_rule_url.
    const passGate = gate12(
      emptyMoneyRows({
        money_scopes: scopeRow === null ? [] : [scopeRow],
        money_person_cycles: personCycles,
        finance_filer_links: links,
      }),
    );
    expect(passGate.passed).toBe(true);

    // Gate 12 refuses a threshold whose scope lacks itemisation_rule_url.
    const failGate = gate12(
      emptyMoneyRows({
        money_scopes: scopeRow === null ? [] : [{ ...scopeRow, itemisation_rule_url: null }],
        money_person_cycles: personCycles,
        finance_filer_links: links,
      }),
    );
    expect(failGate.passed).toBe(false);
  });

  it('allows covered and no_report candidates in the same race, sets no_second_source on state no_report, and clears fields on coverage change or link withdrawal', () => {
    const raceKey = 'wa-house-district-2|2026-11-03|general|';
    const candA: StatePerson = {
      personKey: 'openstates:wa-a',
      role: 'candidate',
      name: 'Jordan Lee',
      officeKey: 'wa-house-district-2',
      electionKey: raceKey,
      raceKey,
      electionYear: 2026,
      chamber: 'house',
      district: 2,
      firstName: 'Jordan',
      lastName: 'Lee',
    };
    const candB: StatePerson = {
      ...candA,
      personKey: 'openstates:wa-b',
      name: 'Taylor Kim',
      firstName: 'Taylor',
      lastName: 'Kim',
    };
    const linkA: UsedLink = {
      personKey: candA.personKey,
      filerId: 'WA-FA',
      cycle: 2026,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Jordan Lee for House',
    };
    const gifts = computeGiftFigures({
      distinctDonors: 5,
      amounts: [10_000, 10_000, 10_000, 10_000, 10_000],
      through: '2026-10-15',
    });

    const { personCycles, racesPending } = buildStatePersonCycles({
      state: 'WA',
      rule: 'latest_campaign',
      persons: [candA, candB],
      links: [linkA],
      termYears: null,
      totalsOf: () => ({
        rows: 5,
        totalCents: 50_000,
        organisationCents: 0,
        partyCaucusCents: 0,
        individualCents: 50_000,
        selfCents: 0,
        unclassifiedCents: 0,
        firstDate: '2026-10-01',
        lastDate: '2026-10-15',
      }),
      partyClassFiled: false,
      giftFiguresOf: () => ({ ...gifts, small_donor_cents: 50_000 }),
      itemisationThresholdCents: WA_SCOPE_ENTRY.itemisation_threshold_cents ?? null,
      noReportOf: (personKey) =>
        personKey === candB.personKey
          ? {
              reason: 'declared_under',
              thresholdCents: 700_000,
              url: 'https://www.pdc.wa.gov/registration-reporting/candidates-committees/registration-reporting-basics/choosing-mini-or-full-reporting',
            }
          : null,
      now: NOW,
    });

    expect(racesPending).toEqual([]);
    const rowA = BMoneyPersonCycleSchema.parse(
      personCycles.find((r) => r.person_key === candA.personKey),
    );
    const rowB = BMoneyPersonCycleSchema.parse(
      personCycles.find((r) => r.person_key === candB.personKey),
    );
    expect(rowA.coverage).toBe('covered');
    expect(rowB.coverage).toBe('no_report');
    expect(rowB.totals_agreement).toBe('no_second_source');
    expect(rowB.no_report_reason).toBe('declared_under');
    expect(rowB.no_report_threshold_cents).toBe(700_000);
    expect(rowB.no_report_url).toBe(
      'https://www.pdc.wa.gov/registration-reporting/candidates-committees/registration-reporting-basics/choosing-mini-or-full-reporting',
    );

    const scopeRow = stateScopeRow({
      state: 'WA',
      entry: WA_SCOPE_ENTRY,
      personCycles,
      periods: new Map([[2026, { summaryThrough: '2026-10-15', spendingThrough: null }]]),
      now: NOW,
    });
    const links = stateFinanceLinks('WA', [linkA], NOW);
    expect(
      gate12(
        emptyMoneyRows({
          money_scopes: scopeRow === null ? [] : [scopeRow],
          money_person_cycles: personCycles,
          finance_filer_links: links,
        }),
      ).passed,
    ).toBe(true);

    // Withdrawing candA's state link drops both candidates to race_pending, clears candA's gift
    // figures, and clears candB's no_report_* fields.
    const withdrawOverride: RecordOverrideExportRow = {
      override_id: 'ov-1',
      target_type: 'finance_link',
      target_key: links[0]?.source_key ?? '',
      value: { target_type: 'finance_link', action: 'withdraw' },
      source_url: null,
      created_at: NOW,
      report_id: null,
    };
    const withdrawn = (cycles: MoneyRows['money_person_cycles']) =>
      applyMoneyOverrides(
        emptyMoneyRows({
          money_scopes: scopeRow === null ? [] : [scopeRow],
          money_person_cycles: cycles,
          finance_filer_links: links,
        }),
        [
          {
            override: withdrawOverride,
            resolution: {
              source_key: 'ov-1',
              override_id: 'ov-1',
              target_type: 'finance_link',
              target_key: links[0]?.source_key ?? '',
              source: 'bucket',
            },
          },
        ],
        EMPTY_FUNDING_FILES,
      );
    const after = withdrawn(personCycles);
    const afterA = BMoneyPersonCycleSchema.parse(
      after.rows.money_person_cycles.find((r) => r.person_key === candA.personKey),
    );
    const afterB = BMoneyPersonCycleSchema.parse(
      after.rows.money_person_cycles.find((r) => r.person_key === candB.personKey),
    );
    expect(afterA.coverage).toBe('race_pending');
    expect(afterA.gift_donor_count).toBeNull();
    expect(afterA.gift_count).toBeNull();
    expect(afterA.gift_cents).toBeNull();
    expect(afterA.gift_median_cents).toBeNull();
    expect(afterA.gift_through).toBeNull();
    expect(afterA.small_donor_cents).toBeNull();
    expect(afterB.coverage).toBe('race_pending');
    expect(afterB.no_report_reason).toBeNull();
    expect(afterB.no_report_threshold_cents).toBeNull();
    expect(afterB.no_report_url).toBeNull();

    // The place shares go with the gift figures they are a part of; a row without them gets no field.
    const place = {
      place_base_cents: 100_000,
      home_state_cents: 80_000,
      home_district_cents: 40_000,
      district_unsure_cents: 10_000,
      place_gift_count: 120,
      place_min_donors: 10,
    };
    const ofA = (rows: MoneyRows['money_person_cycles']) =>
      rows.find((r) => r.person_key === candA.personKey);
    const shares = withdrawn(
      personCycles.map((r) => (r === ofA(personCycles) ? { ...r, ...place } : r)),
    );
    const sharesA = BMoneyPersonCycleSchema.parse(ofA(shares.rows.money_person_cycles));
    for (const field of Object.keys(place)) {
      expect(sharesA, field).toHaveProperty(field, null);
      expect(ofA(after.rows.money_person_cycles), field).not.toHaveProperty(field);
    }
  });

  it('wires federal itemisation_rule_url, itemisation_threshold_cents, and withGiftFigures cleanly', () => {
    const scope = composeScope({
      scopes: [
        {
          scope: 'federal',
          topic_lines_live: false,
          window_rule: 'fec_period',
          cycles: [2026],
          itemisation_threshold_cents: 20_000,
          itemisation_rule_url:
            'https://www.fec.gov/help-candidates-and-committees/registering-candidate/',
        },
      ],
      ruleM: EMPTY_FUNDING_FILES.ruleM,
      currentCycle: 2026,
      summaryThrough: new Map([[2026, '2026-10-15']]),
      spendingThrough: new Map([[2026, '2026-10-15']]),
      now: NOW,
    });
    expect(scope.itemisation_rule_url).toBe(
      'https://www.fec.gov/help-candidates-and-committees/registering-candidate/',
    );

    const { personCycles } = buildWindows({
      cycles: [2026],
      currentCycle: 2026,
      today: '2026-10-20',
      legislators: [
        {
          personKey: 'bioguide:T000001',
          bioguideId: 'T000001',
          chamber: 'house',
          state: 'WA',
          district: '01',
          senateClass: null,
          fecIds: ['H6WA01001'],
          nameTokens: ['test', 'member'],
        },
      ],
      officeholders: [
        {
          personKey: 'bioguide:T000001',
          officeKey: 'us-house-wa-01',
          officeType: 'us-house',
        },
      ],
      filedCandidates: [],
      elections: [],
      certifiedSenate: new Set(),
      specials: [],
      links: [
        {
          source_key: 'bioguide:T000001|C00000001|2026',
          person_key: 'bioguide:T000001',
          scope: 'federal',
          cycle: 2026,
          filer_kind: 'fec_committee',
          fec_candidate_id: 'H6WA01001',
          fec_committee_id: 'C00000001',
          state_filer_id: null,
          committee_name: 'TEST FOR CONGRESS',
          fec_committee_type: 'H',
          fec_designation: 'P',
          link_kind: 'campaign',
          campaign_group: null,
          method: 'linked_committee_match',
          reviewed_on: null,
          checked_at: NOW,
        },
      ],
      unregistered: new Set(),
      checked: new Map(),
      candidateSummaries: new Map(),
      ccl: [],
      cm: new Map(),
      rows: [],
      itemisationThresholdCents: 20_000,
      now: NOW,
    });

    const cycleKey = 'bioguide:T000001|federal|2026';
    const validGifts = computeGiftFigures({
      distinctDonors: 5,
      amounts: [25_000, 30_000, 40_000, 50_000, 100_000],
      through: '2026-10-15',
    });
    const attached = withGiftFigures(
      emptyMoneyRows({ money_scopes: [scope], money_person_cycles: personCycles }),
      new Map([[cycleKey, validGifts]]),
    );
    const parsed = BMoneyPersonCycleSchema.parse(attached.money_person_cycles[0]);
    expect(parsed.itemisation_threshold_cents).toBe(20_000);
    expect(parsed.gift_donor_count).toBe(5);
    expect(parsed.gift_count).toBe(5);
    expect(parsed.gift_cents).toBe(245_000);
    expect(parsed.gift_median_cents).toBe(40_000);
    expect(parsed.gift_through).toBe('2026-10-15');
    expect(parsed.small_donor_cents).toBeNull();
  });
});
