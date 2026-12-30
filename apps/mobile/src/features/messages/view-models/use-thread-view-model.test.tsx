import type {
  ConversationLookup,
  ConversationView,
  Me,
  MessageView,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import {
  getGetConversationQueryKey,
  getListMessagesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { liveThread } from '@/lib/realtime';
import { createDispatcher } from '@/lib/realtime/dispatch';
import { holdPageReads } from '@/lib/realtime/page-reads-holder';
import { loadPageReads } from '@/lib/realtime/page-reads-loader';
import {
  addressPendingShare,
  peekPendingShare,
  rememberRecipient,
  resetShareHandoff,
  setPendingShare,
} from '@/lib/share-handoff';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { push } from '@/platform/push';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import type { PickOutcome } from '@/platform/upload';
import { uploadFake } from '@/test/platform/upload';
import { renderHookWithClient } from '@/test/render-hook';
import { setScreenFocused as setInFront } from '@/test/router';
import { resetRouterMock, routerCalls, setScreenFocused } from '@/test/router-mock';

import type { ThreadViewModel } from './thread.types';
import { DRAFT_WRITE_DELAY_MS, useThreadViewModel } from './use-thread-view-model';

// The system and safety features' indexes load their screens: the web builds of these libraries,
// as their own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const ID = '01890000-0000-7000-8000-0000000054a1';
const OTHER_ID = '01890000-0000-7000-8000-0000000054a2';
const ELSEWHERE = '01890000-0000-7000-8000-0000000054a3';
const OTHER: UserSummary = fixtureUser({
  id: OTHER_ID,
  handle: 'dana.okafor',
  name: 'Dana Okafor',
});

function idAt(minute: number): string {
  const hex = (Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000)
    .toString(16)
    .padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000005400`;
}

function message(minute: number, own: boolean): MessageView {
  return {
    id: idAt(minute),
    conversationId: ID,
    senderId: own ? FIXTURE_USER_ID : OTHER_ID,
    isOwn: own,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `fixture ${String(minute)}`,
    photo: null,
    shared: null,
    createdAt: new Date(Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000).toISOString(),
  };
}

function thread(fields: Partial<ConversationView> = {}): ConversationView {
  return {
    id: ID,
    other: OTHER,
    state: 'active',
    muted: false,
    unread: true,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: true,
    unverifiedCandidate: false,
    lastMessage: null,
    createdAt: '2026-11-16T11:00:00.000Z',
    ...fields,
  };
}

const MESSAGES = [message(2, false), message(1, true)];
const OFFICE_ITEM: SharedItem = { type: 'office', office: fixtureOfficeSummary() };
const TICKET = {
  uploadId: '01890000-0000-7000-8000-0000000054b1',
  key: 'incoming/fixture/photo.jpg',
  method: 'POST',
  url: 'http://store.test/upload',
  fields: {},
  headers: {},
  maxBytes: 10_000_000,
  expiresAt: '2026-11-16T12:10:00.000Z',
};

const CONVERSATION_PATH = `/v1/conversations/${ID}`;
const MESSAGES_PATH = `/v1/conversations/${ID}/messages`;
const READ_PATH = `/v1/conversations/${ID}/read`;
const LOOKUP_PATH = `/v1/conversations/with/${OTHER_ID}`;

type Routes = {
  conversation?: StubReply;
  messages?: StubRoute['reply'];
  send?: StubReply;
  read?: StubReply;
  accept?: StubReply;
  decline?: StubReply;
  lookup?: StubReply;
  start?: StubReply;
  upload?: StubReply;
  block?: StubReply;
};

let stub: ApiStub;

function answer(routes: Routes = {}): void {
  const list: StubRoute[] = [
    { method: 'GET', path: CONVERSATION_PATH, reply: routes.conversation ?? json(200, thread()) },
    {
      method: 'GET',
      path: MESSAGES_PATH,
      reply: routes.messages ?? json(200, { items: MESSAGES, nextCursor: null }),
    },
    { method: 'POST', path: MESSAGES_PATH, reply: routes.send ?? json(201, message(9, true)) },
    { method: 'POST', path: READ_PATH, reply: routes.read ?? { kind: 'empty', status: 204 } },
    {
      method: 'POST',
      path: `${CONVERSATION_PATH}/accept`,
      reply: routes.accept ?? json(200, thread()),
    },
    {
      method: 'POST',
      path: `${CONVERSATION_PATH}/decline`,
      reply: routes.decline ?? { kind: 'empty', status: 204 },
    },
    {
      method: 'GET',
      path: LOOKUP_PATH,
      reply: routes.lookup ?? json(200, { conversation: null, startMode: 'active' }),
    },
    { method: 'POST', path: '/v1/conversations', reply: routes.start ?? apiError(500, 'internal') },
    { method: 'POST', path: '/v1/uploads', reply: routes.upload ?? json(201, TICKET) },
    {
      method: 'POST',
      path: `/v1/users/${OTHER_ID}/block`,
      reply: routes.block ?? { kind: 'empty', status: 204 },
    },
  ];
  stub.use(list);
}

function requestsTo(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

async function flush(): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
}

function data(vm: ThreadViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

async function render(routeId: string = ID, me: Me = fixtureMe()) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient((props: string) => useThreadViewModel(props), {
    initialProps: routeId,
  });
  await flush();
  return hook;
}

async function run(action: () => void): Promise<void> {
  act(action);
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  resetShareHandoff();
  liveThread.set(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRouterMock();
  queryClientFake.setOnline(true);
  setInFront(true);
  liveThread.set(null);
});

describe('useThreadViewModel', () => {
  it('states', async () => {
    answer({ conversation: { kind: 'hang' } });
    const loading = await render();
    expect(loading.result.current.status).toBe('loading');
    loading.unmount();
    queryClient.get().clear();

    const invalid = await render('not-a-thread');
    expect(invalid.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    invalid.unmount();

    answer({ conversation: apiError(404, 'not_found') });
    const missing = await render();
    expect(missing.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    missing.unmount();
    queryClient.get().clear();

    answer({ messages: apiError(403, 'forbidden') });
    const refused = await render();
    expect(refused.result.current).toMatchObject({ status: 'error', code: 'forbidden' });
    refused.unmount();
    queryClient.get().clear();

    queryClientFake.setOnline(false);
    answer();
    const offline = await render();
    expect(offline.result.current.status).toBe('offline');
    offline.unmount();
    queryClient.get().clear();

    queryClientFake.setOnline(true);
    answer();
    const ready = await render(ID.toUpperCase());
    const vm = ready.result.current;
    expect(vm.status === 'ready' ? [vm.stale, vm.refreshing] : null).toEqual([false, false]);
    const ok = data(vm);
    expect(ok.conversation).toEqual(thread());
    expect(ok.other.user).toEqual(OTHER);
    expect(ok.other.href).toBe('/u/dana.okafor');
    expect(ok.messages.items.map((item) => item.message.id)).toEqual([idAt(1), idAt(2)]);
    expect(ok.messages.items.map((item) => item.enter)).toEqual([null, null]);
    expect(ok.messages.status).toBe('end');
    expect(ok.composer).toMatchObject({
      mode: 'open',
      closedReason: null,
      canAttach: true,
      linksAllowed: true,
      attachment: null,
      sharing: null,
      answering: null,
    });
    expect(ok.startMode).toBeNull();
    expect(ok.toast).toBeNull();
    ready.unmount();

    // Cached data while offline is stale.
    queryClientFake.setOnline(false);
    const stale = await render();
    const staleVm = stale.result.current;
    expect(staleVm.status === 'ready' ? staleVm.stale : null).toBe(true);
  });

  it('a new pair with a conversation replaces the route', async () => {
    rememberRecipient(OTHER);
    answer({ lookup: json(200, { conversation: thread(), startMode: null }) });
    const hook = await render(`to-${OTHER_ID}`);
    expect(hook.result.current.status).toBe('loading');
    expect(routerCalls).toEqual([{ op: 'replace', path: `/chats/dm/${ID}` }]);
  });

  it('a direct load of to-<id> with no remembered user is not found', async () => {
    answer({ lookup: json(200, { conversation: null, startMode: 'request' }) });
    const hook = await render(`to-${OTHER_ID}`);
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    expect(routerCalls).toEqual([]);
  });

  it('not allowed closes the composer', async () => {
    rememberRecipient(OTHER);
    answer({ lookup: json(200, { conversation: null, startMode: 'not_allowed' }) });
    const hook = await render(`to-${OTHER_ID}`);
    const ok = data(hook.result.current);
    expect(ok.conversation).toBeNull();
    expect(ok.startMode).toBe('not_allowed');
    expect(ok.composer).toMatchObject({ mode: 'closed', closedReason: 'not_allowed' });
    expect(ok.messages.status).toBe('end');
    expect(ok.other.user).toEqual(OTHER);
  });

  it('the hand-over is taken once and only by its target', async () => {
    answer();
    setPendingShare(OFFICE_ITEM);
    addressPendingShare({ conversationId: ID });
    const hook = await render();
    expect(data(hook.result.current).composer.sharing).toEqual(OFFICE_ITEM);
    expect(peekPendingShare()).toBeNull();
    hook.rerender(ID);
    await flush();
    expect(data(hook.result.current).composer.sharing).toEqual(OFFICE_ITEM);
    hook.unmount();
    queryClient.get().clear();

    setPendingShare(OFFICE_ITEM);
    addressPendingShare({ conversationId: ELSEWHERE });
    const elsewhere = await render();
    expect(data(elsewhere.result.current).composer.sharing).toBeNull();
    expect(peekPendingShare()).toEqual(OFFICE_ITEM);
    elsewhere.unmount();
    queryClient.get().clear();

    answer({
      conversation: json(200, thread({ state: 'request_outgoing', requestMessagesLeft: 2 })),
    });
    addressPendingShare({ conversationId: ID });
    const request = await render();
    const ok = data(request.result.current);
    expect(ok.composer.sharing).toBeNull();
    expect(ok.toast).toEqual({ seq: 1, kind: 'error', code: 'request_text_only' });
    expect(peekPendingShare()).toBeNull();
  });

  it('a draft that waits is not written in the next session', async () => {
    answer();
    const hook = await render();
    storageFake.reset();
    await run(() => {
      data(hook.result.current).composer.onDraftChange('private words');
    });
    await session.endLocal('logout');
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
    await advance(DRAFT_WRITE_DELAY_MS);
    hook.unmount();
    expect(storageFake.calls).toEqual([]);
  });

  it('draft read for each bar as it is drawn, and written after 500 ms', async () => {
    const key = `draft:message:${ID}` as const;
    storageFake.seed({ [key]: { text: 'fixture draft', savedAt: new Date().toISOString() } });
    answer();
    const hook = await render();
    expect(data(hook.result.current).composer.readDraft()).toBe('fixture draft');
    storageFake.reset();

    await run(() => {
      data(hook.result.current).composer.onDraftChange('f');
    });
    await advance(200);
    await run(() => {
      data(hook.result.current).composer.onDraftChange('fi');
    });
    await advance(DRAFT_WRITE_DELAY_MS - 1);
    expect(storageFake.calls).toEqual([]);
    await advance(1);
    expect(storageFake.calls).toEqual([{ op: 'set', key }]);
    expect(storage.get(key)?.text).toBe('fi');
    // A bar that is drawn anew begins with what is typed now.
    expect(data(hook.result.current).composer.readDraft()).toBe('fi');

    await run(() => {
      data(hook.result.current).composer.onDraftChange('');
    });
    await advance(DRAFT_WRITE_DELAY_MS);
    expect(storageFake.calls.at(-1)).toEqual({ op: 'remove', key });

    await run(() => {
      data(hook.result.current).composer.onDraftChange('kept on leaving');
    });
    hook.unmount();
    expect(storage.get(key)?.text).toBe('kept on leaving');
    queryClient.get().clear();

    // A new pair stores nothing.
    storageFake.reset();
    rememberRecipient(OTHER);
    const pair = await render(`to-${OTHER_ID}`);
    expect(data(pair.result.current).composer.readDraft()).toBe('');
    await run(() => {
      data(pair.result.current).composer.onDraftChange('not kept');
    });
    await advance(DRAFT_WRITE_DELAY_MS);
    pair.unmount();
    expect(storageFake.calls).toEqual([]);
  });

  it('send builds the input', async () => {
    answer();
    uploadFake.scriptPick({
      kind: 'picked',
      truncated: false,
      items: [
        {
          kind: 'photo',
          previewUri: 'blob:fixture',
          width: 1200,
          height: 900,
          mimeType: 'image/jpeg',
          fileSize: 2_000,
        },
      ],
    });
    const hook = await render();
    await run(() => {
      data(hook.result.current).composer.onAttach('photo');
    });
    expect(data(hook.result.current).composer.attachment).toMatchObject({
      kind: 'photo',
      previewUri: 'blob:fixture',
      status: 'ready',
      size: 2_000,
    });
    await run(() => {
      data(hook.result.current).composer.onSend('  hello  ');
    });
    const withPhoto = requestsTo('POST', MESSAGES_PATH);
    expect(withPhoto).toHaveLength(1);
    const body = withPhoto[0]?.body as { id: string };
    expect(body).toEqual({ id: body.id, body: 'hello', uploadKey: TICKET.key });
    expect(body.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(data(hook.result.current).composer.attachment).toBeNull();
    hook.unmount();
    queryClient.get().clear();

    // A shared item travels as a reference, with no upload key.
    setPendingShare(OFFICE_ITEM);
    addressPendingShare({ conversationId: ID });
    const sharing = await render();
    await run(() => {
      data(sharing.result.current).composer.onSend('look');
    });
    const office = fixtureOfficeSummary();
    expect(requestsTo('POST', MESSAGES_PATH)[1]?.body).toMatchObject({
      body: 'look',
      shared: { type: 'office', id: office.id },
    });
    expect(requestsTo('POST', MESSAGES_PATH)[1]?.body).not.toHaveProperty('uploadKey');
    expect(data(sharing.result.current).composer.sharing).toBeNull();

    // Too long, or empty: nothing is sent.
    await run(() => {
      data(sharing.result.current).composer.onSend('a'.repeat(2_001));
      data(sharing.result.current).composer.onSend('   ');
    });
    expect(requestsTo('POST', MESSAGES_PATH)).toHaveLength(2);
    sharing.unmount();
    queryClient.get().clear();

    // A photo still uploading holds the send back.
    answer({ upload: { kind: 'hang' } });
    uploadFake.scriptPick({
      kind: 'picked',
      truncated: false,
      items: [
        {
          kind: 'photo',
          previewUri: 'blob:fixture-2',
          width: 1200,
          height: 900,
          mimeType: 'image/jpeg',
          fileSize: 2_000,
        },
      ],
    });
    const uploading = await render();
    await run(() => {
      data(uploading.result.current).composer.onAttach('photo');
    });
    expect(data(uploading.result.current).composer.attachment?.status).toBe('uploading');
    await run(() => {
      data(uploading.result.current).composer.onSend('wait');
    });
    expect(requestsTo('POST', MESSAGES_PATH)).toHaveLength(2);
  });

  describe('a photo dropped on the page or pasted into it', () => {
    const DROPPED: PickOutcome = {
      kind: 'picked',
      truncated: false,
      items: [
        {
          kind: 'photo',
          previewUri: 'blob:fixture-dropped',
          width: 1200,
          height: 900,
          mimeType: 'image/jpeg',
          fileSize: 2_000,
        },
      ],
    };

    it('is taken where the thread takes photos', async () => {
      answer();
      const hook = await render();
      expect(uploadFake.drop()).toEqual({ enabled: true, pastes: true, guards: true });
      await run(() => {
        uploadFake.emitDrop(DROPPED);
      });
      expect(data(hook.result.current).composer.attachment).toMatchObject({
        previewUri: 'blob:fixture-dropped',
        status: 'ready',
      });
    });

    it('goes nowhere in a request, a closed thread and while photos are off', async () => {
      const uploadsOff = fixtureMe();
      const cases: [Partial<ConversationView>, Me][] = [
        [{ state: 'request_outgoing', requestMessagesLeft: 2 }, fixtureMe()],
        [{ state: 'request_incoming' }, fixtureMe()],
        [{ canSend: false }, fixtureMe()],
        [
          {},
          {
            ...uploadsOff,
            flags: { ...uploadsOff.flags, uploadsOpen: { enabled: false, message: null } },
          },
        ],
      ];
      for (const [fields, me] of cases) {
        answer({ conversation: json(200, thread(fields)) });
        const hook = await render(ID, me);
        const said = JSON.stringify(fields);
        // Nothing is taken, and a file dropped there does not carry the page away.
        expect(uploadFake.drop(), said).toEqual({ enabled: false, pastes: true, guards: true });
        await run(() => {
          uploadFake.emitDrop(DROPPED);
          data(hook.result.current).composer.onAttach('photo');
        });
        expect(data(hook.result.current).composer.attachment, said).toBeNull();
        expect(requestsTo('POST', '/v1/uploads'), said).toHaveLength(0);
        hook.unmount();
        queryClient.get().clear();
      }
    });

    it('is not for a thread another screen covers', async () => {
      answer();
      const hook = await render();
      act(() => {
        setInFront(false);
      });
      expect(uploadFake.drop()).toEqual({ enabled: false, pastes: true, guards: false });
      hook.unmount();
    });
  });

  it('a file goes by its upload and its name, once, and stands in the thread at once', async () => {
    answer({ send: { kind: 'hang' } });
    uploadFake.scriptPickFile({
      kind: 'picked',
      item: {
        kind: 'file',
        previewUri: 'blob:fixture-file',
        name: 'Agenda.pdf',
        mimeType: 'application/pdf',
        fileSize: 184_000,
      },
    });
    const hook = await render();
    await run(() => {
      data(hook.result.current).composer.onAttach('file');
    });
    await run(() => {
      data(hook.result.current).composer.onSend('');
      data(hook.result.current).composer.onSend('');
    });
    const sent = requestsTo('POST', MESSAGES_PATH);
    expect(sent).toHaveLength(1);
    const { id } = sent[0]?.body as { id: string };
    expect(sent[0]?.body).toEqual({
      id,
      attachmentUploadId: TICKET.uploadId,
      fileName: 'Agenda.pdf',
    });
    expect(data(hook.result.current).messages.items.at(-1)).toMatchObject({
      local: 'pending',
      message: { attachment: { kind: 'file', name: 'Agenda.pdf', sizeBytes: 184_000 } },
    });
  });

  it('a pending send is drawn after the confirmed messages', async () => {
    answer({ send: { kind: 'hang' } });
    const hook = await render();
    await run(() => {
      data(hook.result.current).composer.onSend('on its way');
    });
    const items = data(hook.result.current).messages.items;
    expect(items.map((item) => item.local)).toEqual([null, null, 'pending']);
    expect(items[2]?.message.body).toBe('on its way');
    expect(items[2]?.enter).toBe('sent');
  });

  describe("an answer that arrives while one's own message is on its way", () => {
    /** The server's thread, newest first: a read answers what is stored when it is asked. */
    let stored: MessageView[];
    let sendAnswered: () => void;
    /** While true, a read of the thread is answered only when `readAnswered` is called. */
    let holdReads: boolean;
    let readAnswered: () => void;

    const store = (next: MessageView): void => {
      stored = [next, ...stored];
    };
    const own = (): MessageView => {
      const id = (requestsTo('POST', MESSAGES_PATH)[0]?.body as { id: string } | undefined)?.id;
      if (id === undefined) throw new Error('nothing was sent');
      return { ...message(9, true), id, body: 'on its way' };
    };
    /** The other member's, made after one's own. */
    const theirs = (): MessageView => ({
      ...message(10, false),
      id: `ffffffff-ffff-7000-8000-000000005400`,
    });
    const said = (hook: Awaited<ReturnType<typeof render>>) =>
      data(hook.result.current).messages.items.map(({ message: each, local }) => [each.id, local]);
    const frame = (messageId: string): Promise<void> =>
      run(() => {
        createDispatcher(queryClient.get(), liveThread).dispatch({
          type: 'message',
          conversationId: ID,
          messageId,
        });
      });

    async function sending() {
      stored = [...MESSAGES];
      holdReads = false;
      stub.use([
        { method: 'GET', path: CONVERSATION_PATH, reply: json(200, thread()) },
        {
          method: 'GET',
          path: MESSAGES_PATH,
          reply: () => {
            const reply = json(200, { items: stored, nextCursor: null });
            if (!holdReads) return reply;
            const ready = new Promise<void>((resolve) => {
              readAnswered = resolve;
            });
            return { kind: 'held', ready, reply };
          },
        },
        {
          method: 'POST',
          path: MESSAGES_PATH,
          reply: () => ({
            kind: 'held',
            ready: new Promise<void>((resolve) => {
              sendAnswered = resolve;
            }),
            reply: json(201, own()),
          }),
        },
        { method: 'POST', path: READ_PATH, reply: { kind: 'empty', status: 204 } },
      ]);
      const hook = await render();
      await run(() => {
        data(hook.result.current).composer.onSend('on its way');
      });
      expect(said(hook).at(-1)).toEqual([own().id, 'pending']);
      return hook;
    }
    const before = MESSAGES.map((each) => [each.id, null]).reverse();
    const both = () => [...before, [own().id, null], [theirs().id, null]];

    it('stands under it when both frames come before the send is answered', async () => {
      const hook = await sending();
      store(own());
      holdReads = true;
      await frame(own().id);
      store(theirs());
      await frame(theirs().id);
      await run(() => {
        sendAnswered();
      });
      await run(() => {
        readAnswered();
      });
      expect(said(hook)).toEqual(both());
    });

    it('stands under it when the send is answered between the frames, and after them', async () => {
      const between = await sending();
      store(own());
      await frame(own().id);
      await run(() => {
        sendAnswered();
      });
      store(theirs());
      await frame(theirs().id);
      expect(said(between)).toEqual(both());
      between.unmount();
      queryClient.get().clear();
      stub.requests.splice(0);

      const after = await sending();
      store(own());
      store(theirs());
      await frame(own().id);
      await frame(theirs().id);
      await run(() => {
        sendAnswered();
      });
      expect(said(after)).toEqual(both());
    });

    it("leaves one's own message in place when the thread was read before it was stored", async () => {
      const hook = await sending();
      // A read that began first, a poll or an earlier frame's, answers after the send does.
      holdReads = true;
      await frame(idAt(2));
      store(own());
      await run(() => {
        sendAnswered();
      });
      expect(said(hook)).toEqual([...before, [own().id, null]]);
      holdReads = false;
      await run(() => {
        readAnswered();
      });
      expect(said(hook)).toEqual([...before, [own().id, null]]);
    });
  });

  it('live thread follows focus', async () => {
    answer();
    const hook = await render();
    expect(liveThread.get()).toBe(ID);
    act(() => {
      setScreenFocused(false);
    });
    expect(liveThread.get()).toBeNull();
    act(() => {
      setScreenFocused(true);
    });
    expect(liveThread.get()).toBe(ID);
    liveThread.set(ELSEWHERE);
    act(() => {
      setScreenFocused(false);
    });
    expect(liveThread.get()).toBe(ELSEWHERE);
    hook.unmount();
    expect(liveThread.get()).toBe(ELSEWHERE);
  });

  it('read marker', async () => {
    answer();
    const hook = await render();
    expect(requestsTo('POST', READ_PATH)).toHaveLength(0);
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(1)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(0);
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(1), idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH).map((request) => request.body)).toEqual([
      { messageId: idAt(2) },
    ]);
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(1);
    hook.unmount();
    queryClient.get().clear();
    stub.requests.length = 0;

    // With the app in the background nothing is sent until it is back.
    answer();
    const background = await render();
    act(() => {
      queryClientFake.setFocused(false);
    });
    await run(() => {
      data(background.result.current).onVisibleChange([idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(0);
    act(() => {
      queryClientFake.setFocused(true);
    });
    await flush();
    expect(requestsTo('POST', READ_PATH)).toHaveLength(1);
  });

  it('what is on screen before the code that saves pages has loaded is read after a gap', async () => {
    const parts = await loadPageReads();
    holdPageReads(null);
    onTestFinished(() => {
      holdPageReads(parts);
    });
    const all = Array.from({ length: 90 }, (_, at) => message(90 - at, false));
    answer({
      messages: (request) => {
        const before = request.query['cursor'];
        const left = all.filter(({ id }) => before === undefined || id < before);
        const items = left.slice(0, 30);
        const nextCursor = left.length > items.length ? (items.at(-1)?.id ?? null) : null;
        return json(200, { items, nextCursor });
      },
    });
    const hook = await render();
    for (let page = 1; page < 3; page += 1) {
      await run(() => {
        data(hook.result.current).messages.onEndReached();
      });
    }
    act(() => {
      data(hook.result.current).onVisibleChange([idAt(88)]);
      data(hook.result.current).onVisibleChange([idAt(40)]);
    });
    await flush();
    holdPageReads(parts);
    stub.requests.length = 0;
    act(() => {
      createDispatcher(queryClient.get(), liveThread).resync();
    });
    await advance(5_000);
    // The newest page, and of the older ones only the one on screen.
    const cursors = requestsTo('GET', MESSAGES_PATH).map(({ query }) => query['cursor']);
    expect(cursors).toEqual([undefined, idAt(61)]);
  });

  it('a failed read marker is tried again at the next change', async () => {
    answer({ read: apiError(500, 'internal') });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(1);
    expect(data(hook.result.current).toast).toBeNull();
    answer();
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(1), idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(2);
  });

  it('accept and decline', async () => {
    const incoming = thread({ state: 'request_incoming', canSend: false, linksClickable: false });
    answer({ conversation: json(200, incoming), accept: { kind: 'hang' } });
    const hook = await render();
    expect(data(hook.result.current).composer.mode).toBe('request');
    await run(() => {
      data(hook.result.current).composer.onAccept();
    });
    expect(data(hook.result.current).composer.answering).toBe('accept');
    hook.unmount();
    queryClient.get().clear();

    answer({ conversation: json(200, incoming), accept: apiError(403, 'forbidden') });
    const refused = await render();
    await run(() => {
      data(refused.result.current).composer.onAccept();
    });
    expect(data(refused.result.current).composer.answering).toBeNull();
    expect(data(refused.result.current).toast).toEqual({
      seq: 1,
      kind: 'error',
      code: 'forbidden',
    });
    refused.unmount();
    queryClient.get().clear();

    answer({ conversation: json(200, incoming), decline: { kind: 'hang' } });
    const declining = await render();
    await run(() => {
      data(declining.result.current).composer.onDecline();
    });
    expect(data(declining.result.current).composer.answering).toBe('decline');
    declining.unmount();
    queryClient.get().clear();

    answer({ conversation: json(200, incoming) });
    const declined = await render();
    await run(() => {
      data(declined.result.current).composer.onDecline();
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats/requests' }]);
  });

  it('block closes the thread', async () => {
    answer();
    const hook = await render();
    await run(() => {
      data(hook.result.current).block.onOpen({ userId: OTHER_ID, handle: 'dana.okafor' });
    });
    await run(() => {
      data(hook.result.current).block.onConfirm();
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
    await flush();
    expect(routerCalls).toHaveLength(1);
    hook.unmount();
    queryClient.get().clear();
    resetRouterMock();

    answer({ block: apiError(500, 'internal') });
    const failed = await render();
    await run(() => {
      data(failed.result.current).block.onOpen({ userId: OTHER_ID, handle: 'dana.okafor' });
    });
    await run(() => {
      data(failed.result.current).block.onConfirm();
    });
    expect(data(failed.result.current).block.status).toBe('error');
    await run(() => {
      data(failed.result.current).block.onClose();
    });
    expect(data(failed.result.current).block.status).toBe('idle');
    expect(routerCalls).toEqual([]);
  });

  it('a thread the viewer may not read any more goes at once', async () => {
    answer();
    const hook = await render();
    expect(data(hook.result.current).messages.items).toHaveLength(2);
    // Blocked by the other member: every read of the thread is a 404.
    answer({
      conversation: apiError(404, 'not_found'),
      messages: apiError(404, 'not_found'),
    });
    await run(() => {
      createDispatcher(queryClient.get(), liveThread).dispatch({
        type: 'message',
        conversationId: ID,
        messageId: idAt(3),
      });
    });
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
  });

  it('zone', async () => {
    answer();
    const hook = await render();
    expect(data(hook.result.current).zone).toBe(push.deviceTimezone());
    expect(data(hook.result.current).zone).toBe('America/Chicago');
  });

  it('a route change starts the thread again', async () => {
    answer();
    const hook = await render();
    await run(() => {
      data(hook.result.current).messages.items[1]?.onReport?.();
    });
    expect(data(hook.result.current).report.target).toEqual({ type: 'message', id: idAt(2) });
    queryClient
      .get()
      .setQueryData(getGetConversationQueryKey(ELSEWHERE), thread({ id: ELSEWHERE }));
    queryClient.get().setQueryData(getListMessagesInfiniteQueryKey(ELSEWHERE), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });
    hook.rerender(ELSEWHERE);
    await flush();
    const ok = data(hook.result.current);
    expect(ok.conversation?.id).toBe(ELSEWHERE);
    expect(liveThread.get()).toBe(ELSEWHERE);
  });
});

describe('the lookup a new pair reads', () => {
  it('answers startMode for the composer', async () => {
    rememberRecipient(OTHER);
    const lookup: ConversationLookup = { conversation: null, startMode: 'request' };
    answer({ lookup: json(200, lookup) });
    const hook = await render(`to-${OTHER_ID.toUpperCase()}`);
    const ok = data(hook.result.current);
    expect(ok.startMode).toBe('request');
    expect(ok.composer).toMatchObject({ mode: 'open', canAttach: false, linksAllowed: false });
    expect(liveThread.get()).toBeNull();
  });
});
