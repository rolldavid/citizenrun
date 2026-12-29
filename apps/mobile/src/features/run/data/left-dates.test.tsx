import type { TFunction } from '@citizenrun/shared';
import { act, screen, waitFor } from '@testing-library/react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RunHost } from '@/features/run/root';
import { getI18n } from '@/lib/i18n';
import { resetNavigationState } from '@/lib/navigation';
import { holdSession } from '@/lib/session-generation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { calendar } from '@/platform/calendar';
import { session } from '@/platform/session';
import { calendarFake } from '@/test/platform/calendar';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';

import { presentCalendarTexts } from '../components/present-run-plan';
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
const RUN = { id: ID, office: fixtureOfficeSummary() };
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

async function mount(): Promise<void> {
  renderWithProviders(
    <>
      <RunHost />
      <RunHost inPlanSheet />
      <ToastHost>{null}</ToastHost>
    </>,
  );
  // The host is a file of its own.
  await act(() => import('../screens/left-dates-host').then(() => undefined));
}

const finished = (): number =>
  calendarFake.calls.filter(({ op }) => op === 'finishRemovals').length;

describe("an ended run's dates in the phone's calendar", () => {
  it('are taken away when the app opens and each time it is shown again', async () => {
    calendarFake.setCapabilities({ updatesSupported: true });
    await mount();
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

  it('are left alone where the app cannot delete them', async () => {
    await mount();
    expect(calendarFake.calls).toEqual([]);
  });

  it('are told of when they had to stay', async () => {
    calendarFake.setCapabilities({ updatesSupported: true });
    await mount();
    await act(() => removeRunDates(RUN, holdSession()));
    expect(screen.queryByTestId('run.calendar-left')).toBeNull();
    calendarFake.scriptRemoveEvents('left');
    await act(() => removeRunDates(RUN, holdSession()));
    expect(screen.getAllByTestId('run.calendar-left')).toHaveLength(1);
    expect(screen.getByTestId('run.calendar-left').textContent).toContain(
      "We couldn't remove every date from your calendar.",
    );
  });

  it('say where they may still be when the app cannot tell', async () => {
    calendarFake.setCapabilities({ updatesSupported: true });
    await mount();
    calendarFake.scriptRemoveEvents('kept');
    await act(() => removeRunDates(RUN, holdSession()));
    expect(screen.getByTestId('run.calendar-left').textContent).toContain(
      'Dates of a run you stopped may still be in your calendar. Delete them there.',
    );
  });

  it('are told of on iOS, where they stay', async () => {
    await mount();
    await act(() => removeRunDates(RUN, holdSession()));
    expect(screen.queryByTestId('run.calendar-left')).toBeNull();
    calendarFake.scriptRemoveEvents('stays');
    await act(() => removeRunDates(RUN, holdSession()));
    expect(screen.getAllByTestId('run.calendar-left')).toHaveLength(1);
    expect(screen.getByTestId('run.calendar-left').textContent).toContain(
      'Dates you added stay in your calendar. Delete them there.',
    );
  });

  it('go after a logout too, and the next person hears nothing of it', async () => {
    calendarFake.setCapabilities({ updatesSupported: true });
    await mount();
    for (const outcome of ['left', 'kept', 'stays'] as const) {
      calendarFake.scriptRemoveEvents(outcome);
      const isStillHere = holdSession();
      let release: () => void = () => undefined;
      const remove = calendar.removeDeclarationEvents.bind(calendar);
      vi.spyOn(calendar, 'removeDeclarationEvents').mockImplementationOnce(async (id, signs) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return remove(id, signs);
      });
      const removal = removeRunDates(RUN, isStillHere);
      await act(() => session.endLocal('logout'));
      release();
      await act(() => removal);
      expect(screen.queryByTestId('run.calendar-left')).toBeNull();
    }
    expect(calendarFake.calls.filter(({ op }) => op === 'removeDeclarationEvents')).toHaveLength(3);
  });

  it('are looked for by the words they were added with', async () => {
    const remove = vi.spyOn(calendar, 'removeDeclarationEvents');
    await removeRunDates(RUN, holdSession());
    const signs = remove.mock.calls[0]?.[1];
    const kinds = ['opens', 'deadline', 'petition', 'election'] as const;
    const date = { date: '2027-01-15', closesTime: null, timezone: null, sourceUrl: null };
    const report = { key: 'a', name: 'Fixture report' };
    const { ownCalendarName, byKey } = presentCalendarTexts(
      {
        events: [...kinds.map((kind) => ({ kind, ...date })), { kind: 'report', ...date, report }],
        officeTitle: RUN.office.title,
        placeName: RUN.office.jurisdiction.name,
      },
      getI18n().t as unknown as TFunction,
    );
    expect(signs?.ownCalendarName).toBe(ownCalendarName);
    expect(signs?.titles).toEqual(kinds.map((kind) => byKey[kind]?.title));
    expect(byKey['report-a']?.title).toBe(`Fixture report${signs?.reportTitleEnd ?? '?'}`);
    // Every line they were added with is known; the first is of entries an earlier build made.
    expect(signs?.ownLines[0]).toBe('Confirm with your election office.');
    expect(signs?.closingStart).toBe('Closes at ');
    for (const text of Object.values(byKey)) {
      const lines = text?.notes === '' ? [] : (text?.notes.split('\n') ?? []);
      expect(lines).not.toContain(signs?.ownLines[0]);
      for (const line of lines) expect(signs?.ownLines).toContain(line);
    }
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
      await mount();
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

    it.each([
      ['after the vote stay: reports may still be due', '2026-11-24T15:00:00.000Z', 0],
      ['on election day stay', '2026-11-03T00:30:00.000Z', 0],
      ['before the vote go', '2026-11-02T23:59:00.000Z', 1],
    ])('those of a run that ended %s', async (_name, endedAt, count) => {
      const ended = { ...run(ID), electionDate: '2026-11-03', endedAt };
      // The one after it is asked for last, so its removal says that the first was decided.
      const last = { ...run(OTHER), electionDate: null };
      stub.use([
        {
          method: 'GET',
          path: '/v1/me/declarations',
          reply: () => json(200, { items: [ended, last], nextCursor: null }),
        },
      ]);
      calendarFake.scriptRunsWithDates([ID, OTHER]);
      setSessionPresence('present');
      await mount();
      const removal = (declarationId: string) => ({ op: 'removeDeclarationEvents', declarationId });
      await waitFor(() => {
        expect(removed()).toContainEqual(removal(OTHER));
      });
      expect(removed()).toHaveLength(count + 1);
    });

    it('go when the app is shown again', async () => {
      setSessionPresence('present');
      await mount();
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
