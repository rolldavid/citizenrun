import { act, screen, waitFor } from '@testing-library/react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RunHost } from '@/features/run/root';
import { resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { calendarFake } from '@/test/platform/calendar';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';

import { removeRunDates } from './left-dates';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const ID = '01890000-0000-7000-8000-000000000391';
const OTHER = '01890000-0000-7000-8000-000000000392';
let stub: ApiStub;
let show: (state: 'active' | 'background') => void;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  setRoute('/');
  vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    show = listener;
    return { remove: vi.fn() };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetSessionPresence();
  resetRouterMock();
  resetNavigationState();
});

function mount(): void {
  renderWithProviders(
    <>
      <RunHost />
      <RunHost inPlanSheet />
      <ToastHost>{null}</ToastHost>
    </>,
  );
}

const finished = (): number =>
  calendarFake.calls.filter(({ op }) => op === 'finishRemovals').length;

describe("an ended run's dates in the phone's calendar", () => {
  it('are taken away when the app opens and each time it is shown again', () => {
    calendarFake.setCapabilities({ updatesSupported: true });
    mount();
    expect(finished()).toBe(1);
    act(() => {
      show('background');
    });
    expect(finished()).toBe(1);
    act(() => {
      show('active');
    });
    expect(finished()).toBe(2);
  });

  it('are left alone where the app cannot delete them', () => {
    mount();
    expect(calendarFake.calls).toEqual([]);
  });

  it('are told of when they had to stay', async () => {
    calendarFake.setCapabilities({ updatesSupported: true });
    mount();
    await act(() => removeRunDates(ID));
    expect(screen.queryByTestId('run.calendar-left')).toBeNull();
    calendarFake.scriptRemoveEvents('left');
    await act(() => removeRunDates(ID));
    expect(screen.getAllByTestId('run.calendar-left')).toHaveLength(1);
    expect(screen.getByTestId('run.calendar-left').textContent).toContain(
      "We couldn't remove every date from your calendar.",
    );
  });

  it('say where they may still be when the app cannot tell', async () => {
    calendarFake.setCapabilities({ updatesSupported: true });
    mount();
    calendarFake.scriptRemoveEvents('kept');
    await act(() => removeRunDates(ID));
    expect(screen.getByTestId('run.calendar-left').textContent).toContain(
      'Dates of a run you stopped may still be in your calendar. Delete them there.',
    );
  });

  describe('of a run that ended elsewhere', () => {
    const run = (id: string) => ({
      ...fixtureDeclarationDetail(fixtureOfficeSummary(), id).declaration,
      endedAt: '2026-12-20T10:00:00.000Z',
    });
    const removed = (): unknown[] =>
      calendarFake.calls.filter(({ op }) => op === 'removeDeclarationEvents');

    beforeEach(() => {
      calendarFake.setCapabilities({ updatesSupported: true });
      stub.use([
        {
          method: 'GET',
          path: '/v1/me/declarations',
          reply: () => json(200, { items: [run(ID)], nextCursor: null }),
        },
      ]);
    });

    it('go once it is known who is here, and only of a run the server names', async () => {
      calendarFake.scriptRunsWithDates([OTHER, ID]);
      mount();
      await act(() => Promise.resolve());
      expect(stub.requests).toEqual([]);
      act(() => {
        setSessionPresence('present');
      });
      await waitFor(() => {
        expect(removed()).toEqual([{ op: 'removeDeclarationEvents', declarationId: ID }]);
      });
      expect(stub.requests.map(({ query }) => query)).toEqual([{ status: 'ended', limit: '50' }]);
    });

    it('go when the app is shown again', async () => {
      setSessionPresence('present');
      mount();
      await act(() => Promise.resolve());
      // No dates on the phone, no question to the server.
      expect(stub.requests).toEqual([]);
      calendarFake.scriptRunsWithDates([ID]);
      act(() => {
        show('active');
      });
      await waitFor(() => {
        expect(removed()).toHaveLength(1);
      });
    });
  });
});
