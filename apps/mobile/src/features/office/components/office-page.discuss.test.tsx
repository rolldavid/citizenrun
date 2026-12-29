import { cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from '@/features/office/view-models/office.types';
import type { DiscussSlot } from '@/lib/discuss-slot';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { OfficePage } from './office-page';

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

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return vm.data;
}

/** Draws the page with a stand-in and answers what the page gave it, once for each it drew. */
function entriesOf(vm: OfficeViewModel): Entry[] {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  cleanup();
  const entries: Entry[] = [];
  const discuss: DiscussSlot = (entry) => {
    entries.push(entry);
    return createElement('button', { type: 'button', 'data-testid': 'stand-in.discuss' });
  };
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <OfficePage
        vm={vm}
        heroKey={null}
        section={null}
        onBack={() => undefined}
        discuss={discuss}
      />
    </NowOverrideContext.Provider>,
  );
  expect(screen.getAllByTestId('stand-in.discuss')).toHaveLength(1);
  return entries;
}

beforeEach(() => {
  resetRouterMock();
  setRoute('/office/county-treasurer-wren');
});

describe('the way into the discussion of an office', () => {
  it('has the office it is about, on a phone and beside the page', () => {
    for (const [width, height] of [
      [360, 740],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      const [entry] = entriesOf(fixtures.officeReady);
      expect(entry?.subject).toEqual({
        kind: 'office',
        id: dataOf(fixtures.officeReady).office.id,
        slug: 'county-treasurer-wren',
        name: 'County Treasurer',
        place: 'Fixture Wren County, ZZ',
      });
      expect(entry?.look).toBe(width === 360 ? 'icon' : 'button');
    }
  });

  it('is one for the office, however many hold its seats', () => {
    setViewport(430, 932);
    const { office } = dataOf(fixtures.officeCouncil);
    expect(office.officeholders.length).toBeGreaterThan(1);
    const subjects = entriesOf(fixtures.officeCouncil).map((entry) => entry.subject);
    expect(new Set(subjects.map((subject) => `${subject.kind} ${subject.id}`))).toEqual(
      new Set([`office ${office.id}`]),
    );
  });
});
