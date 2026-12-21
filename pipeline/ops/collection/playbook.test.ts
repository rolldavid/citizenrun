import { describe, expect, it } from 'vitest';
import { playbook, strategyFields } from './playbook.ts';
import type { Scope } from './playbook.ts';

const base: Scope = {
  state: 'OH',
  unit: 'county:39001',
  district: null,
  type: 'county-clerk',
  field: 'withHolder',
};
const fields = (
  'nonPlaceholder sized withHolder nonResultHolder headcountAgrees paySignal holderAndPay ' +
  'certifiedOutcome contestedMargin winnerLink priorLead upcoming track filingBasics voteTarget ' +
  'nonEstimated issues powers holderPayIssuesPowers holderBasicsAndTarget termLength termLimit ' +
  'electorate partisan bodyPage contact hours schedule meetings benefits unpaid citedPay citedAuthority ' +
  'eligibility filingDestination cutoffTime filingThreshold primaryEvidence nearHolder nearBasics ' +
  'nearThreshold occupied startDate termEnd seatLabel recentSource website licensedPhoto voteLinked ' +
  'yesNo issueLinked reviewedIssue fundingCycle sourcedRoster'
).split(' ');

describe('collection playbook', () => {
  it('returns ordered, distinct methods for each measured field', () => {
    for (const field of fields) {
      const { methods, rule, refreshDays } = playbook({ ...base, field });
      expect(rule).not.toBe('unknown-field');
      expect(refreshDays).toBeGreaterThan(0);
      expect(methods.length).toBeGreaterThan(0);
      expect([...new Set(methods)]).toEqual(methods);
      for (const method of [...methods, rule]) expect(method).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    }
    expect(playbook({ ...base, field: 'other' }).methods).toEqual(['scope-review']);
  });

  it('keeps independent rankings and distinguishes actual evidence by field', () => {
    playbook(base).methods.reverse();
    for (const field of ['withHolder', 'sourcedRoster']) {
      expect(playbook({ ...base, field }).methods).toEqual([
        'state-directory',
        'roster-page',
        'body-page',
      ]);
    }
    expect(playbook({ ...base, field: 'priorLead' }).rule).toBe('same-seat-sequence');
    expect(playbook({ ...base, field: 'winnerLink' }).rule).toBe('candidate-identity');
    expect(playbook({ ...base, field: 'issueLinked' }).methods).toContain('bill-version');
  });

  it.each([
    ['DC', 'city-council', 'anc-profile'],
    ['MO', 'county-clerk', 'official-manual'],
    ['MN', 'township-board', 'county-directory'],
    ['WI', 'county-row-other', 'court-directory'],
    ['WI', 'county-clerk', 'clerk-directory'],
    ['WI', 'school-board', 'district-roster'],
  ])('prioritizes the relevant %s %s source', (state, type, first) => {
    const query = { ...base, state, type };
    expect(playbook(query).methods[0]).toBe(first);
    expect(playbook(query).methods).toContain('roster-page');
    expect(playbook({ ...query, field: 'contestedMargin' }).methods[0]).toBe('certified-results');
  });

  it('leaves unavailable sources and unresolved geographies out of the holder path', () => {
    expect(playbook({ ...base, state: 'MN', type: 'township-officer' }).methods).not.toContain(
      'state-directory',
    );
    const wa = {
      ...base,
      state: 'WA',
      type: 'party-precinct-committee',
      unit: 'party:WA:53011:democratic',
    };
    for (const district of [null, 'county_approx:party:WA:53011:democratic']) {
      expect(playbook({ ...wa, district }).methods).toEqual(['precinct-map', 'unit-register']);
    }
    expect(playbook({ ...wa, district: 'tiger:vtd:53011000001' }).rule).toBe(
      'verify-boundary-and-term',
    );
    const pa = { ...wa, state: 'PA', field: 'sized', unit: 'party:PA:42101:democratic' };
    expect(playbook({ ...pa, district: 'tiger:vtd:42101000001' }).rule).toBe(
      'verify-two-seat-division',
    );
    expect(playbook({ ...pa, district: 'tiger:vtd:42003000001' }).rule).toBe(
      'verify-local-seat-count',
    );
  });
});

it.each([
  ['AZ', 'verify-party-registration-cutoff'],
  ['FL', 'verify-county-district-option'],
  ['IN', 'verify-party-primary-cycle'],
  ['MI', 'verify-county-delegate-allocation'],
  ['NJ', 'verify-representation-unit'],
])('checks the current allocation prerequisites for %s precinct offices', (state, rule) => {
  const query = { ...base, state, type: 'party-precinct-committee', district: 'tiger:vtd:fixture' };
  expect(playbook(query).rule).toBe(rule);
  expect(playbook({ ...query, district: null }).rule).toBe('resolve-party-unit-first');
  expect(playbook({ ...query, field: 'paySignal' }).rule).toBe('explicit-rate-period');
});

