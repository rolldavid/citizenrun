import type { MoneyRow, MoneyRowPage, PersonMoney } from '@citizenrun/shared';
import { getGetPersonMoneyQueryKey, getGetPersonQueryKey } from '@citizenrun/shared/api';
import { line } from '@citizenrun/shared/record';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemFocus } from '@/features/record';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderWithProviders } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';

import * as moneyRows from '../data/money-rows';
import { holdMoneyRow } from '../data/person-money';
import { FundingSectionBlock } from '../screens/funding-section-screen';
import { PersonFundingScreen } from '../screens/person-funding-screen';

import {
  fundingCampaignSpending,
  fundingLobbying,
  fundingLocalScope,
  fundingSources,
  fundingState,
} from './funding-section.fixtures';
import type { FundingSectionData, FundingSectionModel } from './funding-section.types';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  FIXTURE_LEE,
  FIXTURE_PERSON,
  directRow,
  moneyGroup,
  moneyPeriod,
  noneItemUrl,
  noneTarget,
  personMoney,
} from './money-fixture-builders';
import { useFundingSection } from './use-funding-section';
import { usePersonFundingViewModel } from './use-person-funding-view-model';

// The record feature's index, which this reads through, also exports its screens.
// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`, which loads the phone's
// React Native; the module build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 does the same; its module build is the one that runs on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides; nothing here
// draws an asset.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const ID = FIXTURE_PERSON.id;
const MONEY_PATH = `/v1/people/${ID}/money`;
const ROWS_PATH = `/v1/people/${ID}/money/rows`;
const OFFICIAL = 'https://docquery.fec.gov/cgi-bin/forms/C00000001/1234567/';

/** Committees with ids of their own, for long lists. */
function rowsFrom(start: number, count: number): MoneyRow[] {
  return Array.from({ length: count }, (_each, index) => {
    const n = start + index;
    return directRow(
      { fecId: `C00000${String(100 + n)}`, name: `Fixture Committee ${String(n)} PAC` },
      400_000 - n * 1_000,
    );
  });
}

const SMALL = directRow(COMMITTEE_A, 900_000);
const LARGE = directRow(COMMITTEE_B, 2_000_000);

// Two periods; the campaign group's short list is deliberately out of amount order.
const MONEY: PersonMoney = personMoney({
  defaultCycle: 2026,
  periods: [
    moneyPeriod({
      cycle: 2026,
      groups: [moneyGroup('campaign', [SMALL, LARGE], { rowCount: 52, showAll: true })],
    }),
    moneyPeriod({
      cycle: 2024,
      groups: [moneyGroup('campaign', [directRow(COMMITTEE_A, 700_000, { cycle: 2024 })])],
    }),
  ],
});

const PAGE_ONE: MoneyRowPage = { items: rowsFrom(0, 25), nextCursor: 'cursor-2' };
const PAGE_TWO: MoneyRowPage = { items: rowsFrom(25, 25), nextCursor: 'cursor-3' };
const PAGE_THREE: MoneyRowPage = { items: rowsFrom(50, 2), nextCursor: null };

let stub: ApiStub;

function pages(request: RecordedRequest): StubReply {
  switch (request.query.cursor) {
    case undefined:
      return json(200, PAGE_ONE);
    case 'cursor-2':
      return json(200, PAGE_TWO);
    default:
      return json(200, PAGE_THREE);
  }
}

function answer(money: StubReply = json(200, MONEY), more: readonly StubRoute[] = []): void {
  stub.use([
    { method: 'GET', path: MONEY_PATH, reply: money },
    { method: 'GET', path: ROWS_PATH, reply: pages },
    ...more,
  ]);
}

function requests(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

function render(
  input: {
    shown?: boolean;
    focus?: ItemFocus;
    cycle?: number | null;
    committees?: readonly string[] | null;
  } = {},
) {
  return renderHookWithClient(() =>
    useFundingSection({
      personId: ID,
      shown: input.shown ?? true,
      focus: input.focus ?? null,
      cycle: input.cycle ?? null,
      committees: input.committees ?? null,
    }),
  );
}

function readyOf(model: FundingSectionModel): FundingSectionData {
  if (model === null || model.status !== 'ready') {
    throw new Error(`expected ready, got ${model === null ? 'null' : model.status}`);
  }
  return model.data;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 10; round += 1) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  });
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  queryClientFake.reset();
  resetSessionPresence();
});

