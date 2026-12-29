import type { ErrorCode, SearchResult } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen } from '@testing-library/react';
import { createElement, useSyncExternalStore } from 'react';
import type { JSX, ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import type { PickedPhoto } from '@/platform/upload';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { uploadFake } from '@/test/platform/upload';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setScreenFocused } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';
import { useFullScreen } from '@/ui/shells/full-screen';

import { loadStudio } from '../components/studio-loader';
import { postUpload } from '../data/post-upload';
import { CreateDialog } from '../screens/create-dialog';
import { CreateScreen } from '../screens/create-screen';

// Create over a session. A phone holds one screen, mounted once, that every post is made on; a wider
// window holds a dialog, which waits behind the page it was not opened on.

// The image library does not load in this environment: this stands in for the view a photo is
// drawn with.
vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] }),
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
// react-native-safe-area-context 5.11.1 and react-native-svg 15.16.0 name their CommonJS builds as
// `main`, which load the phone files; the module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

let stub: ApiStub;
let refusal: StubReply | null = null;

function photo(n: number): PickedPhoto {
  return {
    kind: 'photo',
    previewUri: `blob:fixture-${String(n)}`,
    width: 1080,
    height: 1350,
    mimeType: 'image/jpeg',
    fileSize: 1000 * n,
  };
}

/** Whether a tab's screen has asked for the room of the tab bar, as the tab navigator reads it. */
function Bar(): JSX.Element {
  return <output data-testid="bar">{useFullScreen() ? 'hidden' : 'shown'}</output>;
}

const bar = () => screen.getByTestId('bar').textContent;
const has = (testID: string) => screen.queryByTestId(testID) !== null;
const chosenTags = () => screen.queryAllByTestId(/^post\.tag-office-chosen-/u);
const caption = () => screen.getByTestId<HTMLTextAreaElement>('post.caption-field');

function press(testID: string): void {
  fireEvent.click(screen.getByTestId(testID));
}

/** Leaves the tab for Home, or comes back to it: the screen stays mounted. */
function front(focused: boolean): void {
  act(() => {
    setScreenFocused(focused);
  });
}

async function choosePhoto(n: number): Promise<void> {
  uploadFake.scriptPickPostMedia({ kind: 'picked', items: [photo(n)], truncated: false });
  press('post.file-input');
  await screen.findByTestId('post.crop-confirm');
}

async function toDetails(n: number): Promise<void> {
  await choosePhoto(n);
  press('post.crop-confirm');
  await screen.findByTestId('post.caption-field');
}

async function open(): Promise<void> {
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <ToastHost>
        <CreateScreen />
        <Bar />
      </ToastHost>
    </QueryClientProvider>,
  );
  await screen.findByTestId('post.studio');
}

/** The body of each post sent, in order. */
const posts = () =>
  stub.requests
    .filter((request) => request.method === 'POST' && request.path === '/v1/posts')
    .map((request) => request.body);

/** Makes E-POST-01 refuse the first post, and take every later one. */
function refuseFirst(status: number, code: ErrorCode): void {
  refusal = apiError(status, code);
}

/** The upload once it has failed. */
async function untilRefused() {
  await vi.waitFor(() => {
    expect(postUpload.getState()?.status).toBe('failed');
  });
  const state = postUpload.getState();
  if (state?.status !== 'failed') throw new Error('expected a refused post');
  return state;
}

beforeAll(async () => {
  await loadStudio();
}, 60_000);

