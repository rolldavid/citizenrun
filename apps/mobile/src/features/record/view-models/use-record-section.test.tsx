import type {
  PersonDocuments,
  PersonQuotePage,
  PersonRecord,
  PersonService,
  Rubric,
} from '@citizenrun/shared';
import { getGetMeQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportClientError } from '@/lib/client-errors';
import type * as ClientErrors from '@/lib/client-errors';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import {
  DANA,
  LEE,
  TOPIC_A,
  TOPIC_B,
  body,
  family,
  line,
  quote,
  record,
  reply,
  topic,
} from './record-fixture-builders';
import type { FixtureTopic } from './record-fixture-builders';
import {
  attendancePeriod,
  committeeSeat,
  executiveBlock,
  executiveRow,
  personDocument,
  personDocuments,
  personService,
} from './depth-fixture-builders';
import type { RecordSectionData, RecordSectionModel } from './record-section.types';
import { SENATOR_VOTES } from './record-vote-rows.fixtures';
import { useRecordSection } from './use-record-section';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('@/lib/client-errors', async (importOriginal) => ({
  ...(await importOriginal<typeof ClientErrors>()),
  reportClientError: vi.fn(),
}));

// The replies are written on real issue ids, which the API's routes accept.
const CLIMATE: FixtureTopic = { ...TOPIC_A, issueId: 'climate', name: 'Fixture climate topic' };
const HOUSING: FixtureTopic = { ...TOPIC_B, issueId: 'rent-housing', name: 'Fixture rent topic' };

const ID = DANA.id;
const RECORD_PATH = `/v1/people/${ID}/record`;
const QUOTES_PATH = `/v1/people/${ID}/quotes`;
const RUBRIC_PATH = '/v1/rubric';
const SERVICE_PATH = `/v1/people/${ID}/service`;
const DOCUMENTS_PATH = `/v1/people/${ID}/documents`;
const REPLY_PATH = `/v1/people/${ID}/replies/climate`;
const OFFICIAL = 'https://clerk.example.org/journal/2025/101';

// Climate before rent and housing: not the order of the issue list, so a client sort would show.
const RECORD: PersonRecord = record({
  topics: [
    topic({
      topic: CLIMATE,
      listedCount: 9,
      families: [family({ topic: CLIMATE, lines: [line('record.listed_only', { count: 9 })] })],
      reply: reply({ topic: CLIMATE }),
    }),
    topic({ topic: HOUSING, listedCount: 2 }),
  ],
});

const SERVICE: PersonService = personService({
  person: DANA,
  committees: [
    committeeSeat({ committeeKey: 'zz-senate-finance', name: 'Fixture Finance', role: 'chair' }),
  ],
  attendance: [
    attendancePeriod({
      session: '2025-2026',
      from: '2025-01-13',
      to: '2026-10-30',
      held: 400,
      present: 396,
      excused: 3,
    }),
  ],
});

const DOCUMENTS: PersonDocuments = personDocuments({
  person: DANA,
  ethics: [
    personDocument({
      key: 'ethics-1',
      family: 'ethics',
      kind: 'ethics_letter',
      publisher: 'Fixture State Ethics Commission',
      title: 'Letter closing complaint 1',
      quote: 'The Commission will take no further action on this complaint.',
      date: '2026-08-21',
    }),
  ],
});

// A record with an executive block, which the section passes on with its href.
const WITH_EXECUTIVE: PersonRecord = {
  ...RECORD,
  executive: executiveBlock({
    person: DANA,
    years: [{ year: 2026, signed: 4, vetoed: 1 }],
    latest: [
      executiveRow({
        kind: 'bill_vetoed',
        n: 120,
        date: '2026-05-01',
        title: 'An act concerning fixture program 120',
        person: DANA,
      }),
    ],
    total: 5,
  }),
};

const RUBRIC: Rubric = {
  ruleVersion: 'r2',
  thresholds: {
    directionLineMin: 3,
    categoryMin: 5,
    contestedShareBp: 1000,
    lopsidedBelowBp: 1000,
    completenessBp: 9500,
    wilsonZ: 1.96,
    smallestPassing: [],
  },
  issues: [
    { issueId: 'rent-housing', topicName: 'Fixture rent topic', version: '1', families: [] },
    { issueId: 'schools', topicName: 'Fixture schools topic', version: '1', families: [] },
    { issueId: 'climate', topicName: 'Fixture climate topic', version: '1', families: [] },
    { issueId: 'transit', topicName: 'Fixture transit topic', version: '1', families: [] },
  ],
  motionRules: [],
  modelUse: { labelPasses: 2, stateScreen: true, ownWords: true },
};