describe('useFundingSection', () => {
  it('fetches nothing when not shown', async () => {
    answer();
    const hook = render({ shown: false });
    await settle();
    expect(hook.result.current).toBeNull();
    expect(stub.requests).toEqual([]);

    const noPerson = renderHookWithClient(() =>
      useFundingSection({ personId: null, shown: true, focus: null, cycle: null }),
    );
    await settle();
    expect(noPerson.result.current).toBeNull();
    expect(stub.requests).toEqual([]);
  });

  it('404 gives null', async () => {
    answer(apiError(404, 'not_found'));
    const hook = render();
    expect(hook.result.current).toEqual({ status: 'loading' });
    await waitFor(() => {
      expect(requests(MONEY_PATH)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(hook.result.current).toBeNull();
    });
  });

  it('another failure is the error state with a retry', async () => {
    answer(apiError(500, 'internal'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
    answer();
    act(() => {
      const model = hook.result.current;
      if (model?.status === 'error') model.onRetry();
    });
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
  });

  it("ready keeps the server's order", async () => {
    answer();
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    const data = readyOf(hook.result.current);
    expect(data.money).toEqual(MONEY);
    expect(data.money.periods[0]?.groups[0]?.rows.map((row) => row.key)).toEqual([
      SMALL.key,
      LARGE.key,
    ]);
    expect(data.selectedCycle).toBe(2026);
    expect(data.all).toEqual({});
    expect(data.focus).toBeNull();
    expect(data.methodHref).toBe('/how-we-count#money');
    expect(data.notShownHref).toBe('/how-we-count#not-shown');
    // The query asks for every period at once: no cycle, no scope.
    expect(requests(MONEY_PATH)[0]?.query).toEqual({});
  });

  it('show all pages 25 at a time', async () => {
    answer();
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    act(() => {
      readyOf(hook.result.current).onShowAll(2026, 'campaign');
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).all['2026:campaign']?.status).toBe('ready');
    });
    expect(requests(ROWS_PATH).map((request) => request.query)).toEqual([
      {
        scope: 'federal',
        cycle: '2026',
        channel: 'direct',
        recipientKind: 'campaign',
        limit: '25',
      },
    ]);
    const first = readyOf(hook.result.current).all['2026:campaign'];
    expect(first?.rows.map((row) => row.key)).toEqual(PAGE_ONE.items.map((row) => row.key));

    act(() => {
      first?.onMore();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).all['2026:campaign']?.rows).toHaveLength(50);
    });
    expect(requests(ROWS_PATH).map((request) => request.query.cursor)).toEqual([
      undefined,
      'cursor-2',
    ]);
    // The pages keep the order they arrived in.
    expect(readyOf(hook.result.current).all['2026:campaign']?.rows.map((row) => row.key)).toEqual(
      [...PAGE_ONE.items, ...PAGE_TWO.items].map((row) => row.key),
    );
  });

  it('period change fetches nothing', async () => {
    answer();
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    const before = stub.requests.length;
    act(() => {
      readyOf(hook.result.current).onSelectCycle(2024);
    });
    await settle();
    expect(readyOf(hook.result.current).selectedCycle).toBe(2024);
    expect(stub.requests).toHaveLength(before);
  });

  it('?cycle= in the window selects that period', async () => {
    answer();
    const hook = render({ cycle: 2024 });
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).selectedCycle).toBe(2024);
  });

  it('a focused row is paged into view', async () => {
    answer();
    const target = PAGE_TWO.items[3];
    if (target === undefined) throw new Error('page two has rows');
    const hook = render({ focus: { param: 'row', value: target.key } });
    await waitFor(() => {
      const entry = hook.result.current?.status === 'ready' ? hook.result.current.data.all : {};
      expect(entry['2026:campaign']?.rows.some((row) => row.key === target.key)).toBe(true);
    });
    await settle();
    expect(requests(ROWS_PATH)).toHaveLength(2);
    expect(readyOf(hook.result.current).focus).toEqual({ param: 'row', value: target.key });
  });

  it('refetch after a held report', async () => {
    setSessionPresence('present');
    answer(json(200, MONEY), [
      {
        method: 'POST',
        path: '/v1/record-reports',
        reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
      },
    ]);
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    expect(requests(MONEY_PATH)).toHaveLength(1);
    act(() => {
      readyOf(hook.result.current).report.onOpen({
        targetType: 'money_row',
        targetKey: SMALL.reportTarget.targetKey,
        subject: COMMITTEE_A.name,
      });
    });
    act(() => {
      readyOf(hook.result.current).report.onSubmit({
        reason: 'wrong_value',
        sourceUrl: OFFICIAL,
        note: null,
      });
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).report.status).toBe('sent');
    });
    await waitFor(() => {
      expect(requests(MONEY_PATH)).toHaveLength(2);
    });
  });

  describe('funding scopes', () => {
    const FEDERAL = { ...MONEY, scopes: ['federal', 'WA'] };
    const STATE = fundingState.data.money;
    const target = STATE.periods[0]?.groups[1]?.rows[0];
    if (!target) throw new Error('missing state receipt');
    const focus = { param: 'row', value: target.key } as const;
    const secondPath = `/v1/people/${FIXTURE_LEE.id}/money`;

    function scopes(state: StubReply = json(200, STATE)) {
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => (query.scope === 'WA' ? state : json(200, FEDERAL)),
        },
        { method: 'GET', path: ROWS_PATH, reply: pages },
        {
          method: 'GET',
          path: secondPath,
          reply: ({ query }) =>
            json(200, {
              ...(query.scope === 'WA' ? STATE : FEDERAL),
              personId: FIXTURE_LEE.id,
              name: FIXTURE_LEE.name,
            }),
        },
      ]);
    }

    function renderPerson() {
      const initialProps: { personId: string; focus: ItemFocus } = { personId: ID, focus: null };
      return renderHookWithClient(
        (props: typeof initialProps) => useFundingSection({ ...props, shown: true, cycle: null }),
        { initialProps },
      );
    }

    type Hook = { result: { current: FundingSectionModel } };

    async function atScope(hook: Hook, scope: string) {
      await waitFor(() => {
        expect(readyOf(hook.result.current).money.scope).toBe(scope);
      });
      return readyOf(hook.result.current);
    }

    function select(hook: Hook, scope: string) {
      act(() => {
        readyOf(hook.result.current).scope?.onSelect(scope);
      });
    }

    function setOnline(online: boolean) {
      act(() => {
        queryClientFake.setOnline(online);
      });
    }

    const person = {
      ...FIXTURE_PERSON,
      rosterOnly: false,
      funding: { cycle: 2026 },
      candidacies: [],
      seats: [],
      photo: null,
    };

    function renderPage(receipt: ItemFocus = null) {
      return renderHookWithClient(() =>
        usePersonFundingViewModel({
          slug: person.slug,
          focus: receipt,
          cycle: null,
          committees: null,
        }),
      );
    }

    function offlinePage(client: QueryClient, receipt: ItemFocus = null) {
      setOnline(false);
      client.setQueryData(getGetPersonQueryKey(person.slug), person);
      return renderPage(receipt);
    }

    it('one scope gives no control', async () => {
      answer();
      expect((await atScope(render(), 'federal')).scope).toBeNull();
    });

    it('two scopes give the control', async () => {
      scopes();
      const data = await atScope(render(), 'federal');
      expect(data.scope).toMatchObject({ value: 'federal', options: ['federal', 'WA'] });
    });

    it('choosing a scope asks for it and keeps the section', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        refreshing: true,
        data: { scope: { value: 'WA' }, money: { scope: 'federal' } },
      });
      const data = await atScope(hook, 'WA');
      expect(data.money).toEqual(STATE);
      expect(requests(MONEY_PATH).map((request) => request.query)).toEqual([{}, { scope: 'WA' }]);
      expect(requests(ROWS_PATH)).toEqual([]);
    });

    it.each(['selected', 'linked', 'conflicting'])(
      'falls back once when Washington loses its cycles (%s)',
      async (scenario) => {
        const removed: PersonMoney = {
          ...STATE,
          scopes: ['federal'],
          coverage: 'not_covered',
          periods: [],
          defaultCycle: null,
          stateSummary: null,
        };
        const fallback =
          scenario === 'conflicting' ? { ...removed, scope: 'federal', scopes: ['WA'] } : MONEY;
        stub.use([
          {
            method: 'GET',
            path: MONEY_PATH,
            reply: ({ query }, index) => {
              if (index > 2) return apiError(500, 'internal');
              return json(200, query.scope === 'WA' ? removed : query.scope ? fallback : FEDERAL);
            },
          },
        ]);
        const hook = render({ focus: scenario === 'selected' ? null : focus });
        if (scenario === 'selected') {
          await atScope(hook, 'federal');
          select(hook, 'WA');
        }
        await waitFor(() => {
          expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
            undefined,
            'WA',
            'federal',
          ]);
          expect(hook.client.isFetching()).toBe(0);
        });
        await settle();
        expect(requests(MONEY_PATH)).toHaveLength(3);
        expect(readyOf(hook.result.current)).toMatchObject({
          money: fallback,
          scope: null,
          focus: null,
          selectedCycle: fallback.defaultCycle,
        });
        expect(requests(ROWS_PATH)).toEqual([]);
      },
    );

    it('returns to live federal data when an open state loses its last cycle on refresh', async () => {
      scopes();
      const hook = render({ focus });
      expect((await atScope(hook, 'WA')).money).toEqual(STATE);
      const removed: PersonMoney = {
        ...STATE,
        scopes: ['federal'],
        coverage: 'not_covered',
        periods: [],
        defaultCycle: null,
        stateSummary: null,
      };
      const federal = { ...MONEY, defaultCycle: 2024 };
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => json(200, query.scope === 'WA' ? removed : federal),
        },
      ]);
      await act(async () => {
        await hook.client.invalidateQueries({ queryKey: getGetPersonMoneyQueryKey(ID) });
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current)).toMatchObject({
          money: federal,
          selectedCycle: 2024,
          scope: null,
          focus: null,
          all: {},
        });
        expect(hook.client.isFetching()).toBe(0);
      });
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
        undefined,
        'WA',
        'WA',
        'federal',
      ]);
      expect(requests(ROWS_PATH)).toEqual([]);
      setOnline(false);
      hook.unmount();
      expect((await atScope(render(), 'federal')).money).toEqual(federal);
    });

    it.each([
      { lost: 'WA', fallback: MONEY },
      { lost: 'federal', fallback: { ...STATE, scopes: ['WA'] } },
    ])('reopens the new default offline after losing $lost', async ({ lost, fallback }) => {
      scopes();
      const hook = render({ focus });
      await atScope(hook, 'WA');
      if (lost === 'federal') {
        select(hook, lost);
        await atScope(hook, lost);
      }
      // Both the implicit and explicit reads initially point to the same scope.
      const original = lost === 'WA' ? { ...STATE, scopes: ['WA'] } : MONEY;
      answer(json(200, original));
      const implicit = getGetPersonMoneyQueryKey(ID);
      await act(async () => {
        await hook.client.refetchQueries({ queryKey: implicit, exact: true });
      });
      expect(hook.client.getQueryData(implicit)).toEqual(original);
      const release = delayResponse();
      const older = hook.client.refetchQueries({ queryKey: implicit, exact: true });
      await waitFor(() => {
        expect(requests(MONEY_PATH).at(-1)?.query).toEqual({});
        expect(hook.client.isFetching({ queryKey: implicit, exact: true })).toBe(1);
      });
      const removed: PersonMoney = {
        ...original,
        scopes: fallback.scopes,
        coverage: 'not_covered',
        periods: [],
        defaultCycle: null,
        stateSummary: null,
      };
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => json(200, query.scope === lost ? removed : fallback),
        },
      ]);
      await act(async () => {
        await hook.client.refetchQueries({
          queryKey: getGetPersonMoneyQueryKey(ID, { scope: lost }),
        });
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).money).toEqual(fallback);
        expect(hook.client.getQueryData(implicit)).toEqual(fallback);
      });
      release();
      await older;
      expect(hook.client.isFetching()).toBe(0);
      expect(hook.client.getQueryData(implicit)).toEqual(fallback);
      expect(
        requests(MONEY_PATH)
          .slice(-2)
          .map(({ query }) => query.scope),
      ).toEqual([lost, fallback.scope]);
      hook.unmount();
      setOnline(false);
      const reopened = render();
      const current = () => readyOf(reopened.result.current);
      expect(current().money.scope).toBe(fallback.scope);
      expect(current().scope).toBeNull();
      expect(current().selectedCycle).toBe(fallback.defaultCycle);
      expect(current().money.periods).toEqual(fallback.periods);
      for (const period of fallback.periods) {
        act(() => {
          current().onSelectCycle(period.cycle);
        });
        expect(current().selectedCycle).toBe(period.cycle);
      }
    });

    it('keeps Washington periods reachable offline when Federal becomes the default', async () => {
      answer(json(200, { ...STATE, scopes: ['WA'] }));
      const hook = render();
      await atScope(hook, 'WA');
      scopes();
      await act(async () => {
        await hook.client.refetchQueries({ queryKey: getGetPersonMoneyQueryKey(ID), exact: true });
      });
      expect((await atScope(hook, 'federal')).money).toEqual(FEDERAL);
      hook.unmount();
      setOnline(false);

      const reopened = render({ focus });
      expect(reopened.result.current).toMatchObject({
        status: 'ready',
        refreshing: false,
        stale: true,
        data: { focus, money: STATE, scope: { value: 'WA', options: FEDERAL.scopes } },
      });
      select(reopened, 'federal');
      expect(readyOf(reopened.result.current).money).toEqual(FEDERAL);
      expect(requests(MONEY_PATH).map(({ query }) => query)).toEqual([{}, {}]);
    });

    it('reopens Federal offline when the old default still has periods after a scope loss', async () => {
      const original = personMoney({
        scope: 'LA',
        scopes: ['LA', 'WA'],
        asFiled: true,
        periods: [moneyPeriod({ groups: [moneyGroup('others', []), moneyGroup('state', [])] })],
      });
      const removed: PersonMoney = {
        ...STATE,
        scopes: ['federal', 'LA'],
        coverage: 'not_covered',
        periods: [],
        defaultCycle: null,
        stateSummary: null,
      };
      const federal = { ...MONEY, scopes: removed.scopes };
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) =>
            json(200, query.scope === 'WA' ? removed : query.scope ? federal : original),
        },
      ]);
      const hook = render();
      await atScope(hook, 'LA');
      select(hook, 'WA');
      expect((await atScope(hook, 'federal')).money).toEqual(federal);
      hook.unmount();
      setOnline(false);

      const reopened = render();
      expect(readyOf(reopened.result.current).money).toEqual(federal);
      select(reopened, 'LA');
      expect(readyOf(reopened.result.current).scope).toMatchObject({
        value: 'LA',
        options: federal.scopes,
      });
      expect(readyOf(reopened.result.current).money.periods).toEqual(original.periods);
      select(reopened, 'federal');
      expect(readyOf(reopened.result.current).money).toEqual(federal);
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
        undefined,
        'WA',
        'federal',
      ]);
    });

    it('uses cached Washington offline if the reader left before the fallback finished', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      await returnToFederal(hook);
      const removed: PersonMoney = {
        ...MONEY,
        scopes: ['WA'],
        coverage: 'not_covered',
        periods: [],
        defaultCycle: null,
      };
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => (query.scope === 'WA' ? { kind: 'hang' } : json(200, removed)),
        },
      ]);
      await act(async () => {
        await hook.client.refetchQueries({
          queryKey: getGetPersonMoneyQueryKey(ID, { scope: 'federal' }),
        });
      });
      await waitFor(() => {
        expect(requests(MONEY_PATH).at(-1)?.query.scope).toBe('WA');
      });
      hook.unmount();
      setOnline(false);
      // Washington's periods, with the choices of the newest answer: Federal is gone.
      expect(render().result.current).toMatchObject({
        status: 'ready',
        stale: true,
        refreshing: false,
        data: {
          money: { ...STATE, scopes: ['WA'] },
          selectedCycle: STATE.defaultCycle,
          scope: null,
        },
      });
    });

    function lostCoverage(money: PersonMoney, available: readonly string[]): PersonMoney {
      return {
        ...money,
        scopes: [...available],
        coverage: 'not_covered',
        periods: [],
        defaultCycle: null,
        stateSummary: null,
      };
    }

    const LOUISIANA = personMoney({
      scope: 'LA',
      scopes: ['LA', 'WA'],
      asFiled: true,
      periods: [moneyPeriod({ groups: [moneyGroup('others', []), moneyGroup('state', [])] })],
    });

    it('reopens the new default offline when the reader leaves before its fallback answers', async () => {
      const before = ['LA', 'federal', 'WA'];
      const after = ['federal', 'LA'];
      let lost = false;
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => {
            if (query.scope === 'WA') return json(200, lostCoverage(STATE, after));
            if (query.scope === 'federal') {
              return lost ? { kind: 'hang' } : json(200, { ...MONEY, scopes: before });
            }
            return json(200, { ...LOUISIANA, scopes: before });
          },
        },
      ]);
      const hook = render();
      await atScope(hook, 'LA');
      select(hook, 'federal');
      expect((await atScope(hook, 'federal')).money.periods).toEqual(MONEY.periods);
      lost = true;
      select(hook, 'WA');
      await waitFor(() => {
        expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
          undefined,
          'federal',
          'WA',
          'federal',
        ]);
      });
      hook.unmount();
      setOnline(false);

      const reopened = render();
      const current = () => readyOf(reopened.result.current);
      expect(current().money).toMatchObject({ scope: 'federal', periods: MONEY.periods });
      expect(current().scope).toMatchObject({ value: 'federal', options: after });
      expect(current().selectedCycle).toBe(MONEY.defaultCycle);
      select(reopened, 'LA');
      expect(current().scope).toMatchObject({ value: 'LA', options: after });
      expect(current().money.periods).toEqual(LOUISIANA.periods);
      expect(requests(MONEY_PATH)).toHaveLength(4);
    });

    it('reopens the new default offline after a Washington refresh names it', async () => {
      const before = ['WA', 'federal'];
      const after = ['federal', 'WA'];
      let renamed = false;
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => {
            if (query.scope === 'federal') return json(200, { ...MONEY, scopes: before });
            return json(200, {
              ...STATE,
              scopes: renamed && query.scope === 'WA' ? after : before,
            });
          },
        },
      ]);
      const hook = render();
      await atScope(hook, 'WA');
      await returnToFederal(hook);
      select(hook, 'WA');
      await atScope(hook, 'WA');
      renamed = true;
      await act(async () => {
        await hook.client.refetchQueries({
          queryKey: getGetPersonMoneyQueryKey(ID, { scope: 'WA' }),
        });
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current)).toMatchObject({
          money: { scope: 'WA', scopes: after },
          scope: { value: 'WA', options: after },
        });
      });
      hook.unmount();
      setOnline(false);

      const reopened = render();
      const current = () => readyOf(reopened.result.current);
      expect(current().money).toMatchObject({ scope: 'federal', periods: MONEY.periods });
      expect(current().scope).toMatchObject({ value: 'federal', options: after });
      select(reopened, 'WA');
      expect(current().money).toMatchObject({ scope: 'WA', periods: STATE.periods });
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
        undefined,
        'federal',
        'WA',
        'WA',
      ]);
    });

    it.each(['selected', 'linked'])(
      'keeps Federal among the choices on the Funding page after a scope loss (%s)',
      async (scenario) => {
        const after = ['federal', 'WA'];
        let lost = false;
        stub.use([
          {
            method: 'GET',
            path: MONEY_PATH,
            reply: ({ query }) => {
              if (query.scope === 'WA') {
                return json(200, { ...STATE, scopes: lost ? after : LOUISIANA.scopes });
              }
              if (query.scope === 'federal') return json(200, { ...MONEY, scopes: after });
              if (!lost) return json(200, LOUISIANA);
              return json(200, query.scope === 'LA' ? lostCoverage(LOUISIANA, after) : MONEY);
            },
          },
        ]);
        const hook = render();
        await atScope(hook, 'LA');
        select(hook, 'WA');
        await atScope(hook, 'WA');
        lost = true;
        select(hook, 'LA');
        expect((await atScope(hook, 'federal')).scope).toMatchObject({ options: after });
        await waitFor(() => {
          expect(hook.client.isFetching()).toBe(0);
        });
        const asked = requests(MONEY_PATH).length;
        hook.unmount();

        setOnline(false);
        hook.client.setQueryData(getGetPersonQueryKey(person.slug), person);
        const page = renderWithProviders(
          <QueryClientProvider client={hook.client}>
            <PersonFundingScreen
              slug={person.slug}
              focus={scenario === 'linked' ? focus : null}
              cycle={null}
              committees={null}
            />
          </QueryClientProvider>,
        );
        const washington = await page.findByTestId('funding.scope-WA');
        if (scenario === 'selected') {
          expect(page.getByTestId('funding.scope-federal').getAttribute('aria-checked')).toBe(
            'true',
          );
          fireEvent.click(washington);
        }
        await waitFor(() => {
          expect(page.getByTestId('funding.scope-WA').getAttribute('aria-checked')).toBe('true');
        });
        expect(page.getByTestId('funding.group-state').textContent).toContain(
          target.committee.name,
        );
        expect(page.queryByTestId('funding.scope-LA')).toBeNull();
        fireEvent.click(page.getByTestId('funding.scope-federal'));
        await waitFor(() => {
          expect(page.getByTestId('funding.scope-federal').getAttribute('aria-checked')).toBe(
            'true',
          );
        });
        expect(page.queryByTestId('funding.group-state')).toBeNull();
        expect(page.getByTestId('funding.group-campaign')).toBeTruthy();
        fireEvent.click(page.getByTestId('funding.scope-WA'));
        await waitFor(() => {
          expect(page.getByTestId('funding.scope-WA').getAttribute('aria-checked')).toBe('true');
        });
        expect(page.getByTestId('funding.scope-federal')).toBeTruthy();
        expect(requests(MONEY_PATH)).toHaveLength(asked);
        page.unmount();
      },
    );

    it('choosing a scope resets the period and show all', async () => {
      scopes(json(200, { ...STATE, periods: [...STATE.periods, moneyPeriod({ cycle: 2024 })] }));
      const hook = render();
      const data = await atScope(hook, 'federal');
      act(() => {
        data.onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).all['2026:campaign']?.status).toBe('ready');
      });
      act(() => {
        data.onSelectCycle(2024);
      });
      expect(readyOf(hook.result.current).selectedCycle).toBe(2024);
      select(hook, 'WA');
      expect(await atScope(hook, 'WA')).toMatchObject({ selectedCycle: 2026, all: {} });
      select(hook, 'federal');
      expect(await atScope(hook, 'federal')).toMatchObject({ selectedCycle: 2026, all: {} });
      expect(requests(ROWS_PATH)).toHaveLength(1);
    });

    it('choosing the drawn scope asks for nothing', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'federal');
      select(hook, 'LA');
      await settle();
      expect(readyOf(hook.result.current).scope?.value).toBe('federal');
      expect(requests(MONEY_PATH)).toHaveLength(1);
    });

    it('keeps the last scope choice when two selections share a render', async () => {
      scopes();
      const hook = render();
      const { scope } = await atScope(hook, 'federal');
      act(() => {
        scope?.onSelect('WA');
        scope?.onSelect('federal');
      });
      await settle();
      expect(readyOf(hook.result.current).scope?.value).toBe('federal');
      expect(readyOf(hook.result.current).money).toEqual(FEDERAL);
      expect(requests(MONEY_PATH).some(({ query }) => query.scope === 'WA')).toBe(false);
    });

    it("another person's answer is never kept", async () => {
      scopes();
      const hook = renderPerson();
      await atScope(hook, 'federal');
      hook.rerender({ personId: FIXTURE_LEE.id, focus: null });
      expect(hook.result.current).toEqual({ status: 'loading' });
      expect((await atScope(hook, 'federal')).money.personId).toBe(FIXTURE_LEE.id);
    });

    it('keeps the cached receipt when a refresh answers for another person or scope', async () => {
      scopes();
      const hook = render({ focus });
      await atScope(hook, 'WA');
      const queryKey = getGetPersonMoneyQueryKey(ID, { scope: 'WA' });
      for (const wrong of [{ ...STATE, personId: FIXTURE_LEE.id }, FEDERAL]) {
        answer(json(200, wrong));
        await act(async () => {
          await hook.client.refetchQueries({ queryKey });
        });
        expect(hook.client.getQueryState(queryKey)).toMatchObject({ status: 'error', data: STATE });
        expect(readyOf(hook.result.current).money).toEqual(STATE);
      }
    });

    it('drops the placeholder when the person changes during a scope switch', async () => {
      scopes({ kind: 'hang' });
      const hook = renderPerson();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        refreshing: true,
        data: { money: { personId: ID }, scope: { value: 'WA' } },
      });
      hook.rerender({ personId: FIXTURE_LEE.id, focus: null });
      expect(hook.result.current).toEqual({ status: 'loading' });
      expect((await atScope(hook, 'federal')).money.personId).toBe(FIXTURE_LEE.id);
      expect(requests(secondPath).map((request) => request.query)).toEqual([{}]);
    });

    it('a new person starts at the default scope', async () => {
      scopes();
      const hook = renderPerson();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await atScope(hook, 'WA');
      hook.rerender({ personId: FIXTURE_LEE.id, focus });
      expect(hook.result.current).toEqual({ status: 'loading' });
      expect((await atScope(hook, 'WA')).money.personId).toBe(FIXTURE_LEE.id);
      expect(requests(secondPath).map((request) => request.query)).toEqual([{}, { scope: 'WA' }]);
    });

    it('show all sends the answered scope', async () => {
      scopes({ kind: 'hang' });
      const hook = render();
      const data = await atScope(hook, 'federal');
      act(() => {
        data.onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).all['2026:campaign']?.status).toBe('ready');
      });
      select(hook, 'WA');
      act(() => {
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await settle();
      expect(readyOf(hook.result.current).all).toEqual({});
      expect(requests(ROWS_PATH).map((request) => request.query.scope)).toEqual(['federal']);
      hook.unmount();
    });

    it('topic rows only in the federal scope', async () => {
      answer(json(200, STATE));
      const hook = render({ committees: ['fec:C00000001'] });
      expect((await atScope(hook, 'WA')).committees).toBeNull();
      await settle();
      expect(requests(ROWS_PATH)).toEqual([]);
    });

    it('a state receipt skips topic requests for the initial federal answer', async () => {
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => json(200, query.scope === 'WA' ? STATE : FEDERAL),
        },
        { method: 'GET', path: ROWS_PATH, reply: json(200, { items: [], nextCursor: null }) },
      ]);
      const hook = render({ focus, committees: ['fec:C00000001'] });
      expect((await atScope(hook, 'WA')).committees).toBeNull();
      expect(requests(ROWS_PATH)).toEqual([]);

      select(hook, 'federal');
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.status).toBe(
          'ready',
        );
      });
      expect(requests(ROWS_PATH).map(({ query }) => query)).toMatchObject([
        { scope: 'federal', channel: 'direct', committee: 'fec:C00000001' },
        { scope: 'federal', channel: 'earmarked_through', committee: 'fec:C00000001' },
      ]);
    });

    it('a state row link selects its scope once', async () => {
      scopes();
      const hook = render({ focus });
      const data = await atScope(hook, 'WA');
      expect(data.focus).toEqual(focus);
      expect(data.selectedCycle).toBe(2026);
      expect(requests(MONEY_PATH).map((request) => request.query)).toEqual([{}, { scope: 'WA' }]);
      select(hook, 'federal');
      await atScope(hook, 'federal');
      await act(async () => {
        await hook.client.refetchQueries({ type: 'active' });
      });
      await settle();
      expect(readyOf(hook.result.current).scope?.value).toBe('federal');
      expect(requests(MONEY_PATH).map((request) => request.query.scope)).toEqual([
        undefined,
        'WA',
        'federal',
        'federal',
      ]);
    });

    it('a state row link of a scope the person lacks changes nothing', async () => {
      answer();
      const hook = render({ focus });
      expect((await atScope(hook, 'federal')).money).toEqual(MONEY);
      await settle();
      expect(requests(MONEY_PATH)).toHaveLength(1);
      expect(requests(ROWS_PATH)).toEqual([]);
    });

    it('resolves a shared state receipt after revalidating a federal-only cache', async () => {
      answer();
      const first = render();
      await atScope(first, 'federal');
      first.unmount();

      scopes();
      const linked = render({ focus });
      expect(readyOf(linked.result.current).money).toEqual(MONEY);
      const data = await atScope(linked, 'WA');
      expect(data.focus).toEqual(focus);
      expect(data.money.periods[0]?.groups[1]?.rows[0]).toEqual(target);
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
        undefined,
        undefined,
        'WA',
      ]);
    });

    it('respects a manual Federal choice while a shared state receipt awaits revalidation', async () => {
      answer(json(200, { ...MONEY, scopes: ['federal', 'LA'] }));
      const first = render();
      await atScope(first, 'federal');
      first.unmount();
      setOnline(false);
      const linked = render({ focus });
      select(linked, 'federal');
      scopes();
      setOnline(true);
      await waitFor(() => {
        expect(readyOf(linked.result.current).money).toEqual(FEDERAL);
      });
      await settle();
      expect(readyOf(linked.result.current).scope?.value).toBe('federal');
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([undefined, undefined]);
    });

    it('a held report refreshes the selected scope and leaves closed lists alone', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render({ focus });
      const data = await atScope(hook, 'WA');
      stub.use([
        {
          method: 'POST',
          path: '/v1/record-reports',
          reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
        },
        { method: 'GET', path: MONEY_PATH, reply: json(200, STATE) },
      ]);
      act(() => {
        data.report.onOpen({ ...target.reportTarget, subject: target.committee.name });
      });
      act(() => {
        readyOf(hook.result.current).report.onSubmit({
          reason: 'wrong_value',
          sourceUrl: OFFICIAL,
          note: null,
        });
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).report.status).toBe('sent');
      });
      expect(requests(MONEY_PATH).map((request) => request.query)).toEqual([
        {},
        { scope: 'WA' },
        { scope: 'WA' },
      ]);
      expect(requests(ROWS_PATH)).toEqual([]);
    });

    it('keeps a reported Federal row under review when reopened offline at the default scope', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await atScope(hook, 'WA');
      select(hook, 'federal');
      const data = await atScope(hook, 'federal');
      const held = {
        ...SMALL,
        line: line('money.under_review', {}),
        sideLine: null,
        amountCents: null,
        count: null,
        links: [],
        underReview: true,
      };
      const periods = [moneyPeriod({ groups: [moneyGroup('campaign', [held, LARGE])] })];
      answer(json(200, { ...FEDERAL, periods }), [
        {
          method: 'POST',
          path: '/v1/record-reports',
          reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
        },
      ]);
      act(() => {
        data.report.onOpen({ ...SMALL.reportTarget, subject: COMMITTEE_A.name });
      });
      act(() => {
        readyOf(hook.result.current).report.onSubmit({
          reason: 'wrong_value',
          sourceUrl: OFFICIAL,
          note: null,
        });
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).money.periods[0]?.groups[0]?.rows[0]).toEqual(held);
      });
      hook.unmount();
      setOnline(false);
      const reopened = render();
      expect(readyOf(reopened.result.current).money.periods[0]?.groups[0]?.rows[0]).toEqual(held);
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
        undefined,
        'WA',
        'federal',
        'federal',
      ]);
    });

    const heldRow: MoneyRow = {
      ...SMALL,
      amountCents: null,
      count: null,
      line: line('money.under_review', {}),
      sideLine: null,
      links: [],
      underReview: true,
    };
    const heldFederal = {
      ...FEDERAL,
      periods: [
        moneyPeriod({
          groups: [moneyGroup('campaign', [heldRow, LARGE], { rowCount: 52, showAll: true })],
        }),
      ],
    };

    async function returnToFederal(hook: Hook) {
      select(hook, 'WA');
      await atScope(hook, 'WA');
      select(hook, 'federal');
      await atScope(hook, 'federal');
    }

    async function reportRow(hook: Hook, row: MoneyRow, refresh: StubReply) {
      answer(refresh, [
        {
          method: 'POST',
          path: '/v1/record-reports',
          reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
        },
      ]);
      act(() => {
        readyOf(hook.result.current).report.onOpen({
          ...row.reportTarget,
          subject: row.committee.name,
        });
      });
      act(() => {
        readyOf(hook.result.current).report.onSubmit({
          reason: 'wrong_value',
          sourceUrl: OFFICIAL,
          note: null,
        });
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).report.status).toBe('sent');
        expect(hook.result.current).toMatchObject({ refreshing: refresh.kind === 'hang' });
      });
    }

    function delayFetch(phase: 'request' | 'response') {
      const original = globalThis.fetch;
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        vi.stubGlobal('fetch', original);
        if (phase === 'request') await gate;
        const response = await original(input, init);
        if (phase === 'response') await gate;
        return response;
      });
      return release;
    }

    function delayResponse() {
      return delayFetch('response');
    }

    it.each(['draft', 'sending'])(
      'closes a Washington report (%s) on a cached person change and keeps any hold with its owner',
      async (phase) => {
        setSessionPresence('present');
        scopes();
        const hook = renderPerson();
        await atScope(hook, 'federal');
        select(hook, 'WA');
        const data = await atScope(hook, 'WA');
        const secondKey = getGetPersonMoneyQueryKey(FIXTURE_LEE.id);
        const second = {
          ...STATE,
          personId: FIXTURE_LEE.id,
          name: FIXTURE_LEE.name,
          scopes: ['WA'],
        };
        hook.client.setQueryData(secondKey, second);
        stub.use([
          { method: 'GET', path: secondPath, reply: apiError(500, 'internal') },
          {
            method: 'POST',
            path: '/v1/record-reports',
            reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
          },
        ]);
        act(() => {
          data.report.onOpen({ ...target.reportTarget, subject: target.committee.name });
        });
        const report = readyOf(hook.result.current).report;
        expect(report.target?.targetKey).toBe(target.key);
        const submit = () => {
          report.onSubmit({ reason: 'wrong_value', sourceUrl: OFFICIAL, note: null });
        };
        const sending = phase === 'sending';
        const release = sending ? delayResponse() : null;
        if (sending) {
          act(submit);
          await waitFor(() => {
            expect(stub.requests.at(-1)?.method).toBe('POST');
          });
        }
        hook.rerender({ personId: FIXTURE_LEE.id, focus: null });
        await waitFor(() => {
          expect(hook.client.getQueryState(secondKey)?.status).toBe('error');
        });
        expect(readyOf(hook.result.current).report.target).toBeNull();
        if (release) release();
        else act(submit);
        await settle();
        expect(stub.requests.filter(({ method }) => method === 'POST')).toHaveLength(
          sending ? 1 : 0,
        );
        expect(requests(secondPath)).toHaveLength(1);
        expect(readyOf(hook.result.current).report.target).toBeNull();
        expect(readyOf(hook.result.current).money).toEqual(second);
        hook.unmount();
        setOnline(false);
        const reopened = await atScope(render({ focus }), 'WA');
        const row = reopened.money.periods[0]?.groups[1]?.rows[0];
        if (sending) {
          expect(row).toMatchObject({
            underReview: true,
            amountCents: null,
            count: null,
            links: [],
            line: line('money.under_review', {}),
          });
        } else {
          expect(row).toEqual(target);
        }
      },
    );

    it.each(['linked', 'reopened'])(
      'waits for explicit retry after a delayed 429 on a %s group',
      async (mode) => {
        const row = PAGE_THREE.items[0];
        if (!row) throw new Error('missing linked row');
        let release: () => void = () => undefined;
        const cursors: string[] = [];
        stub.use([
          {
            method: 'GET',
            path: MONEY_PATH,
            reply: ({ query }) => json(200, query.scope === 'WA' ? STATE : FEDERAL),
          },
          {
            method: 'GET',
            path: ROWS_PATH,
            reply: (request, index) => {
              if (mode === 'reopened' && index === 0) return { kind: 'hang' };
              if (request.query.cursor === undefined) {
                if (cursors.length === 0) release = delayResponse();
                return json(200, PAGE_ONE);
              }
              cursors.push(request.query.cursor);
              return cursors.length === 1 ? apiError(429, 'rate_limited') : pages(request);
            },
          },
        ]);
        const hook = render({ focus: { param: 'row', value: row.key } });
        const group = () => readyOf(hook.result.current).all['2026:campaign'];
        if (mode === 'reopened') {
          await waitFor(() => {
            expect(requests(ROWS_PATH)).toHaveLength(1);
          });
          await returnToFederal(hook);
          expect(group()).toBeUndefined();
          act(() => {
            readyOf(hook.result.current).onShowAll(2026, 'campaign');
          });
          await waitFor(() => {
            expect(group()?.rows).toEqual(PAGE_ONE.items);
          });
          await settle();
          expect(cursors).toEqual([]);
          act(() => group()?.onMore());
        }
        await waitFor(() => {
          expect(group()?.status).toBe('loadingMore');
        });
        release();
        await waitFor(() => {
          expect(group()?.status).toBe('moreFailed');
        });
        await settle();
        expect(cursors).toEqual(['cursor-2']);
        expect(group()?.rows).toEqual(PAGE_ONE.items);
        // A background refresh of the retained first page isn't a cursor retry.
        await act(async () => {
          await hook.client.refetchQueries({ type: 'active' });
        });
        await settle();
        expect(cursors).toEqual(['cursor-2']);
        expect(group()?.status).toBe('moreFailed');
        act(() => group()?.onRetry());
        await waitFor(() => {
          expect(group()?.status).toBe(mode === 'linked' ? 'end' : 'ready');
        });
        expect(cursors).toEqual(
          mode === 'linked' ? ['cursor-2', 'cursor-2', 'cursor-3'] : ['cursor-2', 'cursor-2'],
        );
        if (mode === 'linked') expect(group()?.rows).toContainEqual(row);
      },
    );

    it.each(['default', 'explicit'])(
      'keeps a hold from the %s Federal read when its peer returns an earlier snapshot last',
      async (source) => {
        scopes();
        const explicit = render();
        await atScope(explicit, 'federal');
        await returnToFederal(explicit);
        const implicit = render();
        await waitFor(() => {
          expect(implicit.result.current).toMatchObject({ status: 'ready', refreshing: false });
        });
        const { client } = explicit;
        const unscoped = getGetPersonMoneyQueryKey(ID);
        const federal = getGetPersonMoneyQueryKey(ID, { scope: 'federal' });
        const first = source === 'default' ? unscoped : federal;
        const second = source === 'default' ? federal : unscoped;

        // The first request reaches the server second, after the peer took its snapshot.
        const sendFirst = delayFetch('request');
        const confirmation = client.refetchQueries({ queryKey: first, exact: true });
        const releaseSnapshot = delayResponse();
        const snapshot = client.refetchQueries({ queryKey: second, exact: true });
        await waitFor(() => {
          expect(requests(MONEY_PATH)).toHaveLength(5);
          expect(requests(MONEY_PATH).at(-1)?.query.scope).toBe(
            source === 'default' ? 'federal' : undefined,
          );
        });
        answer(json(200, heldFederal));
        sendFirst();
        await confirmation;
        expect(client.getQueryData(unscoped)).toEqual(heldFederal);
        expect(client.getQueryData(federal)).toEqual(heldFederal);
        releaseSnapshot();
        await snapshot;
        const redacted = {
          ...FEDERAL,
          periods: [...heldFederal.periods, ...FEDERAL.periods.slice(1)],
        };
        await waitFor(() => {
          for (const hook of [implicit, explicit]) {
            expect(hook.result.current).toMatchObject({ status: 'ready', refreshing: false });
            expect(readyOf(hook.result.current).money).toEqual(redacted);
          }
        });
        implicit.unmount();
        explicit.unmount();
        setOnline(false);
        const reopened = render();
        expect(readyOf(reopened.result.current).money).toEqual(redacted);
        await returnToFederal(reopened);
        expect(readyOf(reopened.result.current).money).toEqual(redacted);
        reopened.unmount();

        scopes();
        setOnline(true);
        const fresh = render();
        await waitFor(() => {
          expect(readyOf(fresh.result.current).money).toEqual(FEDERAL);
          expect(client.getQueryData(federal)).toEqual(FEDERAL);
        });
      },
    );

    it.each(['default', 'explicit'])(
      'applies a late hold from the %s read without replacing the newer Federal periods',
      async (source) => {
        scopes();
        const explicit = render();
        await atScope(explicit, 'federal');
        await returnToFederal(explicit);
        const implicit = render();
        await waitFor(() => {
          expect(implicit.result.current).toMatchObject({ status: 'ready', refreshing: false });
        });
        const { client } = explicit;
        const unscoped = getGetPersonMoneyQueryKey(ID);
        const federal = getGetPersonMoneyQueryKey(ID, { scope: 'federal' });
        const first = source === 'default' ? unscoped : federal;
        const second = source === 'default' ? federal : unscoped;

        // The earlier request reaches the server only after its peer has committed.
        const sendFirst = delayFetch('request');
        const confirmation = client.refetchQueries({ queryKey: first, exact: true });
        await client.refetchQueries({ queryKey: second, exact: true });
        expect(client.getQueryData(second)).toEqual(FEDERAL);
        answer(json(200, heldFederal));
        sendFirst();
        await confirmation;
        const expected = {
          ...FEDERAL,
          periods: [...heldFederal.periods, ...FEDERAL.periods.slice(1)],
        };
        await waitFor(() => {
          for (const hook of [implicit, explicit]) {
            expect(hook.result.current).toMatchObject({ status: 'ready', refreshing: false });
            expect(readyOf(hook.result.current).money).toEqual(expected);
          }
        });
        answer(apiError(500, 'internal'));
        await act(async () => {
          await client.refetchQueries({ type: 'active' });
        });
        for (const key of [unscoped, federal]) {
          expect(client.getQueryState(key)).toMatchObject({ status: 'error', data: expected });
        }
        implicit.unmount();
        explicit.unmount();
        setOnline(false);
        const reopened = render();
        expect(readyOf(reopened.result.current).money).toEqual(expected);
        await returnToFederal(reopened);
        expect(readyOf(reopened.result.current).money).toEqual(expected);
        expectHeldCampaign(reopened);
      },
    );

    it('keeps the newer Federal GET in both sections and offline when the default GET finishes last', async () => {
      scopes();
      const explicit = render();
      await atScope(explicit, 'federal');
      select(explicit, 'WA');
      await atScope(explicit, 'WA');
      const release = delayResponse();
      const other = render();
      await waitFor(() => {
        expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
          undefined,
          'WA',
          undefined,
        ]);
      });
      answer(json(200, heldFederal));
      select(explicit, 'federal');
      expect((await atScope(explicit, 'federal')).money).toEqual(heldFederal);
      release();
      await settle();
      expect(readyOf(other.result.current).money).toEqual(heldFederal);
      expect(readyOf(explicit.result.current).money).toEqual(heldFederal);
      other.unmount();
      explicit.unmount();
      setOnline(false);
      expect(readyOf(render().result.current).money).toEqual(heldFederal);
      expect(requests(MONEY_PATH)).toHaveLength(4);
    });

    it('keeps a newer Federal hold when a cold default request outlives the explicit cache', async () => {
      scopes();
      const explicit = render();
      await atScope(explicit, 'federal');
      select(explicit, 'WA');
      await atScope(explicit, 'WA');
      const { client } = explicit;
      // Model inactive entries expiring while the other section stays mounted.
      client.removeQueries({
        queryKey: getGetPersonMoneyQueryKey(ID),
        exact: true,
        type: 'inactive',
      });
      const release = delayResponse();
      const other = render();
      await waitFor(() => {
        expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
          undefined,
          'WA',
          undefined,
        ]);
      });
      answer(json(200, heldFederal));
      select(explicit, 'federal');
      expect((await atScope(explicit, 'federal')).money).toEqual(heldFederal);
      explicit.unmount();
      client.removeQueries({
        queryKey: getGetPersonMoneyQueryKey(ID, { scope: 'federal' }),
        exact: true,
        type: 'inactive',
      });
      release();
      await settle();
      expect(readyOf(other.result.current).money).toEqual(heldFederal);
      other.unmount();
      setOnline(false);
      expect(readyOf(render().result.current).money).toEqual(heldFederal);
      expect(requests(MONEY_PATH)).toHaveLength(4);
    });

    it('keeps the confirmed hold in a cold default section when the Federal refresh fails', async () => {
      setSessionPresence('present');
      scopes();
      const explicit = render();
      await atScope(explicit, 'federal');
      await returnToFederal(explicit);
      explicit.client.removeQueries({
        queryKey: getGetPersonMoneyQueryKey(ID),
        exact: true,
        type: 'inactive',
      });
      const release = delayResponse();
      const other = render();
      await waitFor(() => {
        expect(requests(MONEY_PATH)).toHaveLength(4);
      });
      await reportRow(explicit, SMALL, apiError(500, 'internal'));
      release();
      await settle();
      const held = readyOf(explicit.result.current).money;
      expect(held.periods[0]?.groups[0]?.rows).toEqual([heldRow, LARGE]);
      expect(readyOf(other.result.current).money).toEqual(held);
      other.unmount();
      explicit.unmount();
      setOnline(false);
      const reopened = render();
      expect(readyOf(reopened.result.current).money).toEqual(held);
      select(reopened, 'WA');
      expect(readyOf(reopened.result.current).money).toEqual(STATE);
      select(reopened, 'federal');
      expect(readyOf(reopened.result.current).money).toEqual(held);
    });

    it('finishes an uncached default read interrupted by a Washington hold', async () => {
      scopes();
      const state = render({ focus });
      await atScope(state, 'WA');
      state.client.removeQueries({
        queryKey: getGetPersonMoneyQueryKey(ID),
        exact: true,
        type: 'inactive',
      });
      const release = delayResponse();
      const other = render();
      await waitFor(() => {
        expect(requests(MONEY_PATH)).toHaveLength(3);
      });
      act(() => {
        holdMoneyRow(state.client, ID, target.reportTarget.targetKey);
      });
      release();
      await settle();
      expect(readyOf(other.result.current).money).toEqual(FEDERAL);
      expect(readyOf(state.result.current).money.periods[0]?.groups[1]?.rows[0]).toMatchObject({
        underReview: true,
        amountCents: null,
      });
    });

    it('propagates a hold from a Federal GET to offline Show all and topic pages', async () => {
      const committees = [SMALL.committee.key];
      const key = '2026:campaign';
      const page = [SMALL, LARGE, ...rowsFrom(0, 23)];
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => json(200, query.scope === 'WA' ? STATE : FEDERAL),
        },
        {
          method: 'GET',
          path: ROWS_PATH,
          reply: ({ query }) =>
            json(200, {
              items:
                query.committee === undefined ? page : query.channel === 'direct' ? [SMALL] : [],
              nextCursor: null,
            }),
        },
      ]);
      const hook = render({ committees });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows[key]?.rows).toEqual([SMALL]);
      });
      act(() => {
        readyOf(hook.result.current).committees?.onClear();
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).all[key]?.rows).toEqual(page);
      });
      select(hook, 'WA');
      await atScope(hook, 'WA');
      answer(json(200, heldFederal));
      select(hook, 'federal');
      expect((await atScope(hook, 'federal')).money).toEqual(heldFederal);
      hook.unmount();
      setOnline(false);
      const reopened = render({ committees });
      expect(readyOf(reopened.result.current).committees?.rows[key]?.rows).toEqual([heldRow]);
      act(() => {
        readyOf(reopened.result.current).committees?.onClear();
        readyOf(reopened.result.current).onShowAll(2026, 'campaign');
      });
      expect(readyOf(reopened.result.current).all[key]?.rows).toEqual([heldRow, ...page.slice(1)]);
      expect(requests(ROWS_PATH)).toHaveLength(3);
    });

    function expectHeldCampaign(hook: Hook) {
      const view = renderWithProviders(<FundingSectionBlock model={hook.result.current} />);
      expect(view.getByTestId('funding.group-campaign-row-0').textContent).toBe('Under review');
      expect(view.queryByTestId('funding.group-campaign-row-0-receipt')).toBeNull();
      expect(view.getByTestId('funding.group-campaign').textContent).not.toContain('$9,000');
      view.unmount();
    }

    it('redacts retained Show all pages after a cursor 404 and a scope round trip', async () => {
      const page = [SMALL, LARGE, ...rowsFrom(0, 23)];
      const key = '2026:campaign';
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) =>
            json(
              200,
              query.scope === 'WA' ? STATE : query.scope === 'federal' ? heldFederal : FEDERAL,
            ),
        },
        {
          method: 'GET',
          path: ROWS_PATH,
          reply: ({ query }) =>
            query.cursor === undefined
              ? json(200, { items: page, nextCursor: 'cursor-2' })
              : apiError(404, 'not_found'),
        },
      ]);
      const hook = render();
      await atScope(hook, 'federal');
      act(() => {
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).all[key]?.rows).toEqual(page);
      });
      act(() => readyOf(hook.result.current).all[key]?.onMore());
      await waitFor(() => {
        expect(readyOf(hook.result.current).all[key]?.status).toBe('moreFailed');
      });
      await returnToFederal(hook);
      expect(readyOf(hook.result.current).money).toEqual(heldFederal);
      hook.unmount();
      setOnline(false);
      const reopened = render();
      act(() => {
        readyOf(reopened.result.current).onShowAll(2026, 'campaign');
      });
      expect(readyOf(reopened.result.current).all[key]?.rows).toEqual([heldRow, ...page.slice(1)]);
      expectHeldCampaign(reopened);
      expect(requests(ROWS_PATH).map(({ query }) => query.cursor)).toEqual([undefined, 'cursor-2']);
    });

    it('does not revive a cached section after a summary 404 when a hold arrives', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      answer(apiError(404, 'not_found'));
      await act(async () => {
        await hook.client.refetchQueries({ queryKey: getGetPersonMoneyQueryKey(ID), exact: true });
      });
      await waitFor(() => {
        expect(hook.result.current).toBeNull();
      });
      act(() => {
        holdMoneyRow(hook.client, ID, SMALL.reportTarget.targetKey);
      });
      hook.unmount();
      setOnline(false);
      expect(render().result.current).toBeNull();
    });

    it('keeps a missing summary hidden when a later refresh fails after a hold', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      answer(apiError(404, 'not_found'));
      await act(async () => {
        await hook.client.refetchQueries({ type: 'active' });
      });
      await waitFor(() => {
        expect(hook.result.current).toBeNull();
      });
      holdMoneyRow(hook.client, ID, SMALL.reportTarget.targetKey);
      answer(apiError(500, 'internal'));
      await act(async () => {
        await hook.client.refetchQueries({ type: 'active' });
      });
      await settle();
      expect(hook.result.current).toBeNull();
      hook.unmount();
      setOnline(false);
      const reopened = render();
      expect(reopened.result.current).toBeNull();
      answer(json(200, heldFederal));
      setOnline(true);
      expect((await atScope(reopened, 'federal')).money).toEqual(heldFederal);
    });

    it.each(['default', 'explicit'])(
      'the %s Federal 404 hides both answers through an older response and offline reopening',
      async (missing) => {
        scopes();
        const explicit = render();
        await atScope(explicit, 'federal');
        await returnToFederal(explicit);
        const { client } = explicit;
        const implicit = render();
        await waitFor(() => {
          expect(implicit.result.current).toMatchObject({ status: 'ready', refreshing: false });
        });
        const unscoped = getGetPersonMoneyQueryKey(ID);
        const federal = getGetPersonMoneyQueryKey(ID, { scope: 'federal' });
        const release = delayResponse();
        const older = client.refetchQueries({
          queryKey: missing === 'default' ? federal : unscoped,
          exact: true,
        });
        answer(apiError(404, 'not_found'));
        await act(async () => {
          await client.refetchQueries({
            queryKey: missing === 'default' ? unscoped : federal,
            exact: true,
          });
        });
        await waitFor(() => {
          expect(implicit.result.current).toBeNull();
          expect(explicit.result.current).toBeNull();
        });
        release();
        await older;
        await settle();
        expect(client.getQueryData(unscoped)).toBeNull();
        expect(client.getQueryData(federal)).toBeNull();
        expect(client.getQueryData(getGetPersonMoneyQueryKey(ID, { scope: 'WA' }))).toEqual(STATE);
        explicit.unmount();
        implicit.unmount();
        const page = offlinePage(client);
        expect(page.result.current).toEqual({ status: 'notFound' });
        page.unmount();
        answer(json(200, heldFederal));
        setOnline(true);
        expect((await atScope(render(), 'federal')).money).toEqual(heldFederal);
        expect(client.getQueryData(federal)).toEqual(heldFederal);
      },
    );

    it('reopens a held Washington receipt offline after only the default answer expires', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await atScope(hook, 'WA');
      await reportRow(hook, target, apiError(500, 'internal'));
      const key = getGetPersonMoneyQueryKey(ID);
      hook.client.removeQueries({ queryKey: key, exact: true, type: 'inactive' });
      hook.unmount();
      const page = offlinePage(hook.client, focus);
      expect(page.result.current.status).toBe('ready');
      if (page.result.current.status !== 'ready') return;
      const section = readyOf(page.result.current.data.section);
      expect(section.focus).toEqual(focus);
      expect(section.money.scope).toBe('WA');
      expect(section.money.periods[0]?.groups[1]?.rows[0]).toMatchObject({
        key: target.key,
        underReview: true,
        amountCents: null,
        count: null,
        links: [],
      });
      expect(hook.client.getQueryData(key)).toBeUndefined();
      expect(requests(MONEY_PATH)).toHaveLength(3);
    });

    it('reopens the cached default scope offline after its implicit entry expires', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      await returnToFederal(hook);
      await reportRow(hook, SMALL, apiError(500, 'internal'));
      hook.client.removeQueries({
        queryKey: getGetPersonMoneyQueryKey(ID),
        exact: true,
        type: 'inactive',
      });
      hook.unmount();
      setOnline(false);
      const reopened = render();
      expect(readyOf(reopened.result.current).money.periods[0]?.groups[0]?.rows).toEqual([
        heldRow,
        LARGE,
      ]);
      await returnToFederal(reopened);
      expectHeldCampaign(reopened);
      expect(requests(MONEY_PATH)).toHaveLength(4);
    });

    it.each(['existing', 'new'])(
      'keeps the new scopes and second hold when a topic confirms the %s hold during refresh',
      async (kind) => {
        const alreadyHeld = kind === 'existing';
        answer(json(200, alreadyHeld ? { ...heldFederal, scopes: ['federal'] } : MONEY));
        const first = render();
        await atScope(first, 'federal');
        first.unmount();

        const heldLarge = {
          ...LARGE,
          amountCents: null,
          count: null,
          line: line('money.under_review', {}),
          sideLine: null,
          links: [],
          underReview: true,
        };
        // The summary started before the topic confirmed its hold.
        const rows = [alreadyHeld ? heldRow : SMALL, heldLarge];
        const periods = [moneyPeriod({ groups: [moneyGroup('campaign', rows)] })];
        stub.use([
          { method: 'GET', path: MONEY_PATH, reply: json(200, { ...FEDERAL, periods }) },
          {
            method: 'GET',
            path: ROWS_PATH,
            reply: ({ query }) =>
              json(200, { items: query.channel === 'direct' ? [heldRow] : [], nextCursor: null }),
          },
        ]);
        const release = delayResponse();
        const hook = render({ committees: [SMALL.committee.key] });
        await waitFor(() => {
          const data = readyOf(hook.result.current);
          expect(data.committees?.rows['2026:campaign']?.rows).toEqual([heldRow]);
          expect(data.money.periods[0]?.groups[0]?.rows).toEqual([heldRow, LARGE]);
          expect(data.scope).toBeNull();
        });
        release();
        await waitFor(() => {
          expect(hook.result.current).toMatchObject({ refreshing: false });
        });
        const data = readyOf(hook.result.current);
        expect(data.scope?.options).toEqual(['federal', 'WA']);
        expect(data.money.periods[0]?.groups[0]?.rows).toEqual([heldRow, heldLarge]);
        hook.unmount();
        setOnline(false);
        const reopened = render();
        expect(readyOf(reopened.result.current).money).toEqual(data.money);
        expect(requests(MONEY_PATH)).toHaveLength(2);
      },
    );

    function absencePeriod(cycle: number) {
      return moneyPeriod({
        cycle,
        groups: [moneyGroup('others', [])],
        ieNone: line('money.ie_none', { name: MONEY.name, through: `${String(cycle)}-06-30` }),
        noCommitteeMoney: line('money.no_committee_money', { cycle }),
        noneItemUrls: {
          ie: noneItemUrl('ie_none', cycle),
          committeeMoney: noneItemUrl('no_committee_money', cycle),
        },
        noneReportTargets: {
          ie: noneTarget('ie_none', cycle),
          committeeMoney: noneTarget('no_committee_money', cycle),
        },
      });
    }

    it.each(['first', 'last'])(
      'keeps both disputed absence statements offline when the held response arrives %s',
      async (order) => {
        scopes();
        const explicit = render();
        await atScope(explicit, 'federal');
        await returnToFederal(explicit);
        const implicit = render();
        await waitFor(() => {
          expect(implicit.result.current).toMatchObject({ refreshing: false });
        });
        const { client } = explicit;
        const unscoped = getGetPersonMoneyQueryKey(ID);
        const federal = getGetPersonMoneyQueryKey(ID, { scope: 'federal' });
        const previous = absencePeriod(2024);
        const current = absencePeriod(2026);
        const available = { ...FEDERAL, periods: [current, previous] };
        const held = {
          ...current,
          ieNone: line('money.under_review', {}),
          noCommitteeMoney: line('money.under_review', {}),
          noneItemUrls: { ie: null, committeeMoney: null },
          noneReportTargets: { ie: null, committeeMoney: null },
        };
        // The older request discovers the holds. The newer request has another period.
        answer(json(200, available));
        const sendFirst = delayFetch('request');
        const confirmation = client.refetchQueries({ queryKey: unscoped, exact: true });
        const release = order === 'first' ? delayResponse() : null;
        const snapshot = client.refetchQueries({ queryKey: federal, exact: true });
        if (!release) await snapshot;
        answer(json(200, { ...FEDERAL, periods: [held] }));
        sendFirst();
        await confirmation;
        if (release) {
          release();
          await snapshot;
        }
        const expected = { ...FEDERAL, periods: [held, previous] };
        expect(client.getQueryData(unscoped)).toEqual(expected);
        expect(client.getQueryData(federal)).toEqual(expected);
        answer(apiError(500, 'internal'));
        await act(async () => {
          await client.refetchQueries({ type: 'active' });
        });
        for (const key of [unscoped, federal]) {
          expect(client.getQueryState(key)).toMatchObject({ status: 'error', data: expected });
        }
        implicit.unmount();
        explicit.unmount();
        setOnline(false);
        const reopened = render();
        expect(readyOf(reopened.result.current).money).toEqual(expected);
        await returnToFederal(reopened);
        expect(readyOf(reopened.result.current).money).toEqual(expected);
        answer(json(200, available));
        setOnline(true);
        await waitFor(() => {
          expect(readyOf(reopened.result.current).money).toEqual(available);
          expect(client.getQueryData(unscoped)).toEqual(available);
        });
      },
    );

    it.each([
      { field: 'ieNone', key: 'ie', claim: 'ie_none' },
      { field: 'noCommitteeMoney', key: 'committeeMoney', claim: 'no_committee_money' },
    ] as const)(
      'holds only the reported $field through a failed refresh and offline switches',
      async ({ field, key, claim }) => {
        setSessionPresence('present');
        const periods = [2026, 2024].map(absencePeriod);
        stub.use([
          {
            method: 'GET',
            path: MONEY_PATH,
            reply: ({ query }) => json(200, query.scope === 'WA' ? STATE : { ...FEDERAL, periods }),
          },
        ]);
        const hook = render();
        await atScope(hook, 'federal');
        await returnToFederal(hook);
        answer(apiError(500, 'internal'), [
          {
            method: 'POST',
            path: '/v1/record-reports',
            reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
          },
        ]);
        act(() => {
          readyOf(hook.result.current).report.onOpen({ ...noneTarget(claim), subject: MONEY.name });
        });
        act(() => {
          readyOf(hook.result.current).report.onSubmit({
            reason: 'missing',
            sourceUrl: OFFICIAL,
            note: null,
          });
        });
        await waitFor(() => {
          expect(readyOf(hook.result.current).report.status).toBe('sent');
          expect(hook.result.current).toMatchObject({ refreshing: false });
        });
        const expected = periods.map((period) =>
          period.cycle !== 2026
            ? period
            : {
                ...period,
                [field]: line('money.under_review', {}),
                noneItemUrls: { ...period.noneItemUrls, [key]: null },
                noneReportTargets: { ...period.noneReportTargets, [key]: null },
              },
        );
        expect(readyOf(hook.result.current).money.periods).toEqual(expected);
        hook.unmount();
        setOnline(false);
        const reopened = render();
        expect(readyOf(reopened.result.current).money.periods).toEqual(expected);
        await returnToFederal(reopened);
        expect(readyOf(reopened.result.current).money.periods).toEqual(expected);
        const view = renderWithProviders(<FundingSectionBlock model={reopened.result.current} />);
        expect(view.getByTestId('funding.under-review').textContent).toBe('Under review');
        view.unmount();
        expect(requests(MONEY_PATH)).toHaveLength(4);
      },
    );

    it('keeps a topic hold in offline Show all after the summary refresh fails', async () => {
      const page = [SMALL, LARGE, ...rowsFrom(0, 23)];
      const key = '2026:campaign';
      stub.use([
        { method: 'GET', path: MONEY_PATH, reply: json(200, FEDERAL) },
        { method: 'GET', path: ROWS_PATH, reply: json(200, { items: page, nextCursor: null }) },
      ]);
      const first = render();
      await atScope(first, 'federal');
      act(() => {
        readyOf(first.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(first.result.current).all[key]?.rows).toEqual(page);
      });
      first.unmount();

      stub.use([
        { method: 'GET', path: MONEY_PATH, reply: apiError(500, 'internal') },
        {
          method: 'GET',
          path: ROWS_PATH,
          reply: ({ query }) =>
            json(200, { items: query.channel === 'direct' ? [heldRow] : [], nextCursor: null }),
        },
      ]);
      const filtered = render({ committees: [SMALL.committee.key] });
      await waitFor(() => {
        expect(readyOf(filtered.result.current).committees?.rows[key]?.rows).toEqual([heldRow]);
        expect(filtered.result.current).toMatchObject({ refreshing: false });
      });
      filtered.unmount();
      setOnline(false);
      const reopened = render();
      act(() => {
        readyOf(reopened.result.current).onShowAll(2026, 'campaign');
      });
      expect(readyOf(reopened.result.current).all[key]?.rows).toEqual([heldRow, ...page.slice(1)]);
      expect(readyOf(reopened.result.current).money.periods[0]?.groups[0]?.rows[0]).toEqual(
        heldRow,
      );
      expectHeldCampaign(reopened);
      expect(requests(MONEY_PATH)).toHaveLength(2);
      expect(requests(ROWS_PATH)).toHaveLength(3);
    });

    it('keeps complete topic pages readable after a failed refresh and an offline scope change', async () => {
      const committees = [SMALL.committee.key, LARGE.committee.key];
      const key = '2026:campaign';
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => json(200, query.scope === 'WA' ? STATE : FEDERAL),
        },
        {
          method: 'GET',
          path: ROWS_PATH,
          reply: ({ query }) =>
            json(200, {
              items: query.channel === 'direct' ? [SMALL, LARGE] : [],
              nextCursor: null,
            }),
        },
      ]);
      const hook = render({ committees });
      await atScope(hook, 'federal');
      await returnToFederal(hook);
      const campaign = () => readyOf(hook.result.current).committees?.rows[key];
      await waitFor(() => {
        expect(campaign()).toMatchObject({ rows: [SMALL, LARGE], status: 'ready' });
      });
      stub.use([
        { method: 'GET', path: MONEY_PATH, reply: apiError(500, 'internal') },
        { method: 'GET', path: ROWS_PATH, reply: apiError(500, 'internal') },
      ]);
      await act(async () => {
        holdMoneyRow(hook.client, ID, SMALL.reportTarget.targetKey);
        await hook.client.refetchQueries({ type: 'active' });
      });
      await settle();
      expect(campaign()).toMatchObject({ rows: [heldRow, LARGE], status: 'ready' });
      setOnline(false);
      await returnToFederal(hook);
      expect(campaign()).toMatchObject({ rows: [heldRow, LARGE], status: 'ready' });
      hook.unmount();
      const reopened = render({ committees });
      expect(readyOf(reopened.result.current).committees?.rows[key]).toMatchObject({
        rows: [heldRow, LARGE],
        status: 'ready',
      });
      expectHeldCampaign(reopened);
    });

    it('keeps a Show all hold in both Federal short lists across offline switches', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      await returnToFederal(hook);
      const page = [heldRow, LARGE, ...rowsFrom(0, 23)];
      stub.use([
        { method: 'GET', path: ROWS_PATH, reply: json(200, { items: page, nextCursor: null }) },
      ]);
      act(() => {
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).all['2026:campaign']?.rows).toEqual(page);
      });
      setOnline(false);
      await returnToFederal(hook);
      expect(readyOf(hook.result.current).all).toEqual({});
      expectHeldCampaign(hook);
      hook.unmount();
      const reopened = render();
      expect(readyOf(reopened.result.current).money.periods[0]?.groups[0]?.rows).toEqual([
        heldRow,
        LARGE,
      ]);
      expectHeldCampaign(reopened);
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
        undefined,
        'WA',
        'federal',
      ]);
    });

    it('keeps a hold learned by GET when an older Show all page arrives last', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      const key = '2026:campaign';
      const page = [SMALL, LARGE, ...rowsFrom(0, 23)];
      stub.use([
        { method: 'GET', path: ROWS_PATH, reply: json(200, { items: page, nextCursor: null }) },
      ]);
      const release = delayResponse();
      act(() => {
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(requests(ROWS_PATH)).toHaveLength(1);
      });
      const heldPage = [heldRow, ...page.slice(1)];
      stub.use([
        { method: 'GET', path: MONEY_PATH, reply: json(200, heldFederal) },
        { method: 'GET', path: ROWS_PATH, reply: json(200, { items: heldPage, nextCursor: null }) },
      ]);
      await act(async () => {
        await hook.client.refetchQueries({ queryKey: getGetPersonMoneyQueryKey(ID), exact: true });
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).money).toEqual(heldFederal);
      });
      release();
      await settle();
      expect(readyOf(hook.result.current).all[key]?.rows).toEqual(heldPage);
    });

    it('uses the confirmed hold when reversing a pending switch after closing the report', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render();
      const data = await atScope(hook, 'federal');
      answer({ kind: 'hang' }, [
        {
          method: 'POST',
          path: '/v1/record-reports',
          reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
        },
      ]);
      act(() => {
        data.report.onOpen({ ...SMALL.reportTarget, subject: SMALL.committee.name });
      });
      const release = delayResponse();
      act(() => {
        readyOf(hook.result.current).report.onSubmit({
          reason: 'wrong_value',
          sourceUrl: OFFICIAL,
          note: null,
        });
      });
      await waitFor(() => {
        expect(stub.requests.at(-1)?.method).toBe('POST');
      });
      act(() => {
        readyOf(hook.result.current).report.onClose();
      });
      select(hook, 'WA');
      expect(readyOf(hook.result.current).scope?.value).toBe('WA');
      release();
      await waitFor(() => {
        const money = hook.client.getQueryData<PersonMoney>(getGetPersonMoneyQueryKey(ID));
        expect(money?.periods[0]?.groups[0]?.rows[0]).toEqual(heldRow);
      });
      expect(readyOf(hook.result.current).report.status).toBe('idle');
      select(hook, 'federal');
      expect(hook.result.current).toMatchObject({
        refreshing: true,
        data: { scope: { value: 'federal' } },
      });
      expect(readyOf(hook.result.current).money.periods[0]?.groups[0]?.rows).toEqual([
        heldRow,
        LARGE,
      ]);
      hook.unmount();
    });

    it("finishes another section's pending first page after a confirmed hold", async () => {
      setSessionPresence('present');
      scopes();
      const reporter = render();
      const other = render();
      await atScope(reporter, 'federal');
      await atScope(other, 'federal');
      const release = delayResponse();
      act(() => {
        readyOf(other.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(requests(ROWS_PATH)).toHaveLength(1);
      });
      await reportRow(reporter, SMALL, json(200, heldFederal));
      release();
      await waitFor(() => {
        expect(readyOf(other.result.current).all['2026:campaign']).toMatchObject({
          status: 'ready',
          rows: PAGE_ONE.items,
        });
      });
    });

    it('resumes the requested Show all cursor when a Federal refresh confirms a hold', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      const key = '2026:campaign';
      act(() => {
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).all[key]?.status).toBe('ready');
      });
      const release = delayResponse();
      act(() => {
        readyOf(hook.result.current).all[key]?.onMore();
      });
      await waitFor(() => {
        expect(requests(ROWS_PATH).at(-1)?.query.cursor).toBe('cursor-2');
      });
      answer(json(200, heldFederal));
      await act(async () => {
        await hook.client.refetchQueries({ queryKey: getGetPersonMoneyQueryKey(ID), exact: true });
      });
      release();
      await settle();
      expect(readyOf(hook.result.current).money).toEqual(heldFederal);
      expect(readyOf(hook.result.current).all[key]?.rows).toEqual([
        ...PAGE_ONE.items,
        ...PAGE_TWO.items,
      ]);
      expect(requests(ROWS_PATH).map(({ query }) => query.cursor)).toEqual([
        undefined,
        'cursor-2',
        'cursor-2',
      ]);
    });

    it('hides a state amount, count and filing while the refresh is still pending', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render({ focus });
      await atScope(hook, 'WA');
      expect(target.count).toBe(6);
      await reportRow(hook, target, { kind: 'hang' });
      expect(readyOf(hook.result.current).money.periods[0]?.groups[1]?.rows[0]).toEqual({
        ...target,
        amountCents: null,
        count: null,
        line: line('money.under_review', {}),
        links: [],
        underReview: true,
      });
      hook.unmount();
    });

    it('hides a confirmed hold through a failed refresh and offline reopening', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      await returnToFederal(hook);
      await reportRow(hook, SMALL, apiError(500, 'internal'));
      expect(requests(MONEY_PATH)).toHaveLength(4);
      expect(readyOf(hook.result.current).money.periods[0]?.groups[0]?.rows).toEqual([
        heldRow,
        LARGE,
      ]);
      hook.unmount();
      setOnline(false);
      const reopened = render();
      expect(readyOf(reopened.result.current).money.periods[0]?.groups[0]?.rows).toEqual([
        heldRow,
        LARGE,
      ]);
      select(reopened, 'WA');
      expect(readyOf(reopened.result.current).money).toEqual(STATE);
      select(reopened, 'federal');
      expect(readyOf(reopened.result.current).money.periods[0]?.groups[0]?.rows[0]).toEqual(
        heldRow,
      );
      expect(requests(MONEY_PATH)).toHaveLength(4);
      scopes();
      setOnline(true);
      await waitFor(() => {
        expect(readyOf(reopened.result.current).money).toEqual(FEDERAL);
      });
    });

    it('redacts closed Show all and topic pages before reopening them offline', async () => {
      setSessionPresence('present');
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => json(200, query.scope === 'WA' ? STATE : FEDERAL),
        },
        {
          method: 'GET',
          path: ROWS_PATH,
          reply: ({ query }) =>
            json(200, {
              items: query.channel === 'direct' ? [SMALL, LARGE] : [],
              nextCursor: null,
            }),
        },
      ]);
      const committees = [SMALL.committee.key, LARGE.committee.key];
      const hook = render({ committees });
      const key = '2026:campaign';
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows[key]?.rows).toEqual([SMALL, LARGE]);
      });
      act(() => {
        readyOf(hook.result.current).committees?.onClear();
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).all[key]?.rows).toEqual([SMALL, LARGE]);
      });
      await returnToFederal(hook);
      await reportRow(hook, SMALL, json(200, heldFederal));
      expect(readyOf(hook.result.current).money).toEqual(heldFederal);
      hook.unmount();
      setOnline(false);
      const reopened = render({ committees });
      expect(readyOf(reopened.result.current).committees?.rows[key]?.rows).toEqual([
        heldRow,
        LARGE,
      ]);
      act(() => {
        readyOf(reopened.result.current).committees?.onClear();
        readyOf(reopened.result.current).onShowAll(2026, 'campaign');
      });
      expect(readyOf(reopened.result.current).all[key]?.rows).toEqual([heldRow, LARGE]);
      expect(requests(ROWS_PATH)).toHaveLength(3);
    });

    it('ignores an older default answer released after the explicit Federal hold', async () => {
      setSessionPresence('present');
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      await returnToFederal(hook);

      const stubbed = globalThis.fetch;
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await stubbed(input, init);
        await gate;
        return response;
      });
      const other = render();
      await waitFor(() => {
        expect(requests(MONEY_PATH)).toHaveLength(4);
      });
      // A concurrent request for a different scope must still finish.
      const updatedState = { ...STATE, stateSummary: null };
      scopes(json(200, updatedState));
      const washington = render({ focus });
      await waitFor(() => {
        expect(requests(MONEY_PATH).at(-1)?.query.scope).toBe('WA');
      });
      vi.stubGlobal('fetch', stubbed);
      await reportRow(hook, SMALL, json(200, heldFederal));
      expect(readyOf(hook.result.current).money).toEqual(heldFederal);
      release();
      await settle();
      expect(readyOf(other.result.current).money).toEqual(heldFederal);
      expect(readyOf(hook.result.current).money).toEqual(heldFederal);
      expect(readyOf(washington.result.current).money).toEqual(updatedState);
    });

    it('a failed switch is an error that retries the same scope', async () => {
      scopes(apiError(500, 'internal'));
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await waitFor(() => {
        expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
      });
      scopes();
      act(() => {
        const model = hook.result.current;
        if (model?.status === 'error') model.onRetry();
      });
      await atScope(hook, 'WA');
      expect(requests(MONEY_PATH).map((request) => request.query.scope)).toEqual([
        undefined,
        'WA',
        'WA',
      ]);
    });

    it('a missing scope after switching hides the section', async () => {
      scopes(apiError(404, 'not_found'));
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await waitFor(() => {
        expect(hook.result.current).toBeNull();
      });
    });

    it.each([
      [200, json(200, STATE)],
      [404, apiError(404, 'not_found')],
      [500, apiError(500, 'internal')],
    ] as const)(
      'keeps the page while rechecking a cached Washington 404 and handles the new %i',
      async (status, reply) => {
        scopes(apiError(404, 'not_found'));
        const first = render();
        await atScope(first, 'federal');
        select(first, 'WA');
        await waitFor(() => {
          expect(first.result.current).toBeNull();
        });
        first.unmount();

        answer(json(200, FEDERAL), [
          { method: 'GET', path: `/v1/people/${person.slug}`, reply: json(200, person) },
        ]);
        const page = renderPage();
        const section = () => {
          const model = page.result.current;
          if (model.status !== 'ready') throw new Error(`expected page, got ${model.status}`);
          return model.data.section;
        };
        await waitFor(() => {
          expect(section()).toMatchObject({ status: 'ready', refreshing: false });
        });
        scopes(reply);
        const release = delayResponse();
        act(() => readyOf(section()).scope?.onSelect('WA'));
        await settle();
        expect(requests(MONEY_PATH).map(({ query }) => query)).toEqual([
          {},
          { scope: 'WA' },
          {},
          { scope: 'WA' },
        ]);
        expect(section()).toMatchObject({
          status: 'ready',
          refreshing: true,
          data: { money: FEDERAL, scope: { value: 'WA' } },
        });
        release();
        if (status === 404) {
          await waitFor(() => {
            expect(page.result.current).toEqual({ status: 'notFound' });
          });
          return;
        }
        if (status === 500) {
          await waitFor(() => {
            expect(section()).toMatchObject({ status: 'error', code: 'internal' });
          });
          scopes();
          const failed = section();
          if (failed.status !== 'error') throw new Error('expected retry');
          act(failed.onRetry);
        }
        await waitFor(() => {
          expect(readyOf(section()).money).toEqual(STATE);
        });
        expect(
          requests(MONEY_PATH)
            .slice(4)
            .map(({ query }) => query),
        ).toEqual(status === 500 ? [{ scope: 'WA' }] : []);
        expect(requests(ROWS_PATH)).toEqual([]);
      },
    );

    it('keeps focus and offers a working retry on the Funding page after a cached scope 404', async () => {
      scopes(apiError(404, 'not_found'));
      const first = render({ focus });
      await waitFor(() => {
        expect(first.result.current).toBeNull();
      });
      first.unmount();

      answer(json(200, FEDERAL), [
        { method: 'GET', path: `/v1/people/${person.slug}`, reply: json(200, person) },
      ]);
      const page = renderWithProviders(
        <QueryClientProvider client={first.client}>
          <PersonFundingScreen slug={person.slug} focus={null} cycle={null} committees={null} />
        </QueryClientProvider>,
      );
      const federal = await page.findByTestId('funding.scope-federal');
      const washington = page.getByTestId('funding.scope-WA');
      const heading = page.getByRole('heading', { level: 2, name: 'Funding' });
      const footer = page.getByTestId('funding.footer');
      scopes(apiError(500, 'internal'));
      const release = delayResponse();
      act(() => {
        federal.focus();
      });
      fireEvent.keyDown(federal, { key: 'ArrowRight' });
      await settle();
      expect(document.activeElement).toBe(washington);
      expect(washington.getAttribute('aria-checked')).toBe('true');
      expect(page.getByRole('heading', { level: 2, name: 'Funding' })).toBe(heading);
      expect(page.getByTestId('funding.footer')).toBe(footer);
      expect(page.getByTestId('funding.section').getAttribute('aria-busy')).toBe('true');
      expect(page.queryByTestId('funding.group-campaign')).toBeNull();
      release();

      const retry = await page.findByTestId('funding.section-retry');
      expect(page.queryByTestId('funding.not-found')).toBeNull();
      scopes();
      fireEvent.click(retry);
      expect((await page.findByTestId('funding.group-state')).textContent).toContain(
        target.committee.name,
      );
      expect(requests(MONEY_PATH).map(({ query }) => query.scope)).toEqual([
        undefined,
        'WA',
        undefined,
        'WA',
        'WA',
      ]);
      expect(requests(ROWS_PATH)).toEqual([]);
      page.unmount();
    });

    it('shows cached Washington offline and refreshes it on reconnect', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await atScope(hook, 'WA');
      select(hook, 'federal');
      await atScope(hook, 'federal');

      setOnline(false);
      select(hook, 'WA');
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        stale: true,
        refreshing: false,
        data: { scope: { value: 'WA' }, money: STATE },
      });
      expect(requests(MONEY_PATH)).toHaveLength(3);

      scopes(json(200, { ...STATE, stateSummary: null }));
      setOnline(true);
      await waitFor(() => {
        expect(hook.result.current).toMatchObject({
          status: 'ready',
          stale: false,
          refreshing: false,
          data: { scope: { value: 'WA' }, money: { scope: 'WA', stateSummary: null } },
        });
      });
      expect(requests(MONEY_PATH).map((request) => request.query.scope)).toEqual([
        undefined,
        'WA',
        'federal',
        'WA',
      ]);
    });

    it('can return offline to the default answer before an explicit Federal request', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await atScope(hook, 'WA');
      setOnline(false);
      select(hook, 'federal');
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        stale: true,
        refreshing: false,
        data: { scope: { value: 'federal' }, money: { personId: ID, scope: 'federal' } },
      });
      expect(requests(MONEY_PATH)).toHaveLength(2);
      setOnline(true);
      await waitFor(() => {
        expect(requests(MONEY_PATH).map((request) => request.query.scope)).toEqual([
          undefined,
          'WA',
          'federal',
        ]);
        expect(hook.result.current).toMatchObject({ stale: false, refreshing: false });
      });
    });

    it('keeps an uncached offline scope pending until it answers on reconnect', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      setOnline(false);
      select(hook, 'WA');
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        stale: true,
        refreshing: true,
        data: { scope: { value: 'WA' }, money: { scope: 'federal' } },
      });
      expect(requests(MONEY_PATH)).toHaveLength(1);
      setOnline(true);
      expect((await atScope(hook, 'WA')).money).toEqual(STATE);
    });

    it('a failed switch to cached Washington retries Washington and uses the new answer', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await atScope(hook, 'WA');
      select(hook, 'federal');
      await atScope(hook, 'federal');

      scopes(apiError(500, 'internal'));
      select(hook, 'WA');
      await waitFor(() => {
        expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
      });
      scopes(json(200, { ...STATE, stateSummary: null }));
      act(() => {
        const model = hook.result.current;
        if (model?.status === 'error') model.onRetry();
      });
      await waitFor(() => {
        expect(hook.result.current).toMatchObject({
          status: 'ready',
          refreshing: false,
          data: { money: { scope: 'WA', stateSummary: null } },
        });
      });
      expect(requests(MONEY_PATH).map((request) => request.query.scope)).toEqual([
        undefined,
        'WA',
        'federal',
        'WA',
        'WA',
      ]);
    });

    it('keeps Washington and suspends all rows until cached Federal answers', async () => {
      stub.use([
        {
          method: 'GET',
          path: MONEY_PATH,
          reply: ({ query }) => json(200, query.scope === 'WA' ? STATE : FEDERAL),
        },
        { method: 'GET', path: ROWS_PATH, reply: json(200, { items: [], nextCursor: null }) },
      ]);
      const hook = render({ committees: ['fec:C00000001'] });
      await atScope(hook, 'federal');
      // The default request and the explicit Federal request have separate cache entries.
      select(hook, 'WA');
      await atScope(hook, 'WA');
      select(hook, 'federal');
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:earmarked']?.status).toBe(
          'ready',
        );
      });
      select(hook, 'WA');
      await atScope(hook, 'WA');
      const before = requests(ROWS_PATH).length;

      // Record requests immediately but hold the response until the pending state is checked.
      const stubbed = globalThis.fetch;
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await stubbed(input, init);
        await gate;
        return response;
      });
      select(hook, 'federal');
      act(() => {
        readyOf(hook.result.current).onShowAll(2026, 'campaign');
      });
      await settle();
      expect(requests(MONEY_PATH).map((request) => request.query.scope)).toEqual([
        undefined,
        'WA',
        'federal',
        'WA',
        'federal',
      ]);
      expect(requests(ROWS_PATH)).toHaveLength(before);
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        refreshing: true,
        data: { scope: { value: 'federal' }, money: { scope: 'WA' }, committees: null, all: {} },
      });
      release();
      await waitFor(() => {
        expect(readyOf(hook.result.current).all['2026:campaign']?.status).toBe('end');
      });
      expect(readyOf(hook.result.current).money.scope).toBe('federal');
      const resumed = requests(ROWS_PATH).slice(before);
      expect(resumed.map((request) => request.query.scope)).toEqual([
        'federal',
        'federal',
        'federal',
      ]);
      expect(resumed.map((request) => request.query.committee)).toEqual([
        undefined,
        'fec:C00000001',
        'fec:C00000001',
      ]);
    });

    it('a failed background refresh of the selected scope keeps its answer', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      select(hook, 'WA');
      await atScope(hook, 'WA');
      scopes(apiError(500, 'internal'));
      await act(async () => {
        await hook.client.refetchQueries({ type: 'active' });
      });
      await settle();
      expect(requests(MONEY_PATH)).toHaveLength(3);
      expect(readyOf(hook.result.current).money).toEqual(STATE);

      select(hook, 'federal');
      await atScope(hook, 'federal');
      setOnline(false);
      select(hook, 'WA');
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        stale: true,
        refreshing: false,
        data: { scope: { value: 'WA' }, money: STATE },
      });
      expect(requests(MONEY_PATH)).toHaveLength(4);
    });

    it('can return offline to the default scope after its background refresh fails', async () => {
      scopes();
      const hook = render();
      await atScope(hook, 'federal');
      answer(apiError(500, 'internal'));
      await act(async () => {
        await hook.client.refetchQueries({ type: 'active' });
      });
      scopes();
      select(hook, 'WA');
      await atScope(hook, 'WA');
      setOnline(false);
      select(hook, 'federal');
      expect(hook.result.current).toMatchObject({
        status: 'ready',
        stale: true,
        refreshing: false,
        data: { scope: { value: 'federal' }, money: FEDERAL },
      });
      expect(requests(MONEY_PATH)).toHaveLength(3);
    });

    it('seven show-all hooks, always', async () => {
      scopes();
      const showAll = vi.spyOn(moneyRows, 'useMoneyRowsPages');
      const topics = vi.spyOn(moneyRows, 'useTopicRowsPages');
      const counts: number[][] = [];
      const hook = renderHookWithClient(() => {
        const before = [showAll.mock.calls.length, topics.mock.calls.length] as const;
        const section = useFundingSection({ personId: ID, shown: true, focus: null, cycle: null });
        counts.push([showAll.mock.calls.length - before[0], topics.mock.calls.length - before[1]]);
        return section;
      });
      const data = await atScope(hook, 'federal');
      act(() => {
        data.onSelectCycle(2024);
      });
      expect(readyOf(hook.result.current).selectedCycle).toBe(2024);
      select(hook, 'WA');
      await atScope(hook, 'WA');
      expect(counts.length).toBeGreaterThanOrEqual(5);
      for (const count of counts) expect(count).toEqual([7, 2]);
    });
  });

  describe('the rows a topic line names', () => {
    const KEYS = ['fec:C00000001', 'fec:C00000002'] as const;
    const NAMED_ONE: MoneyRowPage = {
      items: [directRow(COMMITTEE_B, 2_000_000), directRow(COMMITTEE_A, 900_000)],
      nextCursor: 'named-2',
    };
    const NAMED_TWO: MoneyRowPage = {
      items: [directRow(COMMITTEE_A, 400_000, { election: 'primary' })],
      nextCursor: null,
    };

    /** The named rows' pages; a request for any other rows is a "Show all" one. */
    function named(failFirst = false): (request: RecordedRequest) => StubReply {
      let failed = false;
      return (request) => {
        if (request.query.committee === undefined) return pages(request);
        if (failFirst && !failed && request.query.channel === 'direct') {
          failed = true;
          return apiError(500, 'internal');
        }
        if (request.query.channel === 'earmarked_through') {
          return json(200, { items: [], nextCursor: null });
        }
        return json(200, request.query.cursor === 'named-2' ? NAMED_TWO : NAMED_ONE);
      };
    }

    function answerNamed(reply: (request: RecordedRequest) => StubReply): void {
      stub.use([
        { method: 'GET', path: MONEY_PATH, reply: json(200, MONEY) },
        { method: 'GET', path: ROWS_PATH, reply },
      ]);
    }

    function namedRequests(): RecordedRequest[] {
      return requests(ROWS_PATH).filter((request) => request.query.committee !== undefined);
    }

    it('topic rows for both groups', async () => {
      answerNamed(named());
      const hook = render({ committees: KEYS });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.status).toBe(
          'ready',
        );
      });
      const firstPages = namedRequests().filter((request) => request.query.cursor === undefined);
      expect(firstPages.map((request) => request.query)).toEqual([
        {
          scope: 'federal',
          cycle: '2026',
          channel: 'direct',
          recipientKind: 'campaign',
          committee: 'fec:C00000001,fec:C00000002',
          limit: '50',
        },
        {
          scope: 'federal',
          cycle: '2026',
          channel: 'earmarked_through',
          recipientKind: 'campaign',
          committee: 'fec:C00000001,fec:C00000002',
          limit: '50',
        },
      ]);
      const { committees } = readyOf(hook.result.current);
      expect(committees?.keys).toEqual(KEYS);
      expect(committees?.rows['2026:earmarked']).toMatchObject({ rows: [], status: 'ready' });
    });

    it('every page of the named rows', async () => {
      answerNamed(named());
      const hook = render({ committees: KEYS });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.rows).toHaveLength(
          3,
        );
      });
      await settle();
      // The second page came with no onMore, and the rows keep the order they were sent in.
      expect(
        namedRequests()
          .filter((request) => request.query.channel === 'direct')
          .map((request) => request.query.cursor),
      ).toEqual([undefined, 'named-2']);
      expect(
        readyOf(hook.result.current).committees?.rows['2026:campaign']?.rows.map((row) => row.key),
      ).toEqual([...NAMED_ONE.items, ...NAMED_TWO.items].map((row) => row.key));
      expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.status).toBe('ready');
    });

    it('no keys, no call', async () => {
      answerNamed(named());
      const none = render({ committees: null });
      await waitFor(() => {
        expect(none.result.current?.status).toBe('ready');
      });
      const empty = render({ committees: [] });
      await waitFor(() => {
        expect(empty.result.current?.status).toBe('ready');
      });
      await settle();
      expect(readyOf(none.result.current).committees).toBeNull();
      expect(requests(ROWS_PATH)).toEqual([]);
    });

    it('clear drops the filter', async () => {
      answerNamed(named());
      const hook = render({ committees: KEYS });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.status).toBe(
          'ready',
        );
      });
      await settle();
      const before = requests(ROWS_PATH).length;
      act(() => {
        readyOf(hook.result.current).committees?.onClear();
      });
      expect(readyOf(hook.result.current).committees).toBeNull();
      // Another period: the filter stays dropped and nothing more is asked for.
      act(() => {
        readyOf(hook.result.current).onSelectCycle(2024);
      });
      await settle();
      expect(readyOf(hook.result.current).committees).toBeNull();
      expect(requests(ROWS_PATH)).toHaveLength(before);
    });

    it('the filter holds across a period change', async () => {
      answerNamed(named());
      const hook = render({ committees: KEYS });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.status).toBe(
          'ready',
        );
      });
      act(() => {
        readyOf(hook.result.current).onSelectCycle(2024);
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2024:campaign']?.status).toBe(
          'ready',
        );
      });
      expect(Object.keys(readyOf(hook.result.current).committees?.rows ?? {})).toEqual([
        '2024:campaign',
        '2024:earmarked',
      ]);
    });

    it('a failed group can retry', async () => {
      answerNamed(named(true));
      const hook = render({ committees: KEYS });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.status).toBe(
          'failed',
        );
      });
      expect(readyOf(hook.result.current).committees?.rows['2026:earmarked']?.status).toBe('ready');
      act(() => {
        readyOf(hook.result.current).committees?.rows['2026:campaign']?.onRetry();
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.rows).toHaveLength(
          3,
        );
      });
      expect(readyOf(hook.result.current).committees?.rows['2026:campaign']?.status).toBe('ready');
    });
  });
});

