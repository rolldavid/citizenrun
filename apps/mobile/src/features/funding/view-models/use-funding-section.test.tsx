import type { MoneyRow, MoneyRowPage, PersonMoney } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemFocus } from '@/features/record';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import type { FundingSectionData, FundingSectionModel } from './funding-section.types';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  FIXTURE_PERSON,
  directRow,
  moneyGroup,
  moneyPeriod,
  personMoney,
} from './money-fixture-builders';
import { useFundingSection } from './use-funding-section';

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

function render(input: { shown?: boolean; focus?: ItemFocus; cycle?: number | null } = {}) {
  return renderHookWithClient(() =>
    useFundingSection({
      personId: ID,
      shown: input.shown ?? true,
      focus: input.focus ?? null,
      cycle: input.cycle ?? null,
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
      { cycle: '2026', channel: 'direct', recipientKind: 'campaign', limit: '25' },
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
});