beforeEach(() => {
  setViewport(390, 844);
  refusal = null;
  stub = installApiStub([
    {
      method: 'POST',
      path: '/v1/uploads',
      reply: (_request, index) =>
        json(201, {
          uploadId: `01890000-0000-7000-8000-${String(900 + index).padStart(12, '0')}`,
          key: `incoming/fixture-${String(index)}`,
          method: 'POST',
          url: 'https://bucket.example.test/upload',
          fields: {},
          headers: {},
          maxBytes: 20_000_000,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        }),
    },
    {
      method: 'POST',
      path: '/v1/posts',
      reply: (request) => {
        const refused = refusal;
        refusal = null;
        if (refused !== null) return refused;
        const body = request.body as { id: string }; // the stub hands the parsed JSON body
        return json(201, fixturePost({ id: body.id, status: 'processing' }));
      },
    },
    {
      method: 'GET',
      path: '/v1/search',
      reply: (request) => {
        const empty: SearchResult = { searchId: null, intent: 'name', powers: [], items: [] };
        const office = { kind: 'office', office: fixtureOfficeSummary(), via: 'name' } as const;
        return json(
          200,
          request.query.type === 'all'
            ? { ...empty, items: [{ ...office, powerId: null }] }
            : empty,
        );
      },
    },
  ]);
  configureTestApiClient();
  markNavigationReady();
  postUpload.resetForTests();
  writeMeToCache(queryClient.get(), fixtureMe({ newAccountUntil: '2020-01-01T00:00:00.000Z' }));
});