describe('office and field evidence', () => {
  const chair = {
    ...base,
    state: 'TX',
    type: 'party-committee',
    unit: 'party:TX:48201:democratic',
    district: 'county_approx:party:TX:48201:democratic',
    office: 'tx-harris-county-democratic-party-county-chair',
    seats: 1,
  };

  it('uses the two serving chair directories only for the matching single office', () => {
    const sc = {
      ...chair,
      state: 'SC',
      unit: 'party:SC:45001:democratic',
      district: 'county_approx:party:SC:45001:democratic',
      office: 'sc-abbeville-county-democratic-party-chairman',
    };
    for (const query of [chair, sc]) {
      expect(playbook(query).rule).toBe('verify-single-chair');
      expect(playbook(query).methods[0]).toBe('state-directory');
      for (const change of [
        { seats: 2 },
        { district: null },
        { office: query.office + '-alternate' },
        { office: 'sc-abbeville-county-democratic-party-state-committee-member' },
        { unit: query.unit.replace('democratic', 'republican') },
        { field: 'startDate' },
        { field: 'primaryEvidence' },
        { field: 'sized' },
      ])
        expect(playbook({ ...query, ...change }).methods).not.toContain('state-directory');
    }
    for (const field of ['nearBasics', 'certifiedOutcome', 'winnerLink', 'holderBasicsAndTarget']) {
      const plan = playbook({ ...sc, field });
      expect(plan.rule).toBe('verify-meeting-selection');
      expect(plan.methods).not.toContain('certified-results');
      expect(plan.methods).not.toContain('filing-notice');
    }
    expect(playbook({ ...chair, field: 'winnerLink' }).methods).toContain('candidate-register');
    expect(playbook({ ...chair, field: 'nearThreshold' }).methods).toContain('petition-form');
  });

  it('keeps unit resolution ahead of the primary ballot and separates appointment evidence', () => {
    const precinct = {
      ...base,
      state: 'MT',
      type: 'party-precinct-committee',
      unit: 'party:MT:30029:democratic',
    };
    for (const field of ['nearBasics', 'holderAndPay', 'sized', 'primaryEvidence', 'occupied'])
      expect(playbook({ ...precinct, field }).methods).toEqual(['precinct-map', 'unit-register']);
    const current = { ...precinct, district: 'tiger:vtd:30029000001' };
    expect(playbook(current).methods).toContain('appointment-order');
    expect(playbook({ ...current, field: 'certifiedOutcome' }).methods[0]).toBe('primary-canvass');
    expect(playbook({ ...current, field: 'primaryEvidence' }).methods).not.toContain(
      'appointment-order',
    );
    expect(playbook({ ...current, state: 'SD' }).rule).toBe('verify-delegate-or-committee');
  });

  it.each([
    ['IL', 'county-row-other', 'il-cook-county-clerk-of-the-circuit-court', 'court-directory'],
    ['WI', 'county-row-other', 'wi-dane-county-register-of-deeds', 'state-directory'],
    ['SD', 'sheriff', 'sd-clay-county-sheriff', 'official-manual'],
    ['CA', 'mayor', 'ca-example-mayor', 'state-directory'],
    ['VA', 'mayor', 'va-example-mayor', 'roster-page'],
    ['CO', 'water-district-board', 'co-example-board', 'roster-page'],
    ['TX', 'water-district-board', 'tx-example-board', 'district-roster'],
    ['TX', 'coop-board', 'tx-example-cooperative', 'roster-page'],
    ['CA', 'state-appellate-judge', 'ca-example-appellate-judge', 'court-directory'],
  ])(
    'selects %s %s sources without leaking the role lookup into results',
    (state, type, office, first) => {
      const query = { ...base, state, type, office };
      expect(playbook(query).methods[0]).toBe(first);
      expect(playbook({ ...query, field: 'certifiedOutcome' }).methods[0]).toBe(
        'certified-results',
      );
      expect(playbook({ ...query, field: 'holderAndPay' }).methods).toContain('pay-schedule');
      expect(playbook({ ...query, field: 'holderBasicsAndTarget' }).methods).toContain(
        'filing-notice',
      );
    },
  );

  it('distinguishes dated service, seat allocation, compensation and voting records', () => {
    const council = { ...base, type: 'city-council', state: 'NC' };
    expect(playbook(council).methods).not.toContain('state-directory');
    expect(playbook({ ...council, field: 'sized' }).methods[0]).toBe('state-directory');
    expect(playbook({ ...council, field: 'paySignal' }).methods[0]).toBe('salary-ordinance');
    expect(playbook({ ...council, field: 'voteLinked' }).methods[0]).toBe('minutes');
    expect(playbook({ ...council, seats: 4 }).rule).toBe('distinct-current-seats');
    expect(playbook({ ...council, state: 'PA', field: 'termEnd' }).rule).toBe(
      'verify-term-precision',
    );
    expect(playbook({ ...council, state: 'PA', field: 'startDate' }).methods).not.toContain(
      'state-directory',
    );
    expect(playbook({ ...base, type: 'trial-judge', field: 'upcoming' }).rule).toBe(
      'verify-retention-or-election',
    );
    expect(
      playbook({
        ...base,
        type: 'school-board',
        field: 'seatLabel',
        district: 'parent_fallback:district:one',
      }).rule,
    ).toBe('verify-district-boundary');
  });

  it('exposes the measured fields once and keeps cached rankings independent', () => {
    expect([...strategyFields].sort()).toEqual([...fields].sort());
    for (const field of strategyFields) {
      const query = { ...chair, field };
      const methods = playbook(query).methods;
      const original = [...new Set(methods)];
      methods.length = 0;
      expect(playbook(query).methods).toEqual(original);
    }
  });
});

it('routes only an eligible Ohio county, party and single precinct to the serving member reader', () => {
  const query = {
    state: 'OH',
    type: 'party-precinct-committee',
    unit: 'party:OH:39023:democratic',
    office: 'oh-clark-county-democratic-party-county-central-committee-member-precinct-example-a',
    seats: 1,
    district: 'tiger:vtd:39023001XYZ',
    field: 'sourcedRoster',
  };
  expect(playbook(query).methods[0]).toBe('state-directory');
  for (const change of [
    { seats: 2 },
    { unit: 'party:OH:39023:republican' },
    { district: 'tiger:vtd:39045001XYZ' },
    { field: 'nonPlaceholder' },
    { office: 'other' },
  ])
    expect(playbook({ ...query, ...change }).rule).not.toBe('verify-current-precinct-member');
});
