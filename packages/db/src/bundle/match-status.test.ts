import { describe, expect, it } from 'vitest';
import { candidacyStatusFromFilings } from './match-status.ts';

// T-candidacy_filings rule 5, every case.

const GONE = new Date('2027-01-15T06:00:00Z');

describe('candidacyStatusFromFilings', () => {
  it('all ballot filings gone gives withdrawn', () => {
    expect(
      candidacyStatusFromFilings('filed', [
        { status: 'filed', goneAt: GONE },
        { status: 'on_ballot', goneAt: GONE },
      ]),
    ).toBe('withdrawn');
  });

  it('a present withdrawn filing outranks a present filed one', () => {
    expect(
      candidacyStatusFromFilings('filed', [
        { status: 'filed', goneAt: null },
        { status: 'withdrawn', goneAt: null },
      ]),
    ).toBe('withdrawn');
  });

  it('advanced outranks on_ballot', () => {
    expect(
      candidacyStatusFromFilings('filed', [
        { status: 'on_ballot', goneAt: null },
        { status: 'advanced', goneAt: null },
      ]),
    ).toBe('advanced');
  });

  it('disqualified outranks every other present ballot status', () => {
    expect(
      candidacyStatusFromFilings('on_ballot', [
        { status: 'qualified', goneAt: null },
        { status: 'disqualified', goneAt: null },
        { status: 'withdrawn', goneAt: null },
      ]),
    ).toBe('disqualified');
  });

  it('a gone ballot filing beside a present one is ignored', () => {
    expect(
      candidacyStatusFromFilings('filed', [
        { status: 'withdrawn', goneAt: GONE },
        { status: 'qualified', goneAt: null },
      ]),
    ).toBe('qualified');
  });

  it('only a present committee filing gives committee_registered', () => {
    expect(
      candidacyStatusFromFilings('filed', [{ status: 'committee_registered', goneAt: null }]),
    ).toBe('committee_registered');
  });

  it('a gone committee filing alone gives withdrawn', () => {
    expect(
      candidacyStatusFromFilings('committee_registered', [
        { status: 'committee_registered', goneAt: GONE },
      ]),
    ).toBe('withdrawn');
  });

  it('a committee filing that outlives every ballot filing does not keep the candidacy open', () => {
    expect(
      candidacyStatusFromFilings('filed', [
        { status: 'committee_registered', goneAt: null },
        { status: 'filed', goneAt: GONE },
      ]),
    ).toBe('withdrawn');
  });

  it('won and lost never change', () => {
    const filings = [{ status: 'filed' as const, goneAt: GONE }];
    expect(candidacyStatusFromFilings('won', filings)).toBe('won');
    expect(candidacyStatusFromFilings('lost', filings)).toBe('lost');
    expect(candidacyStatusFromFilings('won', [{ status: 'withdrawn', goneAt: null }])).toBe('won');
  });
});
