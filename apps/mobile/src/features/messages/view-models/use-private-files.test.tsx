import type { ConversationView } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import type * as PrivateFiles from '@/lib/private-files';
import type { ChatOnScreen, OpenChats } from '@/lib/protected-chats';
import { endSession } from '@/lib/session-generation';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { shareFake } from '@/test/platform/share';
import { uploadFake } from '@/test/platform/upload';
import { privateChat, privateChats, privateText, wrongPerson } from '@/test/private-chats';
import { renderHookWithClient } from '@/test/render-hook';

import { localFileOf } from '../data/local-files';

import type { ThreadReady } from './thread.types';
import { useSealedThreadViewModel } from './use-sealed-thread-view-model';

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
const step = vi.hoisted(() => ({ isOpen: true }));
vi.mock('@/lib/private-files', async (original) => {
  const actual = await original<typeof PrivateFiles>();
  return {
    ...actual,
    get PRIVATE_FILES_OPEN() {
      return step.isOpen;
    },
  };
});

type FileView = PrivateFiles.FileView;
const ID = '01890000-0000-7000-8000-0000000064a1';
const CHAT = '01890000-0000-7000-8000-0000000064c1';
const OTHER = fixtureUser({ id: '01890000-0000-7000-8000-0000000064a2', handle: 'dana.okafor' });
const FIRST = '01890000-0000-7000-8000-000000006401';
const SECOND = '01890000-0000-7000-8000-000000006402';
const ON_SCREEN = { kind: 'dm', chat: CHAT, person: OTHER.id } as const;
const CONVERSATION: ConversationView = {
  id: ID,
  other: OTHER,
  state: 'active',
  muted: false,
  unread: false,
  lastReadId: null,
  otherLastReadId: null,
  canSend: true,
  requestMessagesLeft: null,
  linksClickable: true,
  unverifiedCandidate: false,
  lastMessage: null,
  createdAt: '2026-11-16T11:00:00.000Z',
};
const PHOTO: FileView = {
  kind: 'photo',
  name: null,
  contentType: 'image/jpeg',
  bytes: 420_000,
  width: 1200,
  height: 900,
  durationMs: null,
  hasSmall: true,
  way: null,
};
const FILE: FileView = { ...PHOTO, kind: 'file', name: 'agenda.pdf', width: null, height: null };
const PICKED = {
  kind: 'picked',
  truncated: false,
  items: [
    {
      kind: 'photo',
      previewUri: 'blob:chosen',
      width: 800,
      height: 600,
      mimeType: 'image/heic',
      fileSize: 2_000,
    },
  ],
} as const;

const withFile = (message: string, file: FileView, more = {}) => ({
  ...privateText({ message, body: null, ...more }),
  content: { t: 'text' as const, body: null, files: [] },
  files: [file],
});
type Client = PrivateFiles.FileClient<ChatOnScreen>;
function fileClient(answer: Awaited<ReturnType<Client['openFile']>>) {
  return {
    send: vi.fn<Client['send']>(() => Promise.resolve()),
    openFile: vi.fn<Client['openFile']>(() => Promise.resolve(answer)),
  };
}
const opened = () => ({ state: 'ready' as const, uri: 'blob:opened', release: vi.fn() });

async function flush(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}
async function run(action: () => void): Promise<void> {
  act(action);
  await flush();
}
async function render(
  files: Client,
  lines: Parameters<typeof privateChats>[1] extends infer Start
    ? NonNullable<Start> extends { lines?: infer Lines }
      ? NonNullable<Lines>
      : never
    : never,
  { isRequest = false, isOn = true } = {},
) {
  const me = fixtureMe();
  writeMeToCache(queryClient.get(), {
    ...me,
    flags: { ...me.flags, protectedFiles: { enabled: isOn, message: null } },
  });
  const chat = privateChat({ chat: CHAT, conversation: ID, other: OTHER.id, isRequest });
  const stub = privateChats(FIXTURE_USER_ID, { chats: [chat], lines });
  const open: OpenChats = { ...stub, files };
  const hook = renderHookWithClient((id: string) => useSealedThreadViewModel(id, open, vi.fn()), {
    initialProps: ID,
  });
  await flush();
  const data = (): ThreadReady => {
    const vm = hook.result.current;
    if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
    return vm.data;
  };
  return { ...hook, data, stub };
}

