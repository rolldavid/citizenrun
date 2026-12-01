import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';

import type { OfficeActions } from '@/lib/view-models/common.types';

import { presentRunSlot } from './present-run-slot';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

describe('presentRunSlot', () => {
  it('no hidden Run', () => {
    // Run is idle, running or unavailable with its reason, and nothing else.
    expectTypeOf<OfficeActions['runState']>().toEqualTypeOf<'idle' | 'running' | 'unavailable'>();
    expectTypeOf<ReturnType<typeof presentRunSlot>['state']>().toEqualTypeOf<
      'idle' | 'running' | 'unavailable'
    >();
    // Idle and running carry no label, whatever reason is left beside them.
    expect(presentRunSlot({ runState: 'idle', runUnavailable: null }, t)).toEqual({
      state: 'idle',
    });
    expect(presentRunSlot({ runState: 'running', runUnavailable: null }, t)).toEqual({
      state: 'running',
    });
    expect(presentRunSlot({ runState: 'idle', runUnavailable: 'closed' }, t)).toEqual({
      state: 'idle',
    });
    expect(presentRunSlot({ runState: 'running', runUnavailable: 'closed' }, t)).toEqual({
      state: 'running',
    });
    // Each reason gives its slot and its own words from the catalog.
    const labels = (
      [
        ['placeholder', 'No filing details yet'],
        ['retired', 'No longer listed'],
        ['noElection', 'No election scheduled'],
        ['closed', 'Filing closed'],
      ] as const
    ).map(([reason, label]) => ({
      got: presentRunSlot({ runState: 'unavailable', runUnavailable: reason }, t),
      want: { state: 'unavailable', label },
    }));
    for (const { got, want } of labels) {
      expect(got).toEqual(want);
    }
  });

  it('unavailable needs a reason', () => {
    expect(() => presentRunSlot({ runState: 'unavailable', runUnavailable: null }, t)).toThrow(
      'An unavailable Run needs its reason.',
    );
  });
});