const QUOTE_PAGE_ONE: PersonQuotePage = {
  items: [quote({ topic: CLIMATE })],
  nextCursor: 'cursor-2',
};
const QUOTE_PAGE_TWO: PersonQuotePage = {
  items: [quote({ topic: CLIMATE, id: '01890000-0000-7000-8000-0000000000a2', current: false })],
  nextCursor: null,
};

let stub: ApiStub;

function quotePages(request: RecordedRequest): StubReply {
  return json(200, request.query.cursor === 'cursor-2' ? QUOTE_PAGE_TWO : QUOTE_PAGE_ONE);
}

function answer(recordReply: StubReply = json(200, RECORD), more: readonly StubRoute[] = []): void {
  stub.use([
    { method: 'GET', path: RECORD_PATH, reply: recordReply },
    { method: 'GET', path: QUOTES_PATH, reply: quotePages },
    { method: 'GET', path: RUBRIC_PATH, reply: json(200, RUBRIC) },
    { method: 'GET', path: SERVICE_PATH, reply: json(200, SERVICE) },
    { method: 'GET', path: DOCUMENTS_PATH, reply: json(200, DOCUMENTS) },
    ...more,
  ]);
}

function gets(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

function sent(method: 'PUT' | 'DELETE' | 'POST', path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

function render(input: { shown?: boolean; isOwner?: boolean; personId?: string | null } = {}) {
  return renderHookWithClient(() =>
    useRecordSection({
      personId: input.personId === undefined ? ID : input.personId,
      slug: DANA.slug,
      personName: DANA.name,
      shown: input.shown ?? true,
      focus: null,
      isOwner: input.isOwner ?? false,
    }),
  );
}

function readyOf(model: RecordSectionModel): RecordSectionData {
  if (model === null || model.status !== 'ready') {
    throw new Error(`expected ready, got ${model === null ? 'null' : model.status}`);
  }
  return model.data;
}

function editorOf(model: RecordSectionModel) {
  const editor = readyOf(model).reply;
  if (editor === null) {
    throw new Error('expected the owner editor');
  }
  return editor;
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

/** Renders the owner's section, waits for its answers and opens the editor on climate. */
async function openEditor() {
  const hook = render({ isOwner: true });
  await settle();
  act(() => {
    editorOf(hook.result.current).onOpen('climate');
  });
  return hook;
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(reportClientError).mockReset();
  vi.restoreAllMocks();
  queryClientFake.reset();
  resetSessionPresence();
});

describe('useRecordSection', () => {
  it('fetches nothing when not shown', async () => {
    answer();
    const hook = render({ shown: false, isOwner: true });
    await settle();
    expect(hook.result.current).toBeNull();
    const noPerson = render({ personId: null, isOwner: true });
    await settle();
    expect(noPerson.result.current).toBeNull();
    expect(stub.requests).toEqual([]);
  });

  it('404 gives null', async () => {
    answer(apiError(404, 'not_found'));
    const hook = render();
    expect(hook.result.current).toEqual({ status: 'loading' });
    await settle();
    expect(hook.result.current).toBeNull();
  });

  it('another failure is the error state with a retry', async () => {
    answer(apiError(500, 'internal'));
    const hook = render();
    await settle();
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
  });

  it('ready passes the record unchanged', async () => {
    answer();
    const hook = render();
    await settle();
    const ready = readyOf(hook.result.current);
    expect(ready.record).toEqual(RECORD);
    expect(ready.record.topics.map((each) => each.issueId)).toEqual(['climate', 'rent-housing']);
    expect(ready.personName).toBe('Dana Fixture');
    expect(ready.methodHref).toBe('/how-we-count#record');
    expect(ready.coverageHref).toBe('/how-we-count#coverage');
    expect(ready.topicListHref('climate')).toBe('/how-we-count#topic-climate');
    expect(ready.fundingHref({ cycle: 2026, committees: ['fec:C00000001'] })).toBe(
      '/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001',
    );
    expect(ready.quoteHistory.issueId).toBeNull();
    expect(gets(QUOTES_PATH)).toEqual([]);
  });

  it('no reply editor for a non-owner', async () => {
    answer();
    const hook = render({ isOwner: false });
    await settle();
    expect(readyOf(hook.result.current).reply).toBeNull();
    expect(gets(RUBRIC_PATH)).toEqual([]);
  });

  it('no reply editor where only an earlier office shows, for the owner too', async () => {
    answer(json(200, { ...RECORD, coverage: 'prior_office_only' }));
    const hook = render({ isOwner: true });
    await settle();
    expect(readyOf(hook.result.current).reply).toBeNull();
  });

  it("the owner's editor lists the other topics in the rubric's order", async () => {
    answer();
    const hook = render({ isOwner: true });
    await settle();
    expect(editorOf(hook.result.current).otherTopics).toEqual([
      { issueId: 'schools', topicName: 'Fixture schools topic' },
      { issueId: 'transit', topicName: 'Fixture transit topic' },
    ]);
    act(() => {
      editorOf(hook.result.current).onOpen('climate');
    });
    expect(editorOf(hook.result.current)).toMatchObject({
      issueId: 'climate',
      status: 'idle',
      text: 'The fixture reply, first line.\nIts second line.\nIts third line.',
    });
  });

  it("the owner's editor saves and refetches", async () => {
    // While the save is pending: saving, and the record is not read again (never optimistic).
    answer(json(200, RECORD), [{ method: 'PUT', path: REPLY_PATH, reply: { kind: 'hang' } }]);
    const pending = await openEditor();
    act(() => {
      editorOf(pending.result.current).onSave('  A new reply.\r\nIts second line.  ');
    });
    await settle();
    expect(editorOf(pending.result.current)).toMatchObject({
      issueId: 'climate',
      status: 'saving',
    });
    expect(sent('PUT', REPLY_PATH).map((request) => request.body)).toEqual([
      { text: 'A new reply.\nIts second line.' },
    ]);
    expect(gets(RECORD_PATH)).toHaveLength(1);
    // A second press while it is in flight sends nothing more.
    act(() => {
      editorOf(pending.result.current).onSave('Another reply.');
    });
    await settle();
    expect(sent('PUT', REPLY_PATH)).toHaveLength(1);
    pending.unmount();
    queryClientFake.reset();

    // Answered: the editor closes and the record is read once more.
    stub.requests.length = 0;
    answer(json(200, RECORD), [
      {
        method: 'PUT',
        path: REPLY_PATH,
        reply: json(200, reply({ topic: CLIMATE, text: 'A new reply.' })),
      },
    ]);
    const hook = await openEditor();
    expect(gets(RECORD_PATH)).toHaveLength(1);
    act(() => {
      editorOf(hook.result.current).onSave('A new reply.');
    });
    await settle();
    expect(sent('PUT', REPLY_PATH)).toHaveLength(1);
    expect(gets(RECORD_PATH)).toHaveLength(2);
    expect(editorOf(hook.result.current)).toMatchObject({
      issueId: null,
      status: 'idle',
      errorCode: null,
    });
  });

  it('a text that cannot be saved sends nothing', async () => {
    answer(json(200, RECORD), [{ method: 'PUT', path: REPLY_PATH, reply: json(200, null) }]);
    const hook = await openEditor();
    act(() => {
      editorOf(hook.result.current).onSave('   ');
    });
    act(() => {
      editorOf(hook.result.current).onSave('a'.repeat(501));
    });
    await settle();
    expect(sent('PUT', REPLY_PATH)).toEqual([]);
    expect(editorOf(hook.result.current).status).toBe('idle');
  });

  it('a refused reply keeps the editor open', async () => {
    answer(json(200, RECORD), [
      { method: 'PUT', path: REPLY_PATH, reply: apiError(422, 'text_not_allowed') },
    ]);
    const hook = await openEditor();
    act(() => {
      editorOf(hook.result.current).onSave('A reply the server refuses.');
    });
    await settle();
    expect(editorOf(hook.result.current)).toMatchObject({
      issueId: 'climate',
      status: 'error',
      errorCode: 'text_not_allowed',
    });
    expect(gets(RECORD_PATH)).toHaveLength(1);
  });

  it('remove refetches', async () => {
    answer(json(200, RECORD), [
      { method: 'DELETE', path: REPLY_PATH, reply: { kind: 'empty', status: 204 } },
    ]);
    const hook = await openEditor();
    act(() => {
      editorOf(hook.result.current).onRemove();
    });
    expect(editorOf(hook.result.current).status).toBe('removing');
    await settle();
    expect(sent('DELETE', REPLY_PATH)).toHaveLength(1);
    expect(gets(RECORD_PATH)).toHaveLength(2);
    expect(editorOf(hook.result.current)).toMatchObject({ issueId: null, status: 'idle' });
  });

  it('history pages 20 at a time', async () => {
    answer();
    const hook = render();
    await settle();
    act(() => {
      readyOf(hook.result.current).quoteHistory.onOpen('climate');
    });
    await settle();
    expect(gets(QUOTES_PATH).map((request) => request.query)).toEqual([
      { issueId: 'climate', limit: '20' },
    ]);
    const open = readyOf(hook.result.current).quoteHistory;
    expect(open.issueId).toBe('climate');
    expect(open.quotes.status).toBe('ready');
    expect(open.quotes.items).toEqual(QUOTE_PAGE_ONE.items);

    act(() => {
      readyOf(hook.result.current).quoteHistory.quotes.onEndReached();
    });
    await settle();
    expect(gets(QUOTES_PATH).map((request) => request.query)).toEqual([
      { issueId: 'climate', limit: '20' },
      { issueId: 'climate', limit: '20', cursor: 'cursor-2' },
    ]);
    const paged = readyOf(hook.result.current).quoteHistory.quotes;
    expect(paged.items).toEqual([...QUOTE_PAGE_ONE.items, ...QUOTE_PAGE_TWO.items]);
    expect(paged.status).toBe('end');

    act(() => {
      readyOf(hook.result.current).quoteHistory.onClose();
    });
    expect(readyOf(hook.result.current).quoteHistory.issueId).toBeNull();
  });

  it('a held report refetches the record', async () => {
    setSessionPresence('present');
    answer(json(200, RECORD), [
      {
        method: 'POST',
        path: '/v1/record-reports',
        reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
      },
    ]);
    const hook = render();
    await settle();
    const claim = RECORD.topics[0]?.families[0]?.reportTarget;
    if (claim === undefined) throw new Error('the fixture has a family');
    act(() => {
      readyOf(hook.result.current).report.onOpen({ ...claim, subject: CLIMATE.name });
    });
    act(() => {
      readyOf(hook.result.current).report.onSubmit({
        reason: 'wrong_value',
        sourceUrl: OFFICIAL,
        note: null,
      });
    });
    await settle();
    expect(readyOf(hook.result.current).report.status).toBe('sent');
    expect(sent('POST', '/v1/record-reports')).toHaveLength(1);
    expect(gets(RECORD_PATH)).toHaveLength(2);
  });

  it.each([
    { cached: true, sending: false },
    { cached: false, sending: false },
    { cached: true, sending: true },
    { cached: false, sending: true },
  ])(
    'closes a section report when the person changes (cached=$cached, sending=$sending)',
    async ({ cached, sending }) => {
      setSessionPresence('present');
      const words = quote({ topic: CLIMATE });
      const original = record({ topics: [topic({ topic: CLIMATE, ownWords: words })] });
      const other = record({ person: LEE });
      const otherPath = `/v1/people/${LEE.id}/record`;
      answer(json(200, original), [
        { method: 'GET', path: otherPath, reply: json(200, other) },
        {
          method: 'POST',
          path: '/v1/record-reports',
          reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
        },
      ]);
      const hook = renderHookWithClient(
        (person: typeof DANA) =>
          useRecordSection({
            personId: person.id,
            slug: person.slug,
            personName: person.name,
            shown: true,
            focus: null,
            isOwner: false,
          }),
        { initialProps: cached ? LEE : DANA },
      );
      const current = () => readyOf(hook.result.current);
      if (cached) {
        await settle();
        expect(current().record).toEqual(other);
        hook.rerender(DANA);
      }
      await settle();
      expect(current().record).toEqual(original);
      act(() => {
        current().quoteHistory.onOpen(CLIMATE.issueId);
      });
      await settle();
      expect(current().quoteHistory.quotes.items).toEqual([words]);
      act(() => {
        current().quoteHistory.onClose();
      });
      const form = { reason: 'not_theirs', sourceUrl: OFFICIAL, note: null } as const;
      act(() => {
        current().report.onOpen({ ...words.reportTarget, subject: CLIMATE.name });
      });
      const draft = current().report;
      expect(draft.target?.targetKey).toBe(words.reportTarget.targetKey);
      if (sending) {
        act(() => {
          draft.onSubmit(form);
        });
        expect(current().report.status).toBe('sending');
      }
      hook.rerender(LEE);
      await settle();
      expect(current().record).toEqual(other);
      expect(current().report.target).toBeNull();
      act(() => {
        draft.onSubmit(form);
        current().report.onSubmit(form);
      });
      await settle();
      expect(sent('POST', '/v1/record-reports').map(({ body }) => body)).toEqual(
        sending ? [{ ...form, ...words.reportTarget }] : [],
      );
      expect(current().report).toMatchObject({ status: 'idle', target: null, result: null });
      expect(gets(RECORD_PATH)).toHaveLength(1);
      expect(gets(otherPath)).toHaveLength(cached ? 2 : 1);
      queryClientFake.setOnline(false);
      hook.rerender(DANA);
      const expected = sending
        ? { ...words, quote: '', line: line('record.under_review'), underReview: true }
        : words;
      expect(current().record.topics[0]?.ownWords).toEqual(expected);
      act(() => {
        current().quoteHistory.onOpen(CLIMATE.issueId);
      });
      expect(current().quoteHistory.quotes.items).toEqual([expected]);
      expect(gets(QUOTES_PATH)).toHaveLength(1);
    },
  );

  it('the reply text is never logged', async () => {
    const MARKER = 'reply-marker-5c1e';
    const logged: unknown[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    answer(json(200, RECORD), [
      { method: 'PUT', path: REPLY_PATH, reply: apiError(422, 'text_not_allowed') },
    ]);
    const hook = await openEditor();
    act(() => {
      editorOf(hook.result.current).onSave(`A reply with ${MARKER} in it.`);
    });
    await settle();
    // Sent once, in the request body only.
    expect(sent('PUT', REPLY_PATH).map((request) => request.body)).toEqual([
      { text: `A reply with ${MARKER} in it.` },
    ]);
    expect(JSON.stringify(editorOf(hook.result.current))).not.toContain(MARKER);
    expect(
      JSON.stringify(
        hook.client
          .getQueryCache()
          .getAll()
          .map((query) => [query.queryKey, query.state.data]),
      ),
    ).not.toContain(MARKER);
    expect(
      JSON.stringify(
        hook.client
          .getMutationCache()
          .getAll()
          .map((mutation) => mutation.state.variables),
      ),
    ).not.toContain(MARKER);
    expect(JSON.stringify(vi.mocked(reportClientError).mock.calls)).not.toContain(MARKER);
    expect(JSON.stringify(logged)).not.toContain(MARKER);
  });
});

describe('the depth families', () => {
  it('families pass through unchanged', async () => {
    answer(json(200, WITH_EXECUTIVE));
    const hook = render();
    await waitFor(() => {
      expect(readyOf(hook.result.current).documents).not.toBeNull();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).service).not.toBeNull();
    });
    const data = readyOf(hook.result.current);
    expect(data.record).toEqual(WITH_EXECUTIVE);
    expect(data.service).toEqual(SERVICE);
    expect(data.documents).toEqual(DOCUMENTS);
    expect(data.actionsHref).toBe(`/c/${DANA.slug}/record/actions`);
    // No lens without a viewer's issues: every topic, as sent.
    expect(data.topics).toBe(data.record.topics);
    expect(gets(SERVICE_PATH)).toHaveLength(1);
    expect(gets(DOCUMENTS_PATH)).toHaveLength(1);
  });

  it('a family that is not sent leaves the section standing', async () => {
    stub.use([
      { method: 'GET', path: RECORD_PATH, reply: json(200, RECORD) },
      { method: 'GET', path: QUOTES_PATH, reply: quotePages },
      { method: 'GET', path: SERVICE_PATH, reply: apiError(404, 'not_found') },
      { method: 'GET', path: DOCUMENTS_PATH, reply: apiError(500, 'internal') },
    ]);
    const hook = render();
    await waitFor(() => {
      expect(gets(SERVICE_PATH).length).toBeGreaterThan(0);
    });
    await settle();
    const data = readyOf(hook.result.current);
    expect(data.service).toBeNull();
    expect(data.documents).toBeNull();
    expect(data.actionsHref).toBeNull();
    expect(data.record).toEqual(RECORD);
  });

  describe('the newest of all the votes', () => {
    const VOTES_PATH = `/v1/people/${ID}/record/votes`;
    const WITH_BODY: PersonRecord = { ...RECORD, bodies: [body()] };

    function answerVotes(reply: StubReply, answered: PersonRecord = WITH_BODY): void {
      stub.use([
        { method: 'GET', path: RECORD_PATH, reply: json(200, answered) },
        { method: 'GET', path: QUOTES_PATH, reply: quotePages },
        { method: 'GET', path: SERVICE_PATH, reply: apiError(404, 'not_found') },
        { method: 'GET', path: DOCUMENTS_PATH, reply: apiError(404, 'not_found') },
        { method: 'GET', path: VOTES_PATH, reply },
      ]);
    }

    it('shows the newest three with the way to the whole list', async () => {
      answerVotes(json(200, { items: SENATOR_VOTES, nextCursor: null }));
      const hook = render();
      await waitFor(() => {
        expect(readyOf(hook.result.current).votes).toEqual({
          status: 'ready',
          rows: SENATOR_VOTES.slice(0, 3),
          href: `/c/${DANA.slug}/record/votes`,
        });
      });
      expect(gets(VOTES_PATH)).toHaveLength(1);
    });

    it.each([
      ['no vote is listed', json(200, { items: [], nextCursor: null }), WITH_BODY, 1],
      ['the list is not sent', apiError(404, 'not_found'), WITH_BODY, 1],
      [
        'the record shows no body',
        json(200, { items: SENATOR_VOTES, nextCursor: null }),
        RECORD,
        0,
      ],
    ])('leaves no trace when %s', async (_when, votes, answered, asked) => {
      answerVotes(votes, answered);
      const hook = render();
      await waitFor(() => {
        expect(hook.result.current?.status).toBe('ready');
        expect(gets(VOTES_PATH)).toHaveLength(asked);
      });
      await settle();
      expect(readyOf(hook.result.current).votes).toBeNull();
      expect(gets(VOTES_PATH)).toHaveLength(asked);
    });

    it('a failure says so, keeps the section and can be tried again', async () => {
      answerVotes(apiError(500, 'internal'));
      const hook = render();
      await waitFor(() => {
        expect(readyOf(hook.result.current).votes).toMatchObject({
          status: 'failed',
          code: 'internal',
        });
      });
      answerVotes(json(200, { items: SENATOR_VOTES, nextCursor: null }));
      act(() => {
        const { votes } = readyOf(hook.result.current);
        if (votes?.status === 'failed') votes.onRetry();
      });
      await waitFor(() => {
        expect(readyOf(hook.result.current).votes?.status).toBe('ready');
      });
    });
  });

  it("the lens shows only the viewer's topics, in the order sent", async () => {
    queryClient
      .get()
      .setQueryData(
        getGetMeQueryKey(),
        fixtureMe({ issues: [{ issueId: HOUSING.issueId, starred: false }] }),
      );
    answer();
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    const before = readyOf(hook.result.current);
    expect(before.lens).toMatchObject({ value: 'all', shown: true });
    expect(before.topics.map((each) => each.issueId)).toEqual(['climate', 'rent-housing']);
    act(() => {
      before.lens.onChange('mine');
    });
    const after = readyOf(hook.result.current);
    expect(after.lens.value).toBe('mine');
    expect(after.topics.map((each) => each.issueId)).toEqual(['rent-housing']);
    // The record itself is untouched.
    expect(after.record).toEqual(RECORD);
    act(() => {
      after.lens.onChange('all');
    });
    expect(readyOf(hook.result.current).topics).toBe(readyOf(hook.result.current).record.topics);
  });

  it('no issues, no lens', async () => {
    queryClient.get().setQueryData(getGetMeQueryKey(), fixtureMe({ issues: [] }));
    answer();
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current?.status).toBe('ready');
    });
    const data = readyOf(hook.result.current);
    expect(data.lens).toMatchObject({ value: 'all', shown: false });
    act(() => {
      data.lens.onChange('mine');
    });
    // A lens that is not shown leaves every topic.
    expect(readyOf(hook.result.current).topics.map((each) => each.issueId)).toEqual([
      'climate',
      'rent-housing',
    ]);
  });
});
