import {
  BCampaignLinkSchema,
  BContactPointSchema,
  BDistrictSchema,
  BElectionSchema,
  BFinanceReportDeadlineSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BResultSchema,
  campaignLinkSourceKey,
  contactPointKey,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { StageId } from '../lib/runner.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import {
  MAX_CONSECUTIVE_FALLBACK_DAYS,
  MAX_FALLBACK_STATES,
  acceptedFullVersion,
  applyAdditiveFallbacks,
  applyStateFallbacks,
  evaluateFallbackPolicy,
} from './fallback.ts';

function stateRows(state: string, suffix: string, sharedPersonName: string): AssembledRows {
  const rows = emptyRows();
  const jurKey = `state:${state}`;
  const distKey = `tiger:state:${state}`;
  const offKey = `${state.toLowerCase()}-governor`;
  const elecKey = `${offKey}|2026-11-03|general|`;
  const localPerson = `openstates:${state.toLowerCase()}-p1`;
  const sharedPerson = 'openstates:shared-p0';

  rows.jurisdictions = [
    BJurisdictionSchema.parse({
      source_key: jurKey,
      kind: 'state',
      name: `${state} State ${suffix}`,
      state,
      census_id: null,
      parent_key: null,
      population: 100_000,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: -80,
      label_lat: 35,
      field_meta: {},
    }),
  ];
  rows.districts = [
    BDistrictSchema.parse({
      source_key: distKey,
      jurisdiction_key: jurKey,
      name: `${state} Statewide`,
      level: 'state',
      geometry_quality: 'exact',
      geom_hash: '0'.repeat(64),
      population: 100_000,
      population_18: 80_000,
      lean: null,
      lean_basis: null,
      field_meta: {},
    }),
  ];
  rows.offices = [
    BOfficeSchema.parse({
      source_key: offKey,
      slug: offKey,
      office_type_id: 'governor',
      jurisdiction_key: jurKey,
      district_key: distKey,
      title: `${state} Governor ${suffix}`,
      placeholder: false,
      seats: 1,
      body_size: null,
      seats_up_next: null,
      vacant_seats_up_next: null,
      term_years: 4,
      term_limit_terms: null,
      partisan: true,
      party_selection: null,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      field_meta: {},
    }),
  ];
  rows.elections = [
    BElectionSchema.parse({
      source_key: elecKey,
      office_key: offKey,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      deadline_conflict: null,
      field_meta: {},
    }),
  ];
  rows.people = [
    BPersonSchema.parse({
      source_key: localPerson,
      slug: `${state.toLowerCase()}-holder`,
      name: `${state} Holder ${suffix}`,
      first_name: state,
      middle_name: null,
      last_name: `Holder ${suffix}`,
      suffix: null,
      party: 'democratic',
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: localPerson, datasets: ['openstates'] },
    }),
    BPersonSchema.parse({
      source_key: sharedPerson,
      slug: 'shared-holder',
      name: sharedPersonName,
      first_name: 'Shared',
      middle_name: null,
      last_name: 'Holder',
      suffix: null,
      party: 'republican',
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: sharedPerson, datasets: ['openstates'] },
    }),
  ];
  rows.person_aliases = [
    BPersonAliasSchema.parse({
      source_key: `${localPerson}|${state} Holder ${suffix}`,
      person_key: localPerson,
      alias: `${state} Holder ${suffix}`,
    }),
  ];
  rows.officeholders = [
    BOfficeholderSchema.parse({
      source_key: `${offKey}|${localPerson}|`,
      office_key: offKey,
      person_key: localPerson,
      seat_label: null,
      since: '2025-01-01',
      until: null,
      term_end: '2029-01-01',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {},
    }),
    BOfficeholderSchema.parse({
      source_key: `${offKey}|${sharedPerson}|`,
      office_key: offKey,
      person_key: sharedPerson,
      seat_label: null,
      since: '2025-01-01',
      until: null,
      term_end: '2029-01-01',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {},
    }),
  ];
  return rows;
}

function mergeTwo(a: AssembledRows, b: AssembledRows): AssembledRows {
  const out = emptyRows();
  out.jurisdictions = [...a.jurisdictions, ...b.jurisdictions];
  out.districts = [...a.districts, ...b.districts];
  out.offices = [...a.offices, ...b.offices];
  out.elections = [...a.elections, ...b.elections];
  const peopleByKey = new Map([...a.people, ...b.people].map((p) => [p.source_key, p]));
  out.people = [...peopleByKey.values()];
  out.person_aliases = [...a.person_aliases, ...b.person_aliases];
  out.officeholders = [...a.officeholders, ...b.officeholders];
  return out;
}

