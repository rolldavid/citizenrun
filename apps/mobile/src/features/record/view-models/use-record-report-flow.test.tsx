import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportClientError } from '@/lib/client-errors';
import type * as ClientErrors from '@/lib/client-errors';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { FX_DANA, FX_MEASURE_101, FX_QUOTE_HASH, FX_VOTE_101 } from './record-fixture-builders';
import type { ReportSheetTarget } from './shared.types';
import { useRecordReportFlow } from './use-record-report-flow';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('@/lib/client-errors', async (importOriginal) => ({
  ...(await importOriginal<typeof ClientErrors>()),
  reportClientError: vi.fn(),
}));

const OFFICIAL = 'https://docquery.fec.gov/cgi-bin/forms/C00000001/1234567/';
const DUE = '2026-11-23T17:00:00.000Z';
const MONEY_ROW: ReportSheetTarget = {
  targetType: 'money_row',
  targetKey: 'fec:2026:C00000002:C00000001:direct',
  subject: 'Fixture Committee A PAC',
};
const PLATFORM: ReportSheetTarget = {
  targetType: 'entity_platform',
  targetKey: 'fec:C00000001',
  subject: 'Fixture Committee A PAC',
};
const NONE_LINE: ReportSheetTarget = {
  targetType: 'funding_none',
  targetKey: 'person:fixture|US|2026|ie_none',
  subject: 'Dana Fixture',
};

const VOTE: ReportSheetTarget = {
  targetType: 'member_vote',
  targetKey: `${FX_VOTE_101}|${FX_DANA}`,
  subject: 'ZZ 101',
};
const LABEL: ReportSheetTarget = {
  targetType: 'measure_label',
  targetKey: FX_MEASURE_101,
  subject: 'ZZ 101',
};
const CLAIM: ReportSheetTarget = {
  targetType: 'claim',
  targetKey: `${FX_DANA}|zz-senate|topic-a.end-program-a|votes`,
  subject: 'Fixture topic A',
};
const QUOTE: ReportSheetTarget = {
  targetType: 'person_quote',
  targetKey: `${FX_DANA}|topic-a|${FX_QUOTE_HASH}`,
  subject: 'Fixture topic A',
};
const TOPIC_LINE: ReportSheetTarget = {
  targetType: 'topic_line',
  targetKey: `${FX_DANA}|topic-a`,
  subject: 'Fixture topic A',
};
const CLERK = 'https://clerk.example.org/journal/2025/101';

let stub: ApiStub;
let onUnauthorized: ReturnType<typeof vi.fn<() => void>>;

function answer(reply: StubReply): void {
  stub.use([{ method: 'POST', path: '/v1/record-reports', reply }]);
}

function reportRequests() {
  return stub.requests.filter(
    (request) => request.method === 'POST' && request.path === '/v1/record-reports',
  );
}

function render(refetch: () => void = vi.fn()) {
  return renderHookWithClient(() => useRecordReportFlow({ refetch }));
}

/** Lets the answer and the state it sets arrive. */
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
  onUnauthorized = vi.fn<() => void>();
  configureTestApiClient({ onUnauthorized });
  setSessionPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(reportClientError).mockReset();
  vi.restoreAllMocks();
  resetSessionPresence();
});

