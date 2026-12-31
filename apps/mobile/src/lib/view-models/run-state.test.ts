import type { FilingStatus } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { runStateFor } from './run-state';
import type { RunStateInput } from '@citizenrun/shared/pages/office-run';

const RETIRED_AT = '2026-10-01T00:00:00.000Z';

const FILING_STATUSES: readonly FilingStatus[] = [
  'not_open_yet',
  'open',
  'closed',
  'no_election',
  'opens_not_known',
  'dates_not_known',
];

function office(overrides: {
  placeholder?: boolean;
  endedOn?: string | null;
  retiredAt?: string | null;
  running?: boolean;
  filingStatus?: FilingStatus;
}): RunStateInput {
  return {
    placeholder: overrides.placeholder ?? false,
    endedOn: overrides.endedOn ?? null,
    retiredAt: overrides.retiredAt ?? null,
    filingStatus: overrides.filingStatus ?? 'open',
    viewer: { running: overrides.running ?? false },
  };
}

describe('runStateFor', () => {
  it('a placeholder cannot be run', () => {
    expect(
      runStateFor(office({ placeholder: true, retiredAt: RETIRED_AT, running: true }), true),
    ).toEqual({ runState: 'unavailable', runUnavailable: 'placeholder' });
  });

  it('a placeholder says the same of filing as its dates do', () => {
    const reasons = Object.fromEntries(
      FILING_STATUSES.map((filingStatus) => [
        filingStatus,
        runStateFor(office({ placeholder: true, filingStatus }), true).runUnavailable,
      ]),
    );
    expect(reasons).toEqual({
      // The closing day is known: only the steps are missing.
      not_open_yet: 'filingSteps',
      open: 'filingSteps',
      opens_not_known: 'filingSteps',
      closed: 'closed',
      no_election: 'placeholder',
      dates_not_known: 'placeholder',
    });
    // What is gone has no steps to wait for.
    for (const gone of [{ retiredAt: RETIRED_AT }, { endedOn: '2026-06-30' }]) {
      expect(runStateFor(office({ placeholder: true, ...gone }), true).runUnavailable).toBe(
        'placeholder',
      );
    }
  });

  it('a retired office cannot be run', () => {
    expect(runStateFor(office({ retiredAt: RETIRED_AT }), true)).toEqual({
      runState: 'unavailable',
      runUnavailable: 'retired',
    });
    // Retired comes before running, so an old declaration does not make it runnable.
    expect(runStateFor(office({ retiredAt: RETIRED_AT, running: true }), true)).toEqual({
      runState: 'unavailable',
      runUnavailable: 'retired',
    });
  });

  it('an answer without the last day of the government leaves the run open', () => {
    const older = office({});
    Reflect.deleteProperty(older, 'endedOn');
    expect(runStateFor(older, true)).toEqual(runStateFor(office({}), true));
    expect(runStateFor(older, true).runUnavailable).toBeNull();
  });

  it('nobody can start a run once the government has ended, and a runner reaches the plan', () => {
    const ended = { endedOn: '2026-06-30', retiredAt: RETIRED_AT };
    expect(runStateFor(office(ended), true)).toEqual({
      runState: 'unavailable',
      runUnavailable: 'ended',
    });
    // Before the nightly run retires it, too.
    expect(runStateFor(office({ endedOn: '2026-06-30' }), true)).toEqual({
      runState: 'unavailable',
      runUnavailable: 'ended',
    });
    expect(runStateFor(office({ ...ended, running: true }), true)).toEqual({
      runState: 'running',
      runUnavailable: null,
    });
  });

  it('a runner always reaches the plan', () => {
    expect(runStateFor(office({ running: true, filingStatus: 'closed' }), true)).toEqual({
      runState: 'running',
      runUnavailable: null,
    });
  });

  it('no election', () => {
    expect(runStateFor(office({ filingStatus: 'no_election' }), true)).toEqual({
      runState: 'unavailable',
      runUnavailable: 'noElection',
    });
  });

  it('a party seat that no one files for has no date to wait for', () => {
    for (const [partySelection, runUnavailable] of [
      ['caucus', 'caucus'],
      ['party_meeting', 'partyMeeting'],
      ['primary_ballot', 'noElection'],
    ] as const) {
      const seat = { ...office({ filingStatus: 'no_election' }), partySelection };
      expect(runStateFor(seat, true)).toEqual({ runState: 'unavailable', runUnavailable });
      expect(runStateFor({ ...seat, retiredAt: RETIRED_AT }, true).runUnavailable).toBe('retired');
      expect(runStateFor({ ...seat, viewer: { running: true } }, true).runState).toBe('running');
    }
  });

  it('filing closed', () => {
    expect(runStateFor(office({ filingStatus: 'closed' }), true)).toEqual({
      runState: 'unavailable',
      runUnavailable: 'closed',
    });
  });

  it('Run before filing opens', () => {
    const statuses: FilingStatus[] = ['not_open_yet', 'opens_not_known', 'dates_not_known'];
    for (const filingStatus of statuses) {
      expect(runStateFor(office({ filingStatus }), true), filingStatus).toEqual({
        runState: 'idle',
        runUnavailable: null,
      });
    }
  });

  it('open filing', () => {
    expect(runStateFor(office({ filingStatus: 'open' }), true)).toEqual({
      runState: 'idle',
      runUnavailable: null,
    });
  });

  it('never hidden', () => {
    let answers = 0;
    for (const filingStatus of FILING_STATUSES) {
      for (const placeholder of [false, true]) {
        for (const retiredAt of [null, RETIRED_AT]) {
          for (const running of [false, true]) {
            const answer = runStateFor(
              office({ filingStatus, placeholder, retiredAt, running }),
              true,
            );
            answers += 1;
            expect(answer.runState).not.toBe('hidden');
            // A reason exactly when Run is unavailable.
            expect(answer.runUnavailable === null).toBe(answer.runState !== 'unavailable');
          }
        }
      }
    }
    expect(answers).toBe(FILING_STATUSES.length * 8);
  });
});
