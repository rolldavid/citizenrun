import type { PersonDetail } from '@citizenrun/shared';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { personOfficeholder } from '@/features/profile/view-models/person.fixtures';
import type { PersonFirst } from '@/features/profile/view-models/use-person-first';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { WithTestClient } from '@/test/render-hook';
import { renderWithProviders, setViewport } from '@/test/render';

import { PersonScreen } from './person-screen';

// The fetch of the page's code, held by the test: it waits until `settle` is called, then arrives
// or fails as `fails` says.
const fetching = vi.hoisted(() => {
  const state = {
    fails: false,
    asked: 0,
    waiting: Promise.resolve(),
    settle: (): void => undefined,
    hold(): void {
      state.waiting = new Promise<void>((resolve) => {
        state.settle = resolve;
      });
    },
  };
  return state;
});

vi.mock('@/features/profile/components/person-page', () => ({}));
vi.mock('@/features/profile/components/person-live', async () => {
  fetching.asked += 1;
  await fetching.waiting;
  if (fetching.fails) {
    throw new Error('the code of the page did not arrive');
  }
  return {
    PersonLive: ({ first }: { first: PersonFirst }): ReactElement =>
      createElement('div', { 'data-testid': 'stand-in.live' }, first.person.data?.name ?? ''),
  };
});
// Both packages name a build as `main` that loads the phone's files; the module builds run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

function officeholder(): PersonDetail {
  if (personOfficeholder.status !== 'ready') throw new Error('the fixture is not ready');
  return personOfficeholder.data.person;
}

/** How often the screen took the server's first view away. */
function heroTaken(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

async function settled(): Promise<void> {
  await act(async () => {
    fetching.settle();
    await Promise.resolve();
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonScreen before the code of the page has arrived', () => {
  // One case, in the order a visit takes: the code is kept for the life of the app once it is here.
  it('asks for the person at once, says when the code cannot be fetched, and draws after another try', async () => {
    setViewport(390, 844);
    const person = officeholder();
    const path = `/v1/people/${person.slug}`;
    const stub = installApiStub([{ method: 'GET', path, reply: json(200, person) }]);
    configureTestApiClient();
    const asked = (): number => stub.requests.filter((request) => request.path === path).length;
    fetching.fails = true;
    fetching.hold();
    renderWithProviders(
      <WithTestClient>
        <PersonScreen slug={person.slug} />
      </WithTestClient>,
    );

    // The person is asked for beside the code, not after it.
    expect(screen.getByTestId('person.loading')).toBeTruthy();
    await waitFor(() => {
      expect(asked()).toBe(1);
      expect(fetching.asked).toBe(1);
    });
    expect(heroTaken()).toBe(0);

    await settled();
    expect(
      await screen.findByRole('heading', { level: 1, name: "This didn't load." }),
    ).toBeTruthy();
    // The sentence is the screen's own: the server's first view leaves for it.
    expect(heroTaken()).toBe(1);

    fetching.fails = false;
    fetching.hold();
    fireEvent.click(screen.getByTestId('person.screen-retry'));
    await waitFor(() => {
      expect(fetching.asked).toBe(2);
    });
    expect(screen.getByTestId('person.loading')).toBeTruthy();

    // The page is drawn from the answer that is here already, and nobody asks for it again.
    await settled();
    expect((await screen.findByTestId('stand-in.live')).textContent).toBe(person.name);
    expect(asked()).toBe(1);
  });
});