afterEach(() => {
  postUpload.resetForTests();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

describe('Create on a phone, over a session', () => {
  it('makes two posts from the same screen, with the tab bar on Home after each', async () => {
    await open();
    for (const n of [1, 2]) {
      front(true);
      expect(has('post.file-input'), String(n)).toBe(true);
      // Create has the whole screen from its first stage on.
      expect(bar()).toBe('hidden');
      await toDetails(n);
      expect(bar()).toBe('hidden');
      expect(caption().value).toBe('');
      fireEvent.change(caption(), { target: { value: `Caption ${String(n)}` } });
      press('post.submit');
      expect(routerCalls).toHaveLength(n);
      expect(routerCalls.at(-1)).toEqual({ op: 'replace', path: '/explore' });
      front(false);
      expect(bar()).toBe('shown');
      await vi.waitFor(() => {
        expect(postUpload.postedSeq()).toBe(n);
      });
    }
    expect(posts()).toMatchObject([{ caption: 'Caption 1' }, { caption: 'Caption 2' }]);
    expect(new Set(postUpload.recentPostIds()).size).toBe(2);
  });

  it('starts again after a discard with nothing of the discarded post', async () => {
    await open();
    await toDetails(1);
    fireEvent.change(caption(), { target: { value: 'A discarded caption' } });
    press('post.tag-row');
    fireEvent.change(await screen.findByTestId('post.tag-office-search'), {
      target: { value: 'fixture' },
    });
    fireEvent.click(await screen.findByTestId('post.tag-office-office'));
    expect(chosenTags()).not.toHaveLength(0);
    press('post.tag-sheet-grabber');
    press('post.back');
    await screen.findByTestId('post.crop-confirm');
    press('post.back');
    press('post.discard');
    front(false);
    expect(bar()).toBe('shown');

    front(true);
    expect(has('post.file-input')).toBe(true);
    await toDetails(2);
    expect(caption().value).toBe('');
    expect(chosenTags()).toHaveLength(0);
    press('post.submit');
    await vi.waitFor(() => {
      expect(posts()).toMatchObject([{ caption: null, tags: [] }]);
    });
  });

  it('a refused post is edited from the row with everything as it was, and sent again', async () => {
    await open();
    refuseFirst(422, 'links_not_allowed');
    await toDetails(1);
    fireEvent.change(caption(), { target: { value: 'See example.org' } });
    press('post.tag-row');
    fireEvent.change(await screen.findByTestId('post.tag-office-search'), {
      target: { value: 'fixture' },
    });
    fireEvent.click(await screen.findByTestId('post.tag-office-office'));
    press('post.tag-sheet-grabber');
    press('post.submit');
    front(false);
    (await untilRefused()).onEdit?.();

    front(true);
    expect(caption().value).toBe('See example.org');
    expect(has('post.tags-chosen')).toBe(true);
    // The row is gone, and the post can be sent.
    expect(postUpload.getState()).toBeNull();
    // The slide can still be worked on, and nothing it needs was freed.
    press('post.back');
    await screen.findByTestId('post.crop-confirm');
    expect(document.querySelectorAll('[data-photo]').length).toBeGreaterThan(0);
    press('post.crop-confirm');
    await screen.findByTestId('post.caption-field');
    fireEvent.change(caption(), { target: { value: 'See the page' } });
    press('post.submit');
    await vi.waitFor(() => {
      expect(postUpload.postedSeq()).toBe(1);
    });
    const [refused, sent] = posts() as { id: string; caption: string; tags: unknown[] }[];
    expect(sent).toMatchObject({ caption: 'See the page', tags: refused?.tags });
    expect(sent?.id).toBe(refused?.id);
  });

  it('asks before a refused post takes the place of one that is being made', async () => {
    await open();
    refuseFirst(422, 'links_not_allowed');
    await toDetails(1);
    fireEvent.change(caption(), { target: { value: 'The refused one' } });
    press('post.submit');
    front(false);
    const refused = await untilRefused();
    front(true);
    await toDetails(2);
    fireEvent.change(caption(), { target: { value: 'The next one' } });
    front(false);

    act(() => refused.onEdit?.());
    front(true);
    expect(has('post.discard-dialog')).toBe(true);
    // Kept: the refused post stays where it was, in the row.
    press('post.keep');
    await vi.waitFor(() => {
      expect(has('post.discard-dialog')).toBe(false);
    });
    expect(caption().value).toBe('The next one');
    expect(postUpload.getState()?.status).toBe('failed');
    front(false);
    front(true);
    expect(has('post.discard-dialog')).toBe(false);
    front(false);

    act(() => refused.onEdit?.());
    front(true);
    const before = routerCalls.length;
    press('post.discard');
    // Discarded: the refused post is there at once, and nobody is sent Home.
    await screen.findByTestId('post.caption-field');
    expect(caption().value).toBe('The refused one');
    expect(routerCalls).toHaveLength(before);
    expect(postUpload.getState()).toBeNull();
  });

  it('gives the tab bar back while it is behind, and keeps what is being made', async () => {
    await open();
    await choosePhoto(1);
    expect(bar()).toBe('hidden');
    front(false);
    expect(bar()).toBe('shown');
    front(true);
    expect(bar()).toBe('hidden');
    expect(has('post.crop-confirm')).toBe(true);
  });

  it("takes the system's Back as its own while something is being made", async () => {
    await open();
    // At the start it is the system's: it leaves for Home.
    expect(linksFake.pressBack()).toBe(false);
    await toDetails(1);
    act(() => {
      expect(linksFake.pressBack()).toBe(true);
    });
    await screen.findByTestId('post.crop-confirm');
    act(() => {
      linksFake.pressBack();
    });
    expect(has('post.discard-dialog')).toBe(true);
    // Back over the question keeps the post.
    act(() => {
      linksFake.pressBack();
    });
    expect(has('post.crop-confirm')).toBe(true);
    expect(routerCalls).toEqual([]);
    // Behind another tab it is not Create's.
    front(false);
    expect(linksFake.pressBack()).toBe(false);
  });
});

/** The field a text is typed in. */
const typed = () => screen.getByTestId<HTMLTextAreaElement>('post.canvas-typing');

/** Opens a text slide, and types in it. */
async function startText(words = ''): Promise<void> {
  press('post.starter-1');
  await screen.findByTestId('post.canvas-typing');
  if (words !== '') fireEvent.change(typed(), { target: { value: words } });
}

async function untilNotAsked(): Promise<void> {
  await vi.waitFor(() => {
    expect(has('post.discard-dialog')).toBe(false);
  });
}

describe('leaving Create on a phone', () => {
  it('Back on a slide with no words goes Home at once', async () => {
    await open();
    await startText();
    press('post.back');
    expect(has('post.discard-dialog')).toBe(false);
    expect(routerCalls).toHaveLength(1);
    expect(has('post.file-input')).toBe(true);
  });

  it("so does the system's Back", async () => {
    await open();
    await startText();
    act(() => {
      expect(linksFake.pressBack()).toBe(true);
    });
    expect(has('post.discard-dialog')).toBe(false);
    expect(routerCalls).toHaveLength(1);
    expect(has('post.file-input')).toBe(true);
  });

  it('Back asks once about words, and keeping them goes on typing', async () => {
    await open();
    await startText('Town hall');
    press('post.back');
    expect(has('post.discard-dialog')).toBe(true);
    act(() => {
      typed().blur();
    });
    press('post.keep');
    await untilNotAsked();
    expect(typed().value).toBe('Town hall');
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(typed());
    });
    press('post.back');
    press('post.discard');
    expect(routerCalls).toHaveLength(1);
    expect(has('post.file-input')).toBe(true);
  });

  it('the details have Back alone: it goes to the slides, and there asks for the whole post', async () => {
    await open();
    await toDetails(1);
    expect(has('post.close')).toBe(false);
    press('post.back');
    expect(has('post.discard-dialog')).toBe(false);
    expect(has('post.crop-confirm')).toBe(true);
    press('post.back');
    expect(has('post.discard-dialog')).toBe(true);
    press('post.discard');
    expect(routerCalls).toHaveLength(1);
    expect(has('post.file-input')).toBe(true);
  });
});

