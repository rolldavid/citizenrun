import type { FollowListItem } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { createTagPickerPeople } from '../view-models/create.fixtures';
import { FOLLOWED_LIMIT, useFollowedTags } from './followed-tags';

const FOLLOWED_AT = '2026-05-01T12:00:00.000Z';
const USER = fixtureUser({ handle: 'test_bell', id: '01890000-0000-7000-8000-000000000702' });
const people = createTagPickerPeople.tagPicker.results.flatMap((result) =>
  result.kind === 'person' ? [result.person] : [],
);
const [LEE, ORTIZ] = people;
if (LEE === undefined || ORTIZ === undefined) throw new Error('two people');

const ITEMS: readonly FollowListItem[] = [
  { targetType: 'office', followedAt: FOLLOWED_AT, office: fixtureOfficeSummary() },
  { targetType: 'user', followedAt: FOLLOWED_AT, user: USER },
  { targetType: 'person', followedAt: FOLLOWED_AT, person: { ...ORTIZ, rosterOnly: true } },
  { targetType: 'person', followedAt: FOLLOWED_AT, person: { ...ORTIZ, retiredAt: FOLLOWED_AT } },
  { targetType: 'person', followedAt: FOLLOWED_AT, person: LEE },
];

let stub: ApiStub;
const PATH = '/v1/users/test_author/following';

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('whom the author follows', () => {
  it('is asked for once it is wanted, and holds who can be tagged and no office', async () => {
    const asked: string[] = [];
    stub.use([
      {
        method: 'GET',
        path: PATH,
        reply: (request) => {
          asked.push(request.query['limit'] ?? '');
          return json(200, { items: ITEMS, nextCursor: null });
        },
      },
    ]);
    let wanted = false;
    const hook = renderHookWithClient(() => useFollowedTags('test_author', wanted));
    await act(async () => {
      await Promise.resolve();
    });
    expect(asked).toEqual([]);
    expect(hook.result.current).toEqual([]);
    wanted = true;
    hook.rerender();
    await vi.waitFor(() => {
      expect(hook.result.current).toEqual([
        { kind: 'user', user: USER },
        { kind: 'person', person: LEE },
      ]);
    });
    expect(asked).toEqual([String(FOLLOWED_LIMIT)]);
  });

  it('is no one when it cannot be read, and is not asked for again', async () => {
    let asked = 0;
    stub.use([
      {
        method: 'GET',
        path: PATH,
        reply: () => {
          asked += 1;
          return apiError(503, 'unavailable');
        },
      },
    ]);
    const hook = renderHookWithClient(() => useFollowedTags('test_author', true));
    await vi.waitFor(() => {
      expect(asked).toBe(1);
    });
    expect(hook.result.current).toEqual([]);
  });
});
