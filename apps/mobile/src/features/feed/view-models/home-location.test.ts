import { expect, it, vi } from 'vitest';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { toastForLocation } from './home-location';

// The builder reaches the post feature's index, which draws screens a node test cannot load.
vi.mock('@/features/post', () => ({ canRepost: () => false }));

it('only warns about approximate locations, and explains uncovered territories', () => {
  const result = {
    outcome: 'matched' as const,
    territory: null,
    me: fixtureMe(),
    districts: [],
    officeCount: 0,
    exactDistrictCount: 0,
  };
  expect(toastForLocation({ kind: 'saved', precision: 'exact', result })).toBeNull();
  expect(toastForLocation({ kind: 'saved', precision: 'approx', result })).toEqual({
    kind: 'approximate',
  });
  expect(
    toastForLocation({
      kind: 'notCovered',
      territory: 'PR',
      result: { ...result, outcome: 'not_covered_yet', territory: 'PR' },
    }),
  ).toEqual({ kind: 'notCovered', territory: 'PR' });
});
it('maps device and API failures without repeating global rate notices', () => {
  for (const failure of ['blocked', 'denied', 'failed', 'services_off'] as const)
    expect(toastForLocation({ kind: 'failure', failure })).toEqual({ kind: 'location', failure });
  expect(toastForLocation({ kind: 'refused', code: 'outside_us' })).toEqual({ kind: 'usOnly' });
  expect(toastForLocation({ kind: 'refused', code: 'unavailable_in_state' })).toEqual({
    kind: 'stateUnavailable',
  });
  expect(toastForLocation({ kind: 'refused', code: 'rate_limited' })).toBeNull();
  expect(toastForLocation({ kind: 'unsupported' })).toBeNull();
});