describe('Create in its dialog, over a session', () => {
  type Shown = { open: boolean; behind: boolean };
  let shown: Shown = { open: true, behind: false };
  let closed = 0;
  const owners = new Set<() => void>();
  const setShown = (next: Shown): void => {
    shown = next;
    for (const owner of owners) owner();
  };
  const show = (next: Shown): void => {
    act(() => {
      setShown(next);
    });
  };
  const subscribe = (owner: () => void) => {
    owners.add(owner);
    return () => {
      owners.delete(owner);
    };
  };
  const onClose = (): void => {
    closed += 1;
    setShown({ open: false, behind: false });
  };

  /** The dialog's owner: it draws the dialog while it is open, and closing takes it away. */
  function Owner(): JSX.Element | null {
    const { open: isOpen, behind } = useSyncExternalStore(subscribe, () => shown);
    return isOpen ? <CreateDialog behind={behind} onClose={onClose} /> : null;
  }

  /** Sends a post that is refused, then opens the dialog again for the next one. */
  async function refusedThenNext() {
    renderWithProviders(
      <QueryClientProvider client={queryClient.get()}>
        <ToastHost>
          <Owner />
        </ToastHost>
      </QueryClientProvider>,
    );
    await screen.findByTestId('post.studio');
    refuseFirst(422, 'links_not_allowed');
    await toDetails(1);
    fireEvent.change(caption(), { target: { value: 'The refused one' } });
    press('post.submit');
    // Sent: the dialog leaves, and no new one stands in its place.
    await vi.waitFor(() => {
      expect(closed).toBe(1);
    });
    expect(has('post.create-dialog')).toBe(false);
    const refused = await untilRefused();
    expect(has('post.create-dialog')).toBe(false);
    show({ open: true, behind: false });
    await screen.findByTestId('post.studio');
    return refused;
  }

  async function expectTheRefusedOne(): Promise<void> {
    await screen.findByTestId('post.caption-field');
    expect(caption().value).toBe('The refused one');
    expect(postUpload.getState()).toBeNull();
    // It opened in the dialog that stood, which has the focus.
    expect(closed).toBe(1);
    const dialog = screen.getByTestId('post.create-dialog');
    await vi.waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  }

  beforeEach(() => {
    setViewport(1440, 900);
    shown = { open: true, behind: false };
    closed = 0;
  });

  it('opens the refused post once the one being made is discarded', async () => {
    const refused = await refusedThenNext();
    await toDetails(2);
    show({ open: true, behind: true });
    act(() => refused.onEdit?.());
    show({ open: true, behind: false });
    await screen.findByTestId('post.discard-dialog');
    press('post.discard');
    await expectTheRefusedOne();
  });

  it('opens the refused post where what was being made was taken away again', async () => {
    const refused = await refusedThenNext();
    await choosePhoto(2);
    press('post.back');
    press('post.keep');
    fireEvent.click(await screen.findByTestId('post.strip-remove'));
    await screen.findByTestId('post.file-input');
    show({ open: true, behind: true });
    act(() => refused.onEdit?.());
    show({ open: true, behind: false });
    await expectTheRefusedOne();
  });

  async function openDialog(): Promise<void> {
    renderWithProviders(
      <QueryClientProvider client={queryClient.get()}>
        <ToastHost>
          <Owner />
        </ToastHost>
      </QueryClientProvider>,
    );
    await screen.findByTestId('post.studio');
  }
  const pressEscape = (): void => {
    const target = document.activeElement ?? document.body;
    fireEvent.keyDown(target, { key: 'Escape' });
    fireEvent.keyUp(target, { key: 'Escape' });
  };
  const WAYS = [
    [
      'a press outside',
      () => {
        press('post.create-dialog-scrim');
      },
    ],
    [
      'the X',
      () => {
        press('post.close');
      },
    ],
  ] as const;

  it.each([
    ...WAYS,
    ['Escape', pressEscape],
    [
      'Back',
      () => {
        press('post.back');
      },
    ],
  ] as const)('%s leaves a slide with no words at once', async (_way, go) => {
    await openDialog();
    await startText();
    go();
    expect(closed).toBe(1);
    expect(has('post.create-dialog')).toBe(false);
    expect(has('post.discard-dialog')).toBe(false);
  });

  it.each(WAYS)('%s asks once about words, and keeping them goes on typing', async (_way, go) => {
    await openDialog();
    await startText('Town hall');
    go();
    expect(has('post.discard-dialog')).toBe(true);
    expect(closed).toBe(0);
    press('post.keep');
    await untilNotAsked();
    expect(typed().value).toBe('Town hall');
    go();
    press('post.discard');
    expect(closed).toBe(1);
    expect(has('post.create-dialog')).toBe(false);
    // The next one starts afresh.
    show({ open: true, behind: false });
    expect(await screen.findByTestId('post.file-input')).toBeDefined();
  });

  it.each(WAYS)('%s asks once about a photo, on its slide and on the details', async (_way, go) => {
    await openDialog();
    await choosePhoto(1);
    go();
    press('post.keep');
    await untilNotAsked();
    press('post.crop-confirm');
    await screen.findByTestId('post.caption-field');
    fireEvent.change(caption(), { target: { value: 'As typed' } });
    go();
    press('post.keep');
    await untilNotAsked();
    expect(caption().value).toBe('As typed');
    go();
    press('post.discard');
    expect(closed).toBe(1);
    expect(has('post.create-dialog')).toBe(false);
  });

  it('a caption written for a slide whose words went stays as the draft', async () => {
    await openDialog();
    await startText('Town hall');
    press('post.crop-confirm');
    await screen.findByTestId('post.caption-field');
    fireEvent.change(caption(), { target: { value: 'A caption' } });
    press('post.back');
    fireEvent.keyDown(await screen.findByTestId('post.canvas-box-0'), { key: 'Delete' });
    press('post.close');
    expect(closed).toBe(1);
    show({ open: true, behind: false });
    await toDetails(1);
    expect(caption().value).toBe('A caption');
  });

  it('closes for good when the post being made is discarded and no other waits', async () => {
    await refusedThenNext();
    await toDetails(2);
    press('post.back');
    await screen.findByTestId('post.crop-confirm');
    press('post.back');
    press('post.discard');
    expect(closed).toBe(2);
    expect(has('post.create-dialog')).toBe(false);
    expect(postUpload.getState()?.status).toBe('failed');
  });
});