describe('useRecordReportFlow', () => {
  it('reasons come from reasonsFor', () => {
    const hook = render();
    expect(hook.result.current.reasons).toEqual([]);
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    expect(hook.result.current.reasons).toEqual(['wrong_value', 'wrong_person', 'not_netted']);
    act(() => {
      hook.result.current.onOpen(PLATFORM);
    });
    expect(hook.result.current.reasons).toEqual(['wrong_value']);
    act(() => {
      hook.result.current.onOpen(NONE_LINE);
    });
    expect(hook.result.current.reasons).toEqual(['missing']);
    expect(hook.result.current.target).toEqual(NONE_LINE);
  });

  it('signed out opens nothing', () => {
    setSessionPresence('absent');
    const hook = render();
    expect(hook.result.current.signedIn).toBe(false);
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    expect(hook.result.current.target).toBeNull();
    expect(hook.result.current.supportHref).toBe('http://api.test/support');
  });

  it('link_invalid without a request', async () => {
    answer(json(201, { id: 'r1', held: true, dueAt: DUE }));
    const hook = render();
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    act(() => {
      hook.result.current.onSubmit({
        reason: 'wrong_value',
        sourceUrl: 'http://fec.gov/x',
        note: null,
      });
    });
    await settle();
    expect(reportRequests()).toHaveLength(0);
    expect(hook.result.current.status).toBe('error');
    expect(hook.result.current.errorCode).toBe('link_invalid');
  });

  it('never optimistic', async () => {
    answer({ kind: 'hang' });
    const refetch = vi.fn();
    const hook = render(refetch);
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    act(() => {
      hook.result.current.onSubmit({
        reason: 'not_netted',
        sourceUrl: ` ${OFFICIAL} `,
        note: '  ',
      });
    });
    await settle();
    expect(hook.result.current.status).toBe('sending');
    expect(hook.result.current.result).toBeNull();
    expect(refetch).not.toHaveBeenCalled();
    expect(reportRequests().map((request) => request.body)).toEqual([
      {
        targetType: 'money_row',
        targetKey: 'fec:2026:C00000002:C00000001:direct',
        sourceUrl: OFFICIAL,
        reason: 'not_netted',
        note: null,
      },
    ]);
    // A second press while one is in flight sends nothing more.
    act(() => {
      hook.result.current.onSubmit({ reason: 'not_netted', sourceUrl: OFFICIAL, note: null });
    });
    await settle();
    expect(reportRequests()).toHaveLength(1);
  });

  it('refetch after a held report', async () => {
    answer(json(201, { id: 'r1', held: true, dueAt: DUE }));
    const refetch = vi.fn();
    const hook = render(refetch);
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    act(() => {
      hook.result.current.onSubmit({ reason: 'wrong_value', sourceUrl: OFFICIAL, note: null });
    });
    await settle();
    expect(hook.result.current.status).toBe('sent');
    expect(hook.result.current.result).toEqual({ held: true, dueAt: DUE });
    expect(refetch).toHaveBeenCalledTimes(1);

    answer(json(201, { id: 'r2', held: false, dueAt: DUE }));
    const queued = vi.fn();
    const other = render(queued);
    act(() => {
      other.result.current.onOpen(PLATFORM);
    });
    act(() => {
      other.result.current.onSubmit({ reason: 'wrong_value', sourceUrl: OFFICIAL, note: null });
    });
    await settle();
    expect(other.result.current.status).toBe('sent');
    expect(other.result.current.result).toEqual({ held: false, dueAt: DUE });
    expect(queued).not.toHaveBeenCalled();
  });

  it('source_not_official is shown', async () => {
    answer(apiError(422, 'source_not_official'));
    const hook = render();
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    act(() => {
      hook.result.current.onSubmit({ reason: 'wrong_value', sourceUrl: OFFICIAL, note: null });
    });
    await settle();
    expect(hook.result.current.status).toBe('error');
    expect(hook.result.current.errorCode).toBe('source_not_official');
    expect(hook.result.current.target).toEqual(MONEY_ROW);
  });

  it('daily limit', async () => {
    const toasts: OptimisticFailure[] = [];
    const unsubscribe = subscribeOptimisticFailures((failure) => toasts.push(failure));
    answer(apiError(429, 'daily_limit_reached'));
    const hook = render();
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    act(() => {
      hook.result.current.onSubmit({ reason: 'wrong_value', sourceUrl: OFFICIAL, note: null });
    });
    await settle();
    unsubscribe();
    expect(hook.result.current.status).toBe('error');
    expect(hook.result.current.errorCode).toBe('daily_limit_reached');
    expect(toasts).toEqual([]);
  });

  it('a 401 closes the sheet', async () => {
    answer(apiError(401, 'unauthenticated'));
    const hook = render();
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    act(() => {
      hook.result.current.onSubmit({ reason: 'wrong_value', sourceUrl: OFFICIAL, note: null });
    });
    await settle();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.errorCode).toBeNull();

    // The app's 401 path ends the session.
    act(() => {
      setSessionPresence('absent');
    });
    expect(hook.result.current.signedIn).toBe(false);
    expect(hook.result.current.target).toBeNull();
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.result).toBeNull();
  });

  it('the note is never kept', async () => {
    const MARKER = 'note-marker-7f3a';
    const logged: unknown[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    answer(json(201, { id: 'r1', held: false, dueAt: DUE }));
    const hook = render();
    act(() => {
      hook.result.current.onOpen(MONEY_ROW);
    });
    act(() => {
      hook.result.current.onSubmit({
        reason: 'wrong_value',
        sourceUrl: OFFICIAL,
        note: `The refund ${MARKER} is on page 4.`,
      });
    });
    await settle();
    // Sent once, in the request body only.
    expect(reportRequests().map((request) => request.body)).toMatchObject([
      { note: `The refund ${MARKER} is on page 4.` },
    ]);
    expect(JSON.stringify(hook.result.current)).not.toContain(MARKER);

    act(() => {
      hook.result.current.onClose();
    });
    expect(hook.result.current.target).toBeNull();
    expect(JSON.stringify(hook.result.current)).not.toContain(MARKER);
    // No query and no mutation of the client keeps it.
    await waitFor(() => {
      expect(
        JSON.stringify(
          hook.client
            .getMutationCache()
            .getAll()
            .map((m) => m.state.variables),
        ),
      ).not.toContain(MARKER);
    });
    expect(
      JSON.stringify(
        hook.client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain(MARKER);
    // Nothing reported or logged carries it.
    expect(JSON.stringify(vi.mocked(reportClientError).mock.calls)).not.toContain(MARKER);
    expect(JSON.stringify(logged)).not.toContain(MARKER);
  });

  it('record targets take their reasons from reasonsFor', () => {
    const hook = render();
    const reasonsOf = (target: ReportSheetTarget) => {
      act(() => {
        hook.result.current.onOpen(target);
      });
      return hook.result.current.reasons;
    };
    expect(reasonsOf(VOTE)).toEqual(['wrong_value', 'wrong_person']);
    expect(reasonsOf(LABEL)).toEqual(['wrong_value', 'wrong_placement']);
    expect(reasonsOf(CLAIM)).toEqual(['wrong_value']);
    expect(reasonsOf(QUOTE)).toEqual(['not_theirs', 'newer_statement']);
    expect(reasonsOf(TOPIC_LINE)).toEqual(['missing', 'wrong_value']);
  });

  it('a claim report sends no measure key', async () => {
    answer(json(201, { id: 'r1', held: false, dueAt: DUE }));
    const refetch = vi.fn();
    const hook = render(refetch);
    act(() => {
      hook.result.current.onOpen(CLAIM);
    });
    act(() => {
      hook.result.current.onSubmit({ reason: 'wrong_value', sourceUrl: CLERK, note: null });
    });
    await settle();
    expect(reportRequests().map((request) => request.body)).toEqual([
      {
        targetType: 'claim',
        targetKey: CLAIM.targetKey,
        sourceUrl: CLERK,
        reason: 'wrong_value',
        note: null,
      },
    ]);
    expect(hook.result.current.result).toEqual({ held: false, dueAt: DUE });
    expect(refetch).not.toHaveBeenCalled();
  });

  it('measure_recently_reviewed is kept as the error code', async () => {
    answer(apiError(409, 'measure_recently_reviewed'));
    const hook = render();
    act(() => {
      hook.result.current.onOpen(LABEL);
    });
    act(() => {
      hook.result.current.onSubmit({ reason: 'wrong_placement', sourceUrl: CLERK, note: null });
    });
    await settle();
    expect(hook.result.current.status).toBe('error');
    expect(hook.result.current.errorCode).toBe('measure_recently_reviewed');
    expect(hook.result.current.target).toEqual(LABEL);
  });
});
