import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { SEALED } from '@/lib/private-chats';
import { resetPlatformFakes } from '@/test/platform';
import { scanFake } from '@/test/platform/scan';
import { uploadFake } from '@/test/platform/upload';
import { renderWithProviders, setViewport } from '@/test/render';

import * as fixtures from '../view-models/__fixtures__/sealed';

import { AddSheet } from './add-sheet';
import { ChatsCardRow } from './chats-card';
import { DetailsSheet } from './details-sheet';
import { DevicesPage } from './devices-page';
import { ExportBlock } from './export-block';
import { KeepQuestion } from './keep-question';
import { loadSealedParts } from './layers';
import { SaveFileDialog, SignOutDialog } from './questions';
import { ScanningSheet } from './scanning-sheet';
import { SyncSheet } from './sync-sheet';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const WINDOWS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;
const NOW = new Date('2026-11-16T17:00:00.000Z');

/** Words that stand on no screen: they say how it is made, not what it does. */
const NEVER = /\b(keys?|epoch|MLS|device lists?|quantum|audited|reviewed)\b/i;

function at(element: ReactElement): ReactElement {
  return <NowOverrideContext.Provider value={NOW}>{element}</NowOverrideContext.Provider>;
}

async function draw(element: ReactElement): Promise<void> {
  renderWithProviders(at(element));
  await act(async () => Promise.resolve());
}
const text = (): string => document.body.textContent;
const press = (id: string): void => {
  fireEvent.click(screen.getByTestId(id));
};

