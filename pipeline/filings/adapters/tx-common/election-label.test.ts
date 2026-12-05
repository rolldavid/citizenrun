import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../types.ts';
import { txParseContext } from '../tx-sos/__fixtures__/zz-parse-context.fixtures.ts';
import { parseTxElectionLabel, resolveTxElection } from './election-label.ts';

// No Texas election label has been recorded yet (the application answered with a challenge), so
// the labels below are written in the test in the forms the rules read, over the real election
// dates of the parse context.
describe('parseTxElectionLabel', () => {
  it('reads a party primary', () => {
    expect(parseTxElectionLabel('2028 REPUBLICAN PRIMARY ELECTION')).toEqual({
      year: 2028,
      kind: 'primary',
      party: 'republican',
      date: null,
    });
    expect(parseTxElectionLabel('2026 Libertarian Primary')).toEqual({
      year: 2026,
      kind: 'primary',
      party: 'libertarian',
      date: null,
    });
    expect(parseTxElectionLabel('2026 GREEN PRIMARY')?.party).toBe('green');
  });

  it('a primary runoff', () => {
    expect(parseTxElectionLabel('2026 DEMOCRATIC PRIMARY RUNOFF ELECTION')).toEqual({
      year: 2026,
      kind: 'primary_runoff',
      party: 'democratic',
      date: null,
    });
  });

  it('a primary with no party word before PRIMARY has no party', () => {
    expect(parseTxElectionLabel('2028 JOINT PRIMARY ELECTION')).toEqual({
      year: 2028,
      kind: 'primary',
      party: null,
      date: null,
    });
    expect(parseTxElectionLabel('PRIMARY 2028')?.party).toBeNull();
  });

  it('reads the general, runoff, special, uniform and constitutional amendment forms', () => {
    expect(parseTxElectionLabel('2026 GENERAL ELECTION')).toEqual({
      year: 2026,
      kind: 'general',
      party: null,
      date: null,
    });
    expect(parseTxElectionLabel('2026 RUNOFF ELECTION')?.kind).toBe('general_runoff');
    expect(parseTxElectionLabel('2027 SPECIAL ELECTION')?.kind).toBe('special');
    expect(parseTxElectionLabel('2027 UNIFORM ELECTION')?.kind).toBe('general');
    expect(parseTxElectionLabel('2027 CONSTITUTIONAL AMENDMENT ELECTION')?.kind).toBe('general');
  });

  it('a label with a date', () => {
    expect(parseTxElectionLabel('November 3, 2026 General Election')).toEqual({
      year: 2026,
      kind: 'general',
      party: null,
      date: '2026-11-03',
    });
    expect(parseTxElectionLabel('5/1/2027 Uniform Election')).toEqual({
      year: 2027,
      kind: 'general',
      party: null,
      date: '2027-05-01',
    });
    expect(parseTxElectionLabel('March 3, 2026 Republican Primary')).toEqual({
      year: 2026,
      kind: 'primary',
      party: 'republican',
      date: '2026-03-03',
    });
  });

  it('an unreadable label gives null', () => {
    expect(parseTxElectionLabel('Candidate Information')).toBeNull();
    expect(parseTxElectionLabel('2028')).toBeNull();
    expect(parseTxElectionLabel('GENERAL ELECTION')).toBeNull();
    expect(parseTxElectionLabel('')).toBeNull();
  });
});

describe('resolveTxElection', () => {
  it('with an office, takes that office election of the label', () => {
    expect(
      resolveTxElection(
        parseTxElectionLabel('2026 GENERAL ELECTION'),
        'tx-texas-governor',
        txParseContext,
      ),
    ).toEqual({ date: '2026-11-03', kind: 'general', party: null });
    expect(
      resolveTxElection(
        parseTxElectionLabel('2026 REPUBLICAN PRIMARY RUNOFF'),
        'tx-texas-governor',
        txParseContext,
      ),
    ).toEqual({ date: '2026-05-26', kind: 'primary_runoff', party: 'republican' });
  });

  it('with an office that has no such election gives null', () => {
    expect(
      resolveTxElection(
        parseTxElectionLabel('2026 GENERAL ELECTION'),
        'tx-texas-u-s-senator-class-1',
        txParseContext,
      ),
    ).toBeNull();
    // A party the office has no primary for.
    expect(
      resolveTxElection(
        parseTxElectionLabel('2026 LIBERTARIAN PRIMARY'),
        'tx-texas-governor',
        txParseContext,
      ),
    ).toBeNull();
    // A label date that is not the office's election date.
    expect(
      resolveTxElection(
        parseTxElectionLabel('November 10, 2026 General Election'),
        'tx-texas-governor',
        txParseContext,
      ),
    ).toBeNull();
  });

  it('resolveTxElection without an office takes the shared date', () => {
    expect(
      resolveTxElection(
        parseTxElectionLabel('2028 REPUBLICAN PRIMARY ELECTION'),
        null,
        txParseContext,
      ),
    ).toEqual({ date: '2028-03-07', kind: 'primary', party: 'republican' });
    expect(
      resolveTxElection(parseTxElectionLabel('2026 GENERAL ELECTION'), null, txParseContext),
    ).toEqual({ date: '2026-11-03', kind: 'general', party: null });
  });

  it('resolveTxElection with two dates gives null', () => {
    // A second 2026 general on another date, added for the test beside the real rows.
    const twoDates: ParseContext = {
      ...txParseContext,
      elections: [
        ...txParseContext.elections,
        {
          key: 'zz-fixture-second-general',
          officeSlug: 'tx-texas-state-house-district-134',
          date: '2026-11-10',
          kind: 'general',
          party: null,
        },
      ],
    };
    const label = parseTxElectionLabel('2026 GENERAL ELECTION');
    expect(resolveTxElection(label, null, twoDates)).toBeNull();
    // The label's own date settles it.
    expect(
      resolveTxElection(parseTxElectionLabel('11/3/2026 General Election'), null, twoDates),
    ).toEqual({ date: '2026-11-03', kind: 'general', party: null });
  });

  it('a null label gives null', () => {
    expect(resolveTxElection(null, 'tx-texas-governor', txParseContext)).toBeNull();
    expect(resolveTxElection(null, null, txParseContext)).toBeNull();
  });
});