describe('per-state bundle fallback', () => {
  it('replaces a failed state with accepted rows while preserving fresh rows of other states and multi-state people', () => {
    const accepted = mergeTwo(
      stateRows('LA', 'accepted', 'Shared Old'),
      stateRows('WA', 'accepted', 'Shared Old'),
    );
    const next = mergeTwo(
      stateRows('LA', 'broken', 'Shared Broken'),
      stateRows('WA', 'fresh', 'Shared Fresh'),
    );

    const spliced = applyStateFallbacks(next, accepted, new Set(['LA']));

    expect(spliced.offices.find((o) => o.source_key === 'la-governor')?.title).toBe(
      'LA Governor accepted',
    );
    expect(spliced.offices.find((o) => o.source_key === 'wa-governor')?.title).toBe(
      'WA Governor fresh',
    );
    expect(spliced.people.find((p) => p.source_key === 'openstates:la-p1')?.name).toBe(
      'LA Holder accepted',
    );
    expect(spliced.people.find((p) => p.source_key === 'openstates:wa-p1')?.name).toBe(
      'WA Holder fresh',
    );
    // Person holding office in both LA (failed) and WA (good) keeps WA's fresh copy.
    expect(spliced.people.find((p) => p.source_key === 'openstates:shared-p0')?.name).toBe(
      'Shared Fresh',
    );
  });

  it('allows up to 10 fallback states and refuses strictly more than 10', () => {
    const ten = new Map(
      ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA'].map((s) => [
        s,
        [`calendar_stale:${s}:s02-known/s04-expand`],
      ]),
    );
    const atLimit = evaluateFallbackPolicy({ states: {} }, ten, '2026-12-28');
    expect(MAX_FALLBACK_STATES).toBe(10);
    expect(atLimit.allowed).toBe(true);
    expect(atLimit.tooManyStates).toBe(false);

    const eleven = new Map([...ten, ['HI', ['calendar_stale:HI:s02-known/s04-expand']]]);
    const overLimit = evaluateFallbackPolicy({ states: {} }, eleven, '2026-12-28');
    expect(overLimit.allowed).toBe(false);
    expect(overLimit.tooManyStates).toBe(true);
  });

  it('raises a consecutive-day alarm at 3 days without refusing the whole country and resets after a healthy day', () => {
    expect(MAX_CONSECUTIVE_FALLBACK_DAYS).toBe(3);
    const failLa = new Map([['LA', ['calendar_stale:LA:s02-known/s04-expand']]]);

    const day1 = evaluateFallbackPolicy({ states: {} }, failLa, '2026-12-28');
    expect(day1.allowed).toBe(true);
    expect(day1.exceededStates).toEqual([]);
    expect(day1.streaks.get('LA')).toBe(1);

    // Same-day rerun does not advance the consecutive-day counter.
    const day1Again = evaluateFallbackPolicy(day1.nextHistory, failLa, '2026-12-28');
    expect(day1Again.allowed).toBe(true);
    expect(day1Again.streaks.get('LA')).toBe(1);

    const day2 = evaluateFallbackPolicy(day1.nextHistory, failLa, '2026-12-29');
    expect(day2.allowed).toBe(true);
    expect(day2.exceededStates).toEqual([]);
    expect(day2.streaks.get('LA')).toBe(2);

    const day3 = evaluateFallbackPolicy(day2.nextHistory, failLa, '2026-12-30');
    expect(day3.allowed).toBe(true);
    expect(day3.tooManyStates).toBe(false);
    expect(day3.exceededStates).toEqual(['LA']);
    expect(day3.streaks.get('LA')).toBe(3);

    // A healthy day clears LA's streak so a later failure restarts at day 1.
    const healthy = evaluateFallbackPolicy(day2.nextHistory, new Map(), '2026-12-30');
    expect(healthy.nextHistory.states).toEqual({});
    const restarted = evaluateFallbackPolicy(healthy.nextHistory, failLa, '2026-12-31');
    expect(restarted.allowed).toBe(true);
    expect(restarted.exceededStates).toEqual([]);
    expect(restarted.streaks.get('LA')).toBe(1);
  });

  it('uses the last known accepted full version even when the load receipt is stale', () => {
    const report = {
      checked_at: '2026-12-21T17:00:00.000Z',
      loads: [
        {
          kind: 'full' as const,
          latest: '20261221T150000Z-full',
          status: 'loaded' as const,
          failed_gate: null,
          active: {
            version: '20261221T150000Z-full',
            loaded_at: '2026-12-21T16:00:00.000Z',
            rows: { offices: 100 },
          },
        },
      ],
    };
    expect(acceptedFullVersion({ status: 'ok', report })).toBe('20261221T150000Z-full');
    expect(acceptedFullVersion({ status: 'stale', report })).toBe('20261221T150000Z-full');
    expect(acceptedFullVersion({ status: 'stale', report: null })).toBeNull();
    expect(acceptedFullVersion({ status: 'missing', report: null })).toBeNull();
    expect(acceptedFullVersion({ status: 'invalid', report: null })).toBeNull();
    expect(acceptedFullVersion({ status: 'future', report: null })).toBeNull();
  });

  it('carries forward accepted additive rows and fields for held optional stages without touching other states', () => {
    const accepted = mergeTwo(
      stateRows('TX', 'v1', 'Shared v1'),
      stateRows('OH', 'v1', 'Shared v1'),
    );
    const txHolder = accepted.officeholders.find((h) => h.office_key === 'tx-governor');
    expect(txHolder).toBeDefined();
    if (txHolder === undefined) return;
    accepted.officeholders = accepted.officeholders.map((h) =>
      h.source_key === txHolder.source_key
        ? {
            ...h,
            cash_on_hand_cents: 500_000,
            cash_as_of: '2026-10-15',
            cash_source_url: 'https://example.gov/tx/finance',
          }
        : h,
    );
    accepted.districts = accepted.districts.map((d) =>
      d.source_key === 'tiger:state:TX' ? { ...d, lean: 4.5, lean_basis: 'pres_2024' } : d,
    );
    accepted.results = [
      BResultSchema.parse({
        source_key: 'tx-governor|2024-11-05|general|',
        office_key: 'tx-governor',
        election_key: null,
        election_date: '2024-11-05',
        kind: 'general',
        party: null,
        turnout_class: 'presidential_general',
        total_votes: 1000,
        winner_votes: 600,
        margin_votes: 200,
        contested: true,
        candidates: [{ name: 'TX Winner', party: null, votes: 600, winner: true }],
        certified: true,
        source_url: 'https://example.gov/tx/results',
        checked_at: '2026-11-01T00:00:00.000Z',
      }),
    ];
    accepted.finance_report_deadlines = [
      BFinanceReportDeadlineSchema.parse({
        source_key: 'TX|state|cal|none|tx_semiannual|2026-07-15',
        state: 'TX',
        level: 'state',
        office_type_ids: ['governor'],
        election_date: null,
        election_kind: null,
        rule_id: 'tx_semiannual',
        name: 'Semiannual',
        due_on: '2026-07-15',
        period_start: '2026-01-01',
        period_end: '2026-06-30',
        filed_with: 'state_agency',
        agency_name: 'Texas Ethics Commission',
        citation: 'Tex. Elec. Code § 254.063',
        source_url: 'https://example.gov/tx/ethics',
        quote: 'Semiannual reports are due July 15.',
        calendar_source_url: 'https://example.gov/tx/calendar',
        calendar_agrees: true,
        checked_at: '2026-11-01T00:00:00.000Z',
        field_meta: {},
      }),
    ];
    accepted.campaign_links = [
      BCampaignLinkSchema.parse({
        source_key: campaignLinkSourceKey('openstates:tx-p1', 'website', 'https://tx.example.org'),
        subject_key: 'openstates:tx-p1',
        kind: 'website',
        url: 'https://tx.example.org',
        source_kind: 'state_list',
        source_url: 'https://example.gov/tx/candidates',
        reachable: true,
        checked_at: '2026-11-01T00:00:00.000Z',
        field_meta: {},
      }),
    ];
    const txContactFields = {
      owner_kind: 'office' as const,
      owner_key: 'tx-governor',
      kind: 'contact_page' as const,
      label: 'Governor office',
      value: 'https://gov.texas.gov/contact',
      source_id: 'tx-gov-site',
      source_url: 'https://gov.texas.gov/contact',
      quote: 'Contact the Office of the Governor',
      checked_at: '2026-11-01',
      confirmation: 'single_source' as const,
      agreeing_sources: [],
    };
    accepted.contact_points = [
      BContactPointSchema.parse({
        ...txContactFields,
        source_key: contactPointKey(txContactFields),
      }),
    ];

    const next = mergeTwo(stateRows('TX', 'v2', 'Shared v2'), stateRows('OH', 'v2', 'Shared v2'));
    const heldByState = new Map<string, ReadonlySet<StageId>>([
      [
        'TX',
        new Set<StageId>([
          's07-results',
          's07-money',
          's11-lean',
          's05-finance-reports',
          's08-campaign-links',
          's09-contacts',
        ]),
      ],
    ]);

    const { rows } = applyAdditiveFallbacks(next, accepted, heldByState);
    // TX keeps its fresh v2 office title while carrying forward all held additive data.
    expect(rows.offices.find((o) => o.source_key === 'tx-governor')?.title).toBe('TX Governor v2');
    expect(rows.offices.find((o) => o.source_key === 'oh-governor')?.title).toBe('OH Governor v2');
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]?.office_key).toBe('tx-governor');
    expect(rows.finance_report_deadlines).toHaveLength(1);
    expect(rows.campaign_links).toHaveLength(1);
    expect(rows.contact_points).toHaveLength(1);
    expect(
      rows.officeholders.find((h) => h.source_key === txHolder.source_key)?.cash_on_hand_cents,
    ).toBe(500_000);
    expect(rows.districts.find((d) => d.source_key === 'tiger:state:TX')?.lean).toBe(4.5);
    expect(rows.districts.find((d) => d.source_key === 'tiger:state:OH')?.lean).toBeNull();
  });
});