beforeEach(() => {
  step.isOpen = true;
  installApiStub([
    { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, CONVERSATION) },
  ]);
  configureTestApiClient();
  shareFake.reset();
});
afterEach(() => {
  act(() => {
    endSession();
  });
  vi.unstubAllGlobals();
});

describe('photos and files in a private chat', () => {
  it.each([
    ['the step is closed', { isOpen: false, isOn: true }],
    ['the server has them off', { isOpen: true, isOn: false }],
  ])('are neither offered nor opened while %s', async (_name, { isOpen, isOn }) => {
    step.isOpen = isOpen;
    const files = fileClient(opened());
    const { data } = await render(files, [withFile(FIRST, PHOTO)], { isOn });
    await run(() => {
      data().onVisibleChange([FIRST]);
    });
    expect(data().composer.canAttach).toBe(false);
    expect(data().messages.items[0]?.message.attachment).toBeNull();
    expect(files.openFile).not.toHaveBeenCalled();
  });

  it('cannot be sent into a request', async () => {
    const { data } = await render(fileClient(opened()), [], { isRequest: true });
    expect(data().composer.canAttach).toBe(false);
  });

  it('a photo is opened as it comes into view, under the name of the chat, and freed with the page', async () => {
    const answer = opened();
    const files = fileClient(answer);
    const { data, unmount } = await render(files, [withFile(FIRST, PHOTO)]);
    expect(files.openFile).not.toHaveBeenCalled();
    await run(() => {
      data().onVisibleChange([FIRST]);
    });
    expect(files.openFile).toHaveBeenCalledOnce();
    expect(files.openFile.mock.calls[0]?.[0]).toMatchObject({
      chat: ON_SCREEN,
      message: FIRST,
      part: 'whole',
    });
    expect(data().attachments.links).toEqual({ [`${FIRST}:full`]: 'blob:opened' });
    expect(data().attachments.isPrivate?.(FIRST)).toBe(true);
    expect(answer.release).not.toHaveBeenCalled();
    unmount();
    await flush();
    expect(answer.release).toHaveBeenCalledOnce();
  });

  it('one on its way is opened once it is encrypted, not before', async () => {
    const files = fileClient(opened());
    const own = { isOwn: true, place: null, state: 'sending' } as const;
    const { data } = await render(files, [
      withFile(FIRST, { ...PHOTO, way: { step: 'sealing', share: 0.5 } }, own),
      withFile(SECOND, { ...PHOTO, way: { step: 'sending', share: 0.5 } }, own),
    ]);
    await run(() => {
      data().onVisibleChange([FIRST, SECOND]);
    });
    expect(files.openFile.mock.calls.map(([{ message }]) => message)).toEqual([SECOND]);
    expect(data().messages.items[1]?.file).toEqual({ state: 'sending', share: 0.5 });
  });

  it('a file goes to the person at a press; one that can run is asked about first', async () => {
    const files = fileClient(opened());
    const setup = { ...FILE, name: 'setup.exe', contentType: 'application/x-msdownload' };
    const { data } = await render(files, [
      withFile(FIRST, FILE),
      withFile(SECOND, setup, { place: 2 }),
    ]);
    const attachment = (at: number) => {
      const held = data().messages.items[at]?.message.attachment;
      if (held == null) throw new Error('no file was drawn');
      return held;
    };
    await run(() => void data().attachments.onSaveFile(attachment(0)));
    expect(shareFake.opened()).toMatchObject([
      { uri: 'blob:opened', fileName: 'agenda.pdf', mimeType: 'image/jpeg' },
    ]);
    await run(() => void data().attachments.onSaveFile(attachment(1)));
    expect(data().seal?.saving?.name).toBe('setup.exe');
    expect(files.openFile).toHaveBeenCalledOnce();
    await run(() => data().seal?.saving?.onClose());
    expect(data().seal?.saving).toBeNull();
    await run(() => void data().attachments.onSaveFile(attachment(1)));
    await run(() => data().seal?.saving?.onConfirm());
    expect(shareFake.opened()).toHaveLength(2);
    expect(shareFake.saved()).toEqual([]);
  });

  it('says of one the server does not give that it is gone, and asks nowhere else', async () => {
    const files = fileClient({ state: 'gone' });
    const { data } = await render(files, [withFile(FIRST, PHOTO)]);
    await run(() => {
      data().onVisibleChange([FIRST]);
    });
    expect(data().messages.items[0]).toMatchObject({ file: { state: 'gone' }, onRetry: null });
    await run(() => {
      data().onVisibleChange([FIRST]);
    });
    expect(files.openFile).toHaveBeenCalledOnce();
  });
});

