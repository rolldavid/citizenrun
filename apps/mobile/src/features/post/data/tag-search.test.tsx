import type { PersonSummary, SearchResult } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useTagSearch } from './tag-search';

const OFFICE_A = fixtureOfficeSummary();
const OFFICE_B = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000941',
  slug: 'zz-fixture-city-city-council-ward-3',
  title: 'City Council, Ward 3',
});
const USER = fixtureUser({ handle: 'test_bell', id: '01890000-0000-7000-8000-000000000702' });
const OTHER_USER = fixtureUser({ handle: 'will_bell', id: '01890000-0000-7000-8000-000000000703' });

function officesOf(...offices: (typeof OFFICE_A)[]): SearchResult {
  return {
    searchId: null,
    intent: 'name',
    powers: [],
    items: offices.map((office) => ({ kind: 'office', office, via: 'name', powerId: null })),
  };
}

function usersOf(...users: (typeof USER)[]): SearchResult {
  return {
    searchId: null,
    intent: 'name',
    powers: [],
    items: users.map((user) => ({ kind: 'user', user })),
  };
}

function resultOf(...parts: SearchResult[]): SearchResult {
  return { ...officesOf(), items: parts.flatMap((part) => part.items) };
}

const LEE: PersonSummary = {
  id: '01890000-0000-7000-8000-000000000921',
  slug: 'fixture-candidate-lee',
  name: 'Fixture Candidate Lee',
  party: null,
  partyLabel: {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  photo: null,
  photoCredit: null,
  claimed: true,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};
const ROSTER: PersonSummary = {
  ...LEE,
  id: '01890000-0000-7000-8000-000000000923',
  slug: 'fixture-roster-person',
  name: 'Fixture Roster Person',
  rosterOnly: true,
};

function peopleOf(...people: PersonSummary[]): SearchResult {
  return {
    searchId: null,
    intent: 'name',
    powers: [],
    items: people.map((person) => ({ kind: 'person', person, office: null, officeStatus: null })),
  };
}

let stub: ApiStub;

function searchRoute(answer: (query: Readonly<Record<string, string>>) => StubReply): void {
  stub.use([{ method: 'GET', path: '/v1/search', reply: (request) => answer(request.query) }]);
}

/** Moves the fake clock, then lets the answers and the queries' notifications arrive. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the tag search', () => {
  it('nothing below two characters', async () => {
    searchRoute(() => json(200, officesOf(OFFICE_A)));
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange(' a ');
    });
    await advance(400);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.results).toEqual([]);
    expect(stub.requests).toHaveLength(0);
  });

  it('a handle prefix of one character asks nothing', async () => {
    searchRoute(() => json(200, usersOf(USER)));
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('@a');
    });
    await advance(400);
    expect(hook.result.current.status).toBe('idle');
    expect(stub.requests).toHaveLength(0);
  });

  it("offices, people and users in the API's order after 300 ms", async () => {
    searchRoute((query) =>
      query.type === 'all'
        ? json(200, resultOf(peopleOf(LEE, ROSTER), officesOf(OFFICE_A, OFFICE_B), usersOf(USER)))
        : json(200, usersOf(USER, OTHER_USER)),
    );
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('fix');
    });
    await advance(299);
    expect(stub.requests).toHaveLength(0);
    await advance(1);

    expect(stub.requests.map((request) => request.query)).toEqual([
      { q: 'fix', type: 'all', limit: '10' },
      { q: 'fix', type: 'user', limit: '10' },
    ]);
    expect(hook.result.current.status).toBe('ready');
    // A roster-only person is never offered as a tag.
    expect(hook.result.current.results).toEqual([
      { kind: 'person', person: LEE },
      { kind: 'office', office: OFFICE_A },
      { kind: 'office', office: OFFICE_B },
      { kind: 'user', user: USER },
      // An account that the search of everything left out.
      { kind: 'user', user: OTHER_USER },
    ]);
  });

  it('people alone make the picker ready', async () => {
    searchRoute((query) =>
      query.type === 'all' ? json(200, peopleOf(LEE)) : json(200, officesOf()),
    );
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('lee');
    });
    await advance(300);
    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.results).toEqual([{ kind: 'person', person: LEE }]);
  });

  it('a person comes with the office they hold or run for, and with no other', async () => {
    const office = {
      id: OFFICE_A.id,
      slug: OFFICE_A.slug,
      title: OFFICE_A.title,
      state: OFFICE_A.state,
      jurisdictionName: OFFICE_A.jurisdiction.name,
      retiredAt: null,
    };
    const past = { ...LEE, id: '01890000-0000-7000-8000-000000000924' };
    searchRoute((query) =>
      query.type === 'all'
        ? json(200, {
            ...peopleOf(),
            items: [
              { kind: 'person', person: LEE, office, officeStatus: 'holds' },
              { kind: 'person', person: past, office, officeStatus: null },
            ],
          })
        : json(200, officesOf()),
    );
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('lee');
    });
    await advance(300);
    expect(hook.result.current.results).toEqual([
      { kind: 'person', person: LEE, office: { office, status: 'holds' } },
      { kind: 'person', person: past },
    ]);
  });

  it('waits for the last keystroke', async () => {
    searchRoute(() => json(200, officesOf()));
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('fi');
    });
    await advance(200);
    act(() => {
      hook.result.current.onQueryChange('fixt');
    });
    await advance(400);
    expect(stub.requests.map((request) => request.query.q)).toEqual(['fixt', 'fixt']);
  });

  it('an older answer is dropped', async () => {
    let releaseOld: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    const stubbed = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const href =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(href, 'http://api.test');
      if (url.searchParams.get('q') === 'old') await held;
      return stubbed(input, init);
    });
    searchRoute((query) =>
      query.q === 'old' ? json(200, officesOf(OFFICE_A)) : json(200, officesOf(OFFICE_B)),
    );
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('old');
    });
    await advance(300);
    act(() => {
      hook.result.current.onQueryChange('new');
    });
    await advance(300);
    const ids = () =>
      hook.result.current.results.map((result) =>
        result.kind === 'office' ? result.office.id : null,
      );
    expect(ids()).toEqual([OFFICE_B.id]);
    releaseOld();
    await advance(10);
    expect(ids()).toEqual([OFFICE_B.id]);
  });

  it('empty when both are empty', async () => {
    searchRoute((query) => (query.type === 'all' ? json(200, officesOf()) : json(200, usersOf())));
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('zzz');
    });
    await advance(300);
    expect(hook.result.current.status).toBe('empty');
    expect(hook.result.current.results).toEqual([]);
  });

  it('loading until both answer', async () => {
    searchRoute((query) =>
      query.type === 'all' ? json(200, officesOf(OFFICE_A)) : { kind: 'hang' },
    );
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('fix');
    });
    await advance(300);
    expect(hook.result.current.status).toBe('loading');
  });

  it("a failed query leaves the other's results", async () => {
    searchRoute((query) =>
      query.type === 'all' ? json(200, officesOf(OFFICE_A)) : apiError(500, 'internal'),
    );
    const hook = renderHookWithClient(() => useTagSearch());
    act(() => {
      hook.result.current.onQueryChange('fix');
    });
    await advance(300);
    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.results).toEqual([{ kind: 'office', office: OFFICE_A }]);
    // Nothing is retried on its own.
    await advance(5000);
    expect(stub.requests).toHaveLength(2);
  });
});
