import { describe, expect, it } from 'vitest';
import { playbook } from './playbook.ts';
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
