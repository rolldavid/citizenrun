import { act, screen } from '@testing-library/react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RunHost } from '@/features/run/root';
import { resetNavigationState } from '@/lib/navigation';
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
let show: (state: 'active' | 'background') => void;

beforeEach(() => {
  setRoute('/');
  vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    show = listener;
    return { remove: vi.fn() };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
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
});