beforeAll(loadSealedParts);
beforeEach(() => {
  setViewport(...WINDOWS[0]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const SHEETS: readonly (readonly [string, ReactElement])[] = [
  ...Object.entries(fixtures.details).map(
    ([name, vm]) => [`details ${name}`, <DetailsSheet key={name} vm={vm} />] as const,
  ),
  ...Object.entries(fixtures.sync).map(
    ([name, vm]) => [`sync ${name}`, <SyncSheet key={name} vm={vm} />] as const,
  ),
  ...Object.entries(fixtures.pages).flatMap(([name, vm]) =>
    vm.status === 'ready'
      ? [[`page ${name}`, <DevicesPage key={name} data={vm.data} stale={vm.stale} />] as const]
      : [],
  ),
];

describe('every state', () => {
  it.each(SHEETS)('%s is drawn at every size, without a word of how it is made', async (_n, el) => {
    for (const [place, [width, height]] of WINDOWS.entries()) {
      setViewport(width, height);
      const { unmount } = renderWithProviders(at(el), {
        theme: place % 2 === 0 ? 'light' : 'dark',
        textScale: place === 0 ? 1.3 : 1,
        reducedMotion: place === 1,
      });
      await act(async () => Promise.resolve());
      expect(text()).not.toBe('');
      expect(text()).not.toMatch(NEVER);
      expect(text()).not.toMatch(/sealed[:.]|\{\{/);
      unmount();
    }
  });
});

describe('DetailsSheet', () => {
  it('says who can read a chat, and the rest behind one press', async () => {
    const onCompare = vi.fn();
    await draw(<DetailsSheet vm={{ ...fixtures.details.never, onCompare }} />);
    expect(text()).toContain('End-to-end encrypted');
    expect(text()).toContain('Only the people in this chat can read the messages and files.');
    expect(text()).toContain('Not compared yet');
    expect(text()).not.toContain('In a browser');
    press('sealed.compare');
    expect(onCompare).toHaveBeenCalledTimes(1);
  });

  it('compares with nobody in the details of a group', async () => {
    await draw(<DetailsSheet vm={fixtures.details.group} />);
    expect(text()).toContain('Only the people in this chat can read the messages and files.');
    expect(screen.queryByTestId('sealed.compare')).toBeNull();
  });

  it('shows both halves with whose they are, and takes the answer', async () => {
    const onMatch = vi.fn();
    const onNoMatch = vi.fn();
    await draw(<DetailsSheet vm={{ ...fixtures.details.compare, onMatch, onNoMatch }} />);
    const halves = screen.getAllByTestId('sealed.half').map((half) => half.textContent);
    expect(halves).toEqual([
      expect.stringMatching(/^You.*31416/),
      expect.stringMatching(/^Dana Okafor.*26457/),
    ]);
    press('sealed.match');
    press('sealed.no-match');
    expect(onMatch).toHaveBeenCalledTimes(1);
    expect(onNoMatch).toHaveBeenCalledTimes(1);
  });

  it('asks for no answer once the numbers differ', async () => {
    await draw(<DetailsSheet vm={fixtures.details.differs} />);
    expect(text()).toContain("Don't send anything private here.");
    expect(screen.queryByTestId('sealed.match')).toBeNull();
  });

  it('says that the numbers are new, and lets them be compared again', async () => {
    await draw(<DetailsSheet vm={fixtures.details.newNumbers} />);
    expect(text()).toContain('numbers have just changed. Compare them again.');
    expect(screen.getByTestId('sealed.match')).toBeTruthy();
  });
});

describe('linking', () => {
  it('offers the passkey where there is one, and says where the code is scanned', async () => {
    const onPasskey = vi.fn();
    await draw(<SyncSheet vm={{ ...fixtures.sync.codePasskey, onPasskey }} />);
    press('sealed.passkey');
    expect(onPasskey).toHaveBeenCalledTimes(1);
    cleanup();
    await draw(<SyncSheet vm={fixtures.sync.code} />);
    expect(screen.queryByTestId('sealed.passkey')).toBeNull();
    expect(text()).toMatch(/On a phone or tablet you already use, open Settings/);
  });

  it('asks the device in use before it unlocks', async () => {
    const page = fixtures.pages.addFound;
    if (page.status !== 'ready' || page.data.add === null) throw new Error('no sheet');
    const onConnect = vi.fn();
    await draw(<AddSheet vm={{ ...page.data.add, onConnect }} />);
    expect(text()).toContain('Browser, just now');
    press('sealed.connect');
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('offers the browser its choice as it connects, and a phone none', async () => {
    const onKeep = vi.fn();
    await draw(<SyncSheet vm={{ ...fixtures.sync.connectedBrowser, onKeep }} />);
    fireEvent.click(screen.getByRole('radio', { name: /Trust this browser/ }));
    expect(onKeep).toHaveBeenCalledWith('trusted');
  });

  it('puts staying before starting fresh', async () => {
    const onFresh = vi.fn();
    const onBack = vi.fn();
    await draw(<SyncSheet vm={{ ...fixtures.sync.fresh, onFresh, onBack }} />);
    const follows = screen
      .getByTestId('sealed.fresh-back')
      .compareDocumentPosition(screen.getByTestId('sealed.fresh'));
    expect(follows & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    press('sealed.fresh-back');
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onFresh).not.toHaveBeenCalled();
  });
});

describe('DevicesPage', () => {
  const drawPage = async (name: keyof typeof fixtures.pages, more: object = {}): Promise<void> => {
    const page = fixtures.pages[name];
    if (page.status !== 'ready') throw new Error('not a page');
    await draw(<DevicesPage data={{ ...page.data, ...more }} stale={page.stale} />);
  };

  it('offers to remove every device but this one', async () => {
    const onAskRemove = vi.fn();
    await drawPage('devicesTwo', { onAskRemove });
    expect(screen.getAllByTestId('sealed.device')).toHaveLength(2);
    press('sealed.remove');
    expect(onAskRemove).toHaveBeenCalledWith('a-browser');
    expect(screen.getByTestId('sealed.remove').getAttribute('aria-label')).toBe(
      'Remove Chrome on Mac',
    );
  });

  it('says from when on a new device can remove others, and offers nothing before', async () => {
    await drawPage('devicesTooNew');
    expect(screen.queryByTestId('sealed.remove')).toBeNull();
    expect(text()).toContain('This device can remove others from Nov 20.');
  });

  it('gives way to a line where no more devices fit', async () => {
    await drawPage('devicesFull');
    expect(screen.queryByTestId('sealed.add')).toBeNull();
    expect(text()).toContain('You can use 5 devices.');
    expect(text()).toContain('Being removed');
  });

  it('does not count the way back as a device', async () => {
    await drawPage('devicesReady');
    expect(screen.getByTestId('sealed.add')).toBeTruthy();
    expect(text()).toContain('For recovery · added May 4');
    expect(screen.queryByTestId('sealed.protect')).toBeNull();
  });
});

describe('the small parts', () => {
  const cards = Object.values(fixtures.over).flatMap(({ card }) =>
    card === null || card.kind === 'keep' ? [] : [card],
  );

  it.each(cards)('the line $kind leads on and goes', async (card) => {
    const onGo = vi.fn();
    const onClose = vi.fn();
    await draw(<ChatsCardRow card={{ ...card, onGo, onClose }} />);
    const buttons = within(screen.getByTestId('sealed.card')).getAllByRole('button');
    for (const button of buttons) fireEvent.click(button);
    expect(onGo).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks before a program is saved, by the name it really has', async () => {
    const onConfirm = vi.fn();
    await draw(
      <SaveFileDialog
        open={true}
        name={'photo\u202Egpj.exe'}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    expect(text()).toContain('photogpj.exe can run on your device.');
    press('sealed.file-save');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('asks before signing out loses the chats', async () => {
    const onCancel = vi.fn();
    await draw(
      <SignOutDialog open={true} inBrowser={false} onCancel={onCancel} onConfirm={vi.fn()} />,
    );
    press('sealed.sign-out-cancel');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('says of a browser that signing out removes them', async () => {
    const onConfirm = vi.fn();
    await draw(
      <SignOutDialog open={true} inBrowser={true} onCancel={vi.fn()} onConfirm={onConfirm} />,
    );
    expect(text()).toContain('The private chats in this browser are removed.');
    press('sealed.sign-out-confirm');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('asks on the list in one card, with both answers and a way out', async () => {
    const [onKeep, onClose] = [vi.fn(), vi.fn()];
    await draw(<ChatsCardRow card={{ kind: 'keep', onKeep, onClose }} />);
    expect(text()).toContain('Get private messages in this browser');
    expect(text()).toContain('only for now');
    press('sealed.card-keep-trusted');
    press('sealed.card-keep-session');
    press('sealed.card-close');
    expect(onKeep.mock.calls).toEqual([['trusted'], ['session']]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks a browser what it keeps, and suggests neither', async () => {
    const [onKeep, onClose] = [vi.fn(), vi.fn()];
    await draw(<KeepQuestion open={true} onKeep={onKeep} onClose={onClose} />);
    for (const said of [
      'Keep your private chats in this browser?',
      'Until you sign out.',
      'Removed when you sign out or close the browser. Some browsers bring closed tabs back.',
    ]) {
      expect(text()).toContain(said);
    }
    expect(text()).not.toMatch(NEVER);
    expect(screen.queryAllByRole('radio')).toEqual([]);
    press('sealed.keep-trusted');
    press('sealed.keep-session');
    expect(onKeep.mock.calls).toEqual([['trusted'], ['session']]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says how far the file of an export is', async () => {
    await draw(<ExportBlock vm={fixtures.ownExports.making} />);
    expect(text()).toContain('Making the file, 40%');
  });
});

describe('the camera', () => {
  const page = fixtures.pages.addCamera;
  const scanning = async (onCode: (text: string) => void): Promise<void> => {
    if (page.status !== 'ready' || page.data.add === null) throw new Error('no sheet');
    await draw(<ScanningSheet vm={{ ...page.data.add, onCode }} />);
  };
  beforeEach(() => {
    resetPlatformFakes();
    uploadFake.scriptCameraPermission('granted');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tells a code once, though the camera sees it all the time', async () => {
    const onCode = vi.fn();
    await scanning(onCode);
    vi.useFakeTimers({ toFake: ['Date'] });
    act(() => {
      scanFake.see('one');
      scanFake.see('one');
      scanFake.see('two');
    });
    expect(onCode.mock.calls).toEqual([['one'], ['two']]);
    vi.setSystemTime(Date.now() + SEALED.scanAgainMs);
    act(() => {
      scanFake.see('two');
    });
    expect(onCode).toHaveBeenCalledTimes(3);
  });

  it('says where to go on when there is no camera to use', async () => {
    uploadFake.scriptCameraPermission('blocked');
    await scanning(vi.fn());
    expect(screen.queryByTestId('sealed.scan')).toBeNull();
    expect(screen.getByTestId('sealed.add-sheet').textContent).toMatch(/can't be used here/);
  });

  it('never opens a camera in a browser', async () => {
    scanFake.setSupported(false);
    await scanning(vi.fn());
    expect(screen.queryByTestId('sealed.scan')).toBeNull();
    expect(uploadFake.calls).toEqual([]);
  });

  it('says the same when the camera does not start', async () => {
    await scanning(vi.fn());
    expect(screen.getByTestId('sealed.scan')).toBeTruthy();
    act(() => {
      scanFake.fail();
    });
    expect(screen.queryByTestId('sealed.scan')).toBeNull();
  });
});