describe('the depth families', () => {
  /** A fixture's answer, served by the stub as E-FND-01's. */
  function served(money: PersonMoney): PersonMoney {
    return { ...money, personId: ID };
  }

  it('scope names and systems pass through', async () => {
    const money = served(fundingLocalScope.data.money);
    answer(json(200, money));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    const data = readyOf(hook.result.current);
    expect(data.money.scopeViews).toEqual([
      { scope: 'WA', level: 'state', name: 'Washington', system: 'Fixture Disclosure Commission' },
      {
        scope: 'WA-FIXCO',
        level: 'local',
        name: 'Fixture County',
        system: 'Fixture County Elections Office',
      },
    ]);
    // The control lists the scopes in the same order as their views.
    expect(data.scope?.options).toEqual(data.money.scopeViews.map((view) => view.scope));
    expect(data.scope?.value).toBe('WA-FIXCO');
  });

  it('sources pass through', async () => {
    const money = served(fundingSources.data.money);
    answer(json(200, money));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    const [period] = readyOf(hook.result.current).money.periods;
    const [sent] = money.periods;
    expect(period?.sources).toEqual(sent?.sources);
    expect(period?.sourceLines).toEqual(sent?.sourceLines);
    // Largest share first, as sent, then the share that could not be classified.
    expect(period?.sourceLines?.groups.map((group) => group.code)).toEqual([
      'health',
      'education',
      'real_estate',
      'environment',
      'not_classified',
    ]);
  });

  it('spending and lobbying pass through', async () => {
    const spending = served(fundingCampaignSpending.data.money);
    answer(json(200, spending));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).money.periods[0]?.spending).toEqual(
      spending.periods[0]?.spending,
    );
    queryClientFake.reset();
    const lobbying = served(fundingLobbying.data.money);
    answer(json(200, lobbying));
    const next = render();
    await waitFor(() => {
      expect(next.result.current?.status).toBe('ready');
    });
    expect(readyOf(next.result.current).money.lobbying).toEqual(lobbying.lobbying);
  });
});
