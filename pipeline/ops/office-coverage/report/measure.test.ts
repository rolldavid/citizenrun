import type { BElection, BFilingTrack, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { election, office, track } from '../../../bundle/testing/rows.ts';
import { fixtureTemplates } from './__fixtures__/zz-editions.fixtures.ts';
import { measureScope } from './measure.ts';
import type { MeasureContext, ScopeRows } from './measure.ts';

const AS_OF = new Date('2027-03-01T12:00:00.000Z');
const SOURCE = 'https://elections.example/fixture-guide';
const META = {
  source_url: SOURCE,
  quote: 'Fixture quote.',
  confidence: 'high' as const,
  // Within the official pages' target at AS_OF, so no value is past it.
  checked_at: '2027-03-01T00:00:00.000Z',
};

const CONTEXT: MeasureContext = {
  asOf: AS_OF,
  horizonDays: 730,
  levels: new Map([['city-council', 'local']]),
  templateFor: fixtureTemplates,
  coverageOffices: null,
};

function seat(slug: string): BOffice {
  return office(slug, {
    jurisdiction_key: 'fixture:city:zz-1',
    office_type_id: 'city-council',
    eligibility: [],
  });
}

function sourcedTrack(electionKey: string, extra: Partial<BFilingTrack> = {}): BFilingTrack {
  return track(electionKey, {
    source_key: `${electionKey}|${extra.track ?? 'nonpartisan'}`,
    opens_on: '2027-05-01',
    closes_on: '2027-06-01',
    fee_cents: 1_000,
    where_to_file: 'Fixture clerk',
    basis: 'scraped',
    confidence: 'high',
    checked_at: '2027-02-27T00:00:00.000Z',
    field_meta: { opens_on: META, closes_on: META, fee_cents: META, where_to_file: META },
    ...extra,
  });
}

function sourcedElection(slug: string, extra: Partial<BElection> = {}): BElection {
  return election(slug, '2027-11-02', { field_meta: { election_date: META }, ...extra });
}

function scope(rows: Partial<ScopeRows>): ScopeRows {
  return {
    state: 'ZZ',
    wholeState: true,
    jurisdictions: [],
    offices: [],
    elections: [],
    tracks: [],
    holders: [],
    namedPeople: new Set(),
    forms: [
      {
        source_key: 'ZZ|form',
        state: 'ZZ',
        office_type_id: null,
        jurisdiction_key: null,
        kind: 'declaration',
        ballot_line: null,
        title: 'Fixture form',
        source_url: SOURCE,
        asset: `../../assets/forms/${'c'.repeat(64)}.pdf`,
        sha256: 'c'.repeat(64),
        field_map: null,
        status: 'link_only',
        check_by_hand: false,
        checked_at: '2027-02-27T00:00:00.000Z',
      },
    ],
    financeReports: [],
    filings: null,
    campaignLinks: null,
    recordMembers: null,
    moneyCycles: null,
    inputs: {},
    ...rows,
  };
}

describe('measureScope', () => {
  it('counts a sourced zero fee as a supported route', () => {
    const general = sourcedElection('zz-council-1');
    const { ledger, seats } = measureScope(
      scope({
        offices: [seat('zz-council-1')],
        elections: [general],
        tracks: [sourcedTrack(general.source_key, { fee_cents: 0 })],
      }),
      CONTEXT,
    );
    expect(ledger.run.routes.supported).toBe(1);
    expect(ledger.run.requirements['run.cost']?.usable).toBe(1);
    expect(seats).toEqual({ 'zz-council-1': 'supported' });
  });

  it('never counts the incumbent route toward a newcomer, and a retention election has none', () => {
    const general = sourcedElection('zz-council-1');
    const retention = election('zz-judge-1', '2027-11-02', {
      kind: 'retention',
      source_key: 'zz-judge-1|2027-11-02|retention|',
      field_meta: { election_date: META },
    });
    const { ledger, seats } = measureScope(
      scope({
        offices: [seat('zz-council-1'), seat('zz-judge-1')],
        elections: [general, retention],
        tracks: [
          sourcedTrack(general.source_key, { track: 'incumbent' }),
          sourcedTrack(retention.source_key, { track: 'nonpartisan' }),
        ],
      }),
      CONTEXT,
    );
    expect(ledger.run.routes).toMatchObject({
      evaluated: 2,
      incumbent: 1,
      inapplicable: 1,
      applicable: 0,
      supported: 0,
    });
    expect(ledger.run.opportunities.by_status).toMatchObject({ inapplicable: 2 });
    expect(seats).toEqual({ 'zz-council-1': 'inapplicable', 'zz-judge-1': 'inapplicable' });
  });

  it('keeps an election with no track as no route, and lists it as a gap', () => {
    const general = sourcedElection('zz-council-1');
    const { ledger, gaps } = measureScope(
      scope({ offices: [seat('zz-council-1')], elections: [general] }),
      CONTEXT,
    );
    expect(ledger.run.opportunities.by_status.no_route).toBe(1);
    expect(ledger.run.opportunities.by_window.unannounced.no_route).toBe(1);
    expect(gaps.keys).toEqual(['zz-council-1|2027-11-02|general|no_route']);
  });

  it('counts a second route of the same kind once, as a duplicate', () => {
    const general = sourcedElection('zz-council-1');
    const first = sourcedTrack(general.source_key);
    const second = { ...first, source_key: `${first.source_key}|again` };
    const { ledger } = measureScope(
      scope({ offices: [seat('zz-council-1')], elections: [general], tracks: [first, second] }),
      CONTEXT,
    );
    expect(ledger.duplicates).toMatchObject({ filing_tracks: 0, routes: 1 });
    expect(ledger.run.routes.applicable).toBe(1);
  });

  it('leaves past and far elections out of the horizon, counted apart', () => {
    const past = sourcedElection('zz-council-1', {
      source_key: 'zz-council-1|2025-11-04|general|',
      election_date: '2025-11-04',
    });
    const far = sourcedElection('zz-council-1', {
      source_key: 'zz-council-1|2031-11-04|general|',
      election_date: '2031-11-04',
    });
    const { ledger, seats } = measureScope(
      scope({ offices: [seat('zz-council-1')], elections: [past, far] }),
      CONTEXT,
    );
    expect(ledger.run.elections).toEqual({ in_horizon: 0, past: 1, beyond_horizon: 1 });
    expect(seats['zz-council-1']).toBe('no_election');
  });

  it('reads no template as an unmeasured pre-filing step, never as missing', () => {
    const general = sourcedElection('zz-council-1');
    const { ledger } = measureScope(
      scope({
        offices: [seat('zz-council-1')],
        elections: [general],
        tracks: [sourcedTrack(general.source_key)],
      }),
      { ...CONTEXT, templateFor: () => null },
    );
    expect(ledger.run.requirements['run.pre_filing']).toMatchObject({ unmeasured: 1, missing: 0 });
    expect(ledger.run.routes).toMatchObject({ supported: 0, unmeasured_only: 1 });
    expect(ledger.run.templates).toEqual({ state: 0, none: 1, errors: 0 });
  });

  it('reports the source age of each route from its check time', () => {
    const general = sourcedElection('zz-council-1');
    const { ledger } = measureScope(
      scope({
        offices: [seat('zz-council-1')],
        elections: [general],
        tracks: [sourcedTrack(general.source_key)],
      }),
      CONTEXT,
    );
    expect(ledger.run.source_age).toEqual({
      n: 1,
      median_days: 2,
      p95_days: 2,
      checked_after_as_of: 0,
    });
  });
});
