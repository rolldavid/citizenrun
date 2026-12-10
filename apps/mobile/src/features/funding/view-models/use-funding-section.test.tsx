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
          cycle: '2026',
          channel: 'direct',
          recipientKind: 'campaign',
          committee: 'fec:C00000001,fec:C00000002',
          limit: '50',
        },
        {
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
