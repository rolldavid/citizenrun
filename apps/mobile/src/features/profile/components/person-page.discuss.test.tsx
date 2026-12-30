import { cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import type { DiscussSlot } from '@/lib/discuss-slot';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { PersonPage } from './person-page';

vi.mock('@shopify/flash-list', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlashList: (): null => null,
}));
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const NOW = new Date('2026-11-15T17:00:00.000Z');
type Entry = Parameters<DiscussSlot>[0];

type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;

function ready(vm: PersonViewModel, change: Partial<PersonReadyData> = {}): ReadyPerson {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return { ...vm, data: { ...vm.data, ...change } };
}

/** Draws the page with a stand-in and answers the last the page gave it. */
function entryOf(vm: ReadyPerson): Entry | null {
  cleanup();
  let last: Entry | null = null;
  const discuss: DiscussSlot = (entry) => {
    last = entry;
    return createElement('button', { type: 'button', 'data-testid': 'stand-in.discuss' });
  };
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <PersonPage vm={vm} onBack={() => undefined} discuss={discuss} />
    </NowOverrideContext.Provider>,
  );
  return last;
}

const buttons = (): (string | null)[] =>
  screen.getAllByRole('button').map((button) => button.getAttribute('data-testid'));

beforeEach(() => {
  setViewport(360, 740);
  resetRouterMock();
  setRoute('/c/carol-wynn');
});

describe('the way into the discussion of a person', () => {
  it('has the person it is about, with the place of the office they hold', () => {
    const vm = ready(fixtures.personUnclaimed);
    expect(entryOf(vm)).toEqual({
      subject: {
        kind: 'person',
        id: vm.data.person.id,
        slug: 'carol-wynn',
        name: 'Carol Wynn',
        place: 'Fixture Wren County',
      },
      look: 'button',
      size: 'md',
      fullWidth: true,
    });
  });

  it('has the place of the race of a person who holds no office, and none where nothing is known', () => {
    const running = ready(fixtures.personFirstRace);
    expect(running.data.seats.some((each) => each.seat.current)).toBe(false);
    expect(entryOf(running)?.subject.place).toBe(
      running.data.person.candidacies[0]?.office.jurisdictionName,
    );
    const nothing = { ...running.data.person, candidacies: [], seats: [] };
    expect(
      entryOf(ready(fixtures.personFirstRace, { person: nothing, seats: [] }))?.subject.place,
    ).toBeNull();
  });

  it('is of the person a merged one became: the one the answer holds, not the address', () => {
    setRoute('/c/an-older-address');
    const vm = ready(fixtures.personUnclaimed);
    expect(entryOf(vm)?.subject).toMatchObject({ id: vm.data.person.id, slug: 'carol-wynn' });
  });

  it('stands beside Follow, and beside the ways into editing of the owner', () => {
    entryOf(ready(fixtures.personClaimed));
    const visitor = buttons();
    expect(visitor.indexOf('stand-in.discuss')).toBe(visitor.indexOf('person.follow') + 1);
    entryOf(ready(fixtures.personOwn));
    expect(screen.getAllByTestId('stand-in.discuss')).toHaveLength(1);
    expect(screen.queryByTestId('person.follow')).toBeNull();
  });

  it('is not on the page of a person who was retired', () => {
    expect(ready(fixtures.personRetired).data.person.retiredAt).not.toBeNull();
    entryOf(ready(fixtures.personRetired));
    expect(screen.queryByTestId('stand-in.discuss')).toBeNull();
  });

  it('says under the two buttons what a discussion is, in one short line on a phone', () => {
    entryOf(ready(fixtures.personClaimed));
    expect(screen.getByTestId('person.discuss-note').textContent).toBe(
      'Discuss is a community discussion.',
    );
    setViewport(1440, 900);
    entryOf(ready(fixtures.personClaimed));
    expect(screen.getByTestId('person.discuss-note').textContent).toBe(
      'Discuss is a community discussion. Anyone signed in can join. Messages are from community members.',
    );
  });

  it('leaves Follow alone, with the whole width and no line, where there is no discussion', () => {
    cleanup();
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <PersonPage vm={ready(fixtures.personClaimed)} onBack={() => undefined} />
      </NowOverrideContext.Provider>,
    );
    expect(screen.getByTestId('person.action-bar').querySelectorAll('button')).toHaveLength(1);
    expect(screen.queryByTestId('person.discuss-note')).toBeNull();
  });
});