describe('sending one', () => {
  async function choose(data: () => ThreadReady): Promise<void> {
    uploadFake.scriptPick(PICKED);
    await run(() => {
      data().composer.onAttach('photo');
    });
    expect(data().composer.attachment?.status).toBe('ready');
  }

  it('goes with its words as one message, and its copy stays until it is read and off the screen', async () => {
    const files = fileClient(opened());
    const { data, unmount } = await render(files, []);
    expect(data().composer.canAttach).toBe(true);
    await choose(data);
    await run(() => {
      data().composer.onSend(' Here ');
    });
    expect(files.send).toHaveBeenCalledOnce();
    const [sent] = files.send.mock.calls[0] ?? [];
    if (sent === undefined) throw new Error('nothing was sent');
    expect(sent).toMatchObject({
      chat: ON_SCREEN,
      body: 'Here',
      file: { kind: 'photo', contentType: 'image/jpeg', name: null },
    });
    expect(data().composer.attachment).toBeNull();
    act(() => {
      sent.file.release();
    });
    await flush();
    expect(localFileOf(sent.message)).not.toBeNull();
    unmount();
    await flush();
    expect(localFileOf(sent.message)).toBeNull();
  });

  it('one that is still being read when the page is left goes as soon as it was', async () => {
    const files = fileClient(opened());
    const { data, unmount } = await render(files, []);
    await choose(data);
    await run(() => {
      data().composer.onSend('');
    });
    const [sent] = files.send.mock.calls[0] ?? [];
    if (sent === undefined) throw new Error('nothing was sent');
    expect(sent.body).toBeNull();
    unmount();
    await flush();
    expect(localFileOf(sent.message)).not.toBeNull();
    sent.file.release();
    expect(localFileOf(sent.message)).toBeNull();
  });

  it('that could not be stored stands in the bar again, with its words', async () => {
    const files = fileClient(opened());
    files.send.mockRejectedValue(Object.assign(new Error('fixture'), { code: 'content_invalid' }));
    const { data } = await render(files, []);
    await choose(data);
    await run(() => {
      data().composer.onSend('Here');
    });
    expect(data().composer.attachment).toMatchObject({ kind: 'photo', status: 'ready' });
    expect(data().composer.readDraft()).toBe('Here');
    expect(data().composer.returned).toBe(1);
  });

  it('into the chat of somebody else sends nothing', async () => {
    const files = fileClient(opened());
    files.send.mockRejectedValue(wrongPerson());
    const { data, stub } = await render(files, []);
    await choose(data);
    await run(() => {
      data().composer.onSend('Here');
    });
    expect(files.send).toHaveBeenCalledOnce();
    expect(stub.chats.send).not.toHaveBeenCalled();
  });
});
