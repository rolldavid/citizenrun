import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { SEALED } from '@/lib/private-chats';
import { resetPlatformFakes } from '@/test/platform';
import { linksFake } from '@/test/platform/links';
import { scanFake } from '@/test/platform/scan';
import { uploadFake } from '@/test/platform/upload';
import { renderWithProviders, setViewport } from '@/test/render';

import * as fixtures from '../view-models/__fixtures__/sealed';

import { ChatsCardRow } from './chats-card';
import { DetailsSheet } from './details-sheet';
import { ExportBlock } from './export-block';
import { FreshSheet } from './fresh-sheet';
import { loadSealedParts } from './layers';
import { PlacesPage } from './places-page';
import { KeepChatsDialog, SaveFileDialog } from './questions';
import { ScanningSheet } from './scanning-sheet';
import { StillYoursSheet } from './still-yours-sheet';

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
const NEVER =
  /\b(keys?|cop(?:y|ies)|servers?|recovery|sync|epoch|MLS|device lists?|quantum|audited|reviewed)\b/i;
/** Words for Settings alone. */
const SETTINGS_ONLY = /\b(devices?|passkeys?)\b/i;

function at(element: ReactElement): ReactElement {
  return <NowOverrideContext.Provider value={NOW}>{element}</NowOverrideContext.Provider>;
}

/** Gives a way to draw something else in its place. */
async function draw(element: ReactElement): Promise<(next: ReactElement) => void> {
  const { rerender } = renderWithProviders(at(element));
  await act(async () => Promise.resolve());
  return (next) => {
    rerender(at(next));
  };
}
const text = (): string => document.body.textContent;
/** The words without the breaks that only a line needs. */
const plain = (words: string): string => words.replace(/[\u00a0\u202f]/g, ' ');
function must<T>(value: T | null): T {
  if (value === null) throw new Error('nothing there');
  return value;
}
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
  ...Object.entries(fixtures.still).map(
    ([name, vm]) => [`still ${name}`, <StillYoursSheet key={name} vm={vm} />] as const,
  ),
  ...Object.entries(fixtures.details).map(
    ([name, vm]) => [`details ${name}`, <DetailsSheet key={name} vm={vm} />] as const,
  ),
  ...Object.entries(fixtures.fresh).map(
    ([name, vm]) => [`fresh ${name}`, <FreshSheet key={name} vm={vm} />] as const,
  ),
  ...Object.entries(fixtures.over).flatMap(({ 0: name, 1: { card } }) =>
    card === null ? [] : [[`card ${name}`, <ChatsCardRow key={name} card={card} />] as const],
  ),
  ...Object.entries(fixtures.pages).flatMap(([name, vm]) =>
    vm.status === 'ready'
      ? [[`page ${name}`, <PlacesPage key={name} data={vm.data} stale={vm.stale} />] as const]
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
    expect(text()).toContain('Nobody but you and Dana Okafor can ever see this chat.');
    expect(text()).toContain('Not compared yet');
    press('sealed.compare');
    expect(onCompare).toHaveBeenCalledTimes(1);
  });

  it('compares with nobody in the details of a group', async () => {
    await draw(<DetailsSheet vm={fixtures.details.group} />);
    expect(text()).toContain('Nobody but you and your group can ever see this chat.');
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

describe('starting over', () => {
  it('asks one question, and puts staying first', async () => {
    const onFresh = vi.fn();
    const onClose = vi.fn();
    await draw(<FreshSheet vm={{ ...fixtures.fresh.asked, onFresh, onClose }} />);
    expect(text()).toContain('Start over without your old chats?');
    expect(screen.getByTestId('sealed.fresh-back').textContent).toBe('Cancel');
    expect(screen.getByTestId('sealed.fresh').textContent).toBe('Start over');
    const follows = screen
      .getByTestId('sealed.fresh-back')
      .compareDocumentPosition(screen.getByTestId('sealed.fresh'));
    expect(follows & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    press('sealed.fresh-back');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onFresh).not.toHaveBeenCalled();
  });
});

type PageName = keyof typeof fixtures.pages;
type Data = Parameters<typeof PlacesPage>[0]['data'];

function pageOf(name: PageName, more: Partial<Data> = {}): ReactElement {
  const page = fixtures.pages[name];
  if (page.status !== 'ready') throw new Error('not a page');
  return <PlacesPage data={{ ...page.data, ...more }} stale={page.stale} />;
}
function dataOf(name: PageName): Data {
  const page = fixtures.pages[name];
  if (page.status !== 'ready') throw new Error('not a page');
  return page.data;
}
const rows = (): string[] =>
  screen.getAllByTestId('sealed.place').map((row) => plain(row.textContent));
const isOff = (id: string): boolean =>
  screen.getAllByTestId(id).every((button) => button.getAttribute('aria-disabled') === 'true');

describe('PlacesPage', () => {
  it('names this place first, and offers to take off every other', async () => {
    const onAskRemove = vi.fn();
    await draw(pageOf('places', { onAskRemove }));
    expect(rows()).toEqual([
      expect.stringMatching(/^This browser.*Used today$/),
      expect.stringMatching(/^iPhone.*Last used Nov 2.*Remove$/),
    ]);
    const button = screen.getByTestId('sealed.remove');
    expect(button.getAttribute('aria-label')).toBe('Remove iPhone');
    fireEvent.click(button);
    expect(onAskRemove).toHaveBeenCalledWith('a-phone');
  });

  it('says when a place that nobody has seen since was added, and that one is on its way out', async () => {
    await draw(pageOf('placesFive'));
    expect(rows()[1]).toMatch(/^Android.*Added Dec 20, 2025.*Remove$/);
    expect(rows()[4]).toMatch(/^Browser.*Being removed$/);
  });

  it('lists the passkeys with their day, and leads to where they are changed', async () => {
    await draw(pageOf('placesFive'));
    const passkeys = screen.getAllByTestId('sealed.passkey');
    expect(passkeys.map((row) => plain(row.textContent))).toEqual([
      expect.stringContaining('Added Dec 20, 2025'),
      expect.stringContaining('Added May 3'),
    ]);
    expect(passkeys[0]?.getAttribute('href')).toBe('/settings/account');
    cleanup();
    await draw(pageOf('placesOne'));
    expect(text()).not.toContain('Passkey');
  });

  it('offers the camera only where there is one', async () => {
    const onScan = vi.fn();
    await draw(pageOf('placesPhone', { onScan }));
    press('sealed.add');
    expect(onScan).toHaveBeenCalledTimes(1);
    cleanup();
    await draw(pageOf('places'));
    expect(screen.queryByTestId('sealed.add')).toBeNull();
  });

  it('waits after somebody came back elsewhere, and still lets this place go', async () => {
    const [onAskRemove, onScan, onAskLeave] = [vi.fn(), vi.fn(), vi.fn()];
    await draw(pageOf('placesWaiting', { onAskRemove, onScan, onAskLeave }));
    expect(plain(text())).toMatch(/You can change this again at \d{1,2}:42 [AP]M\./);
    expect(isOff('sealed.remove')).toBe(true);
    expect(isOff('sealed.add')).toBe(true);
    press('sealed.remove');
    press('sealed.add');
    expect(onAskRemove).not.toHaveBeenCalled();
    expect(onScan).not.toHaveBeenCalled();
    press('sealed.leave');
    expect(onAskLeave).toHaveBeenCalledTimes(1);
  });

  it('asks whether a passkey goes too, and takes no as the answer nobody gave', async () => {
    const onConfirm = vi.fn();
    const removing = { ...must(dataOf('placesRemovingPasskey').removing), onConfirm };
    await draw(pageOf('placesRemovingPasskey', { removing }));
    expect(text()).toContain('Remove iPhone?');
    const box = screen.getByRole('checkbox', { name: 'Also remove the passkey from May 3' });
    expect(box.getAttribute('aria-checked')).toBe('false');
    press('sealed.remove-confirm');
    fireEvent.click(box);
    press('sealed.remove-confirm');
    fireEvent.click(box);
    press('sealed.remove-confirm');
    expect(onConfirm.mock.calls).toEqual([[[]], [['a-passkey']], [[]]]);
  });

  it('says in the question that the passkey that was touched is none of them', async () => {
    const removing = must(dataOf('placesRemovingPasskey').removing);
    await draw(pageOf('placesRemovingPasskey', { removing: { ...removing, state: 'cannotThis' } }));
    expect(screen.getByTestId('unlock.no-secret').textContent).toContain('Try another one.');
    expect(screen.getByTestId('sealed.remove-confirm')).toBeTruthy();
  });

  it('forgets what was chosen once the question is closed', () => {
    const onConfirm = vi.fn();
    const removing = { ...must(dataOf('placesRemovingPasskey').removing), onConfirm };
    const view = renderWithProviders(at(pageOf('places', { removing })));
    fireEvent.click(screen.getByRole('checkbox'));
    view.rerender(at(pageOf('places', { removing: null })));
    view.rerender(at(pageOf('places', { removing: { ...removing } })));
    press('sealed.remove-confirm');
    expect(onConfirm).toHaveBeenCalledWith([]);
  });

  it('takes off at once what waits for the hour, and nothing else meanwhile', async () => {
    const onRemoveNow = vi.fn();
    await draw(pageOf('placesLeavingNow', { onRemoveNow }));
    expect(isOff('sealed.remove')).toBe(true);
    const buttons = screen.getAllByTestId('sealed.remove-now');
    expect(buttons.map((button) => button.textContent)).toEqual(['Remove now', 'Remove now']);
    for (const button of buttons) fireEvent.click(button);
    const { places, passkeys } = dataOf('placesLeavingNow');
    expect(onRemoveNow.mock.calls).toEqual([[places[1]?.id], [passkeys[1]?.id]]);
  });

  it('asks before the chats leave this place', async () => {
    const [onConfirm, onKeep] = [vi.fn(), vi.fn()];
    const leaving = { ...must(dataOf('placesLeaving').leaving), onConfirm, onKeep };
    await draw(pageOf('placesLeaving', { leaving }));
    expect(text()).toContain('Remove private chats from this browser?');
    expect(screen.queryByTestId('sealed.keep-dialog')).toBeNull();
    press('sealed.leave-confirm');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    cleanup();
    await draw(pageOf('placesLeavingUnkept', { leaving }));
    expect(text()).toContain("Don't lose your chats");
    expect(text()).toContain("They can't be brought back.");
    press('sealed.keep-chats');
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('says that a text still waits to be sent in each of the questions that take it along', async () => {
    const unsent = "A message hasn't been sent yet.";
    await draw(pageOf('placesLeavingUnkept', {}));
    expect(text()).not.toContain(unsent);
    cleanup();
    await draw(pageOf('placesLeavingUnsent', {}));
    expect(screen.getByTestId('sealed.keep-dialog').textContent).toContain(unsent);
    cleanup();
    for (const [name, dialog] of [
      ['placesLeavingLost', 'sealed.leave-dialog'],
      ['placesLeavingHere', 'sealed.here-dialog'],
    ] as const) {
      const leaving = { ...must(dataOf(name).leaving), hasUnsent: true };
      await draw(pageOf(name, { leaving }));
      expect(screen.getByTestId(dialog).textContent).toContain(unsent);
      cleanup();
    }
  });

  it('says what is lost where nothing can keep the chats, and leaves two answers', async () => {
    const leaving = { ...must(dataOf('placesLeavingLost').leaving) };
    await draw(pageOf('placesLeavingLost', { leaving }));
    expect(screen.getByTestId('sealed.leave-dialog').textContent).toBe(
      "Remove private chats from this browser?They can't be brought back.CancelRemove",
    );
  });

  it('offers to take the chats off here alone where the list cannot be changed now', async () => {
    const onHere = vi.fn();
    const leaving = { ...must(dataOf('placesLeavingHere').leaving), onHere };
    await draw(pageOf('placesLeavingHere', { leaving }));
    expect(screen.getByTestId('sealed.here-dialog').textContent).toBe(
      "Remove private chats from this browser?We can't update your list of devices right now. You can still remove your chats here.CancelRemove here",
    );
    press('sealed.here-confirm');
    expect(onHere).toHaveBeenCalledTimes(1);
  });

  it('says that the newest messages would be lost before they go here alone', async () => {
    await draw(pageOf('placesLeavingHereBehind', {}));
    const said = screen.getByTestId('sealed.here-dialog').textContent;
    expect(said).toContain("Your newest messages can't be brought back.");
    expect(said).toContain('Remove here');
  });

  it('says that the newest messages would be lost', async () => {
    await draw(pageOf('placesLeavingBehind', {}));
    expect(screen.getByTestId('sealed.leave-dialog').textContent).toBe(
      "Remove private chats from this browser?Your newest messages can't be brought back.CancelRemove",
    );
  });

  it.each([
    ['placesLeavingFailed', 'sealed.leave-failed', 'sealed.leave-confirm'],
    ['placesLeavingUnkeptFailed', 'sealed.keep-failed', 'sealed.keep-leave'],
  ] as const)('%s says so, and can be pressed again', async (name, notice, again) => {
    const onConfirm = vi.fn();
    const leaving = { ...must(dataOf(name).leaving), onConfirm };
    await draw(pageOf(name, { leaving }));
    expect(screen.getByTestId(notice)).toBeTruthy();
    press(again);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('which of the others are still theirs', () => {
  const lines = (id: string): string[] =>
    screen.getAllByTestId(id).map((row) => plain(row.textContent));

  it('lists the others with one button each, and asks before one goes', async () => {
    const onAskRemove = vi.fn();
    await draw(<StillYoursSheet vm={{ ...fixtures.still.five, onAskRemove }} />);
    expect(text()).toContain('Are these still yours?');
    expect(lines('sealed.place')).toHaveLength(5);
    expect(lines('sealed.place')[1]).toMatch(/^iPhone.*Last used Nov 2.*Remove$/);
    expect(lines('sealed.passkey')).toEqual([
      expect.stringMatching(/^Passkey.*Added Dec 20, 2025.*Remove$/),
      expect.stringMatching(/^Passkey.*Added May 3 on an iPhone.*Remove$/),
    ]);
    expect(screen.queryByTestId('sealed.remove-dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove iPhone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove the passkey from May 3' }));
    expect(onAskRemove.mock.calls).toEqual([['a-phone'], ['a-passkey']]);
  });

  it('asks about the passkey of a place, and by its day about a passkey alone', async () => {
    await draw(<StillYoursSheet vm={fixtures.still.removing} />);
    expect(text()).toContain('Remove iPhone?');
    expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
    cleanup();
    await draw(<StillYoursSheet vm={fixtures.still.removingPasskey} />);
    expect(text()).toContain('Remove the passkey from May 3?');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('removes nothing by itself: done and escape are the same', async () => {
    const [onClose, onAskRemove] = [vi.fn(), vi.fn()];
    await draw(<StillYoursSheet vm={{ ...fixtures.still.one, onClose, onAskRemove }} />);
    expect(text()).toContain('Is this still yours?');
    press('sealed.still-done');
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onAskRemove).not.toHaveBeenCalled();
  });

  it('waits without a connection, and says the hour only as long as it lasts', async () => {
    const line = (): HTMLElement => screen.getByTestId('sealed.still-line');
    await draw(<StillYoursSheet vm={fixtures.still.five} />);
    expect(plain(line().textContent)).toBe('Only you can change this for the next hour.');
    expect(line().getAttribute('aria-hidden')).not.toBe('true');
    cleanup();
    await draw(<StillYoursSheet vm={fixtures.still.hourOver} />);
    expect(line().getAttribute('aria-hidden')).toBe('true');
    expect(isOff('sealed.remove')).toBe(false);
    cleanup();
    await draw(<StillYoursSheet vm={fixtures.still.offline} />);
    expect(line().textContent).toBe('No connection.');
    expect(line().getAttribute('aria-hidden')).not.toBe('true');
    expect(isOff('sealed.remove')).toBe(true);
    expect(isOff('sealed.still-done')).toBe(false);
  });
});

describe('a browser that asks for its chats', () => {
  it('is named with its login, and opens with the yes alone', async () => {
    const on = { onGo: vi.fn(), onNo: vi.fn(), onLogOut: vi.fn(), onClose: vi.fn() };
    const { onGo, onNo } = on;
    const card = must(fixtures.over.asks.card);
    await draw(<ChatsCardRow card={{ ...card, ...on }} />);
    expect(plain(text())).toMatch(/^Open your chats in Chrome on a Mac\?Logged in .* at .*YesNo$/u);
    press('sealed.card-no');
    expect(onNo).toHaveBeenCalledOnce();
    expect(onGo).not.toHaveBeenCalled();
    press('sealed.card-yes');
    expect(onGo).toHaveBeenCalledOnce();
    expect(on.onLogOut).not.toHaveBeenCalled();
  });

  it('offers after the no to log that one login out, or to leave it', async () => {
    const on = { onGo: vi.fn(), onNo: vi.fn(), onLogOut: vi.fn(), onClose: vi.fn() };
    const { onLogOut, onClose } = on;
    const redraw = await draw(<ChatsCardRow card={{ ...must(fixtures.over.asks.card), ...on }} />);
    screen.getByTestId('sealed.card-no').focus();
    redraw(<ChatsCardRow card={{ ...must(fixtures.over.asksRefused.card), ...on }} />);
    expect(plain(text())).toMatch(/^Chrome on a MacLogged in .* at .*Log outNot now$/u);
    // Who came by the keyboard stands on the answer that changes nothing.
    expect(document.activeElement).toBe(screen.getByTestId('sealed.card-not-now'));
    press('sealed.card-not-now');
    expect(onClose).toHaveBeenCalledOnce();
    expect(onLogOut).not.toHaveBeenCalled();
    press('sealed.card-log-out');
    expect(onLogOut).toHaveBeenCalledOnce();
    expect(on.onGo).not.toHaveBeenCalled();
  });

  it('is told apart where two logins ask for the same chats', async () => {
    await draw(<ChatsCardRow card={must(fixtures.over.asks.card)} />);
    expect(text()).not.toContain('Two logins');
    cleanup();
    await draw(<ChatsCardRow card={must(fixtures.over.asksTwice.card)} />);
    expect(plain(text())).toContain('Two logins ask for these chats. Say yes only to yours.');
  });
});

describe('a new place, on the others', () => {
  const cardOf = (
    name:
      | 'added'
      | 'addedPhone'
      | 'addedRemoving'
      | 'addedRemoved'
      | 'addedLeaving'
      | 'addedLeavingHour'
      | 'addedLeavingNow',
  ) => fixtures.over[name].card;

  it('asks once more before no takes anything away', async () => {
    const [onGo, onNo] = [vi.fn(), vi.fn()];
    const card = must(cardOf('added'));
    await draw(<ChatsCardRow card={{ ...card, onGo, onNo } as typeof card} />);
    expect(plain(text())).toContain('Your chats were opened in Chrome on a Mac. Was it you?');
    press('sealed.card-no');
    expect(onNo).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('sealed.remove-dialog')).toBeNull();
    press('sealed.card-yes');
    expect(onGo).toHaveBeenCalledTimes(1);
    cleanup();
    await draw(<ChatsCardRow card={must(cardOf('addedRemoving'))} />);
    expect(plain(text())).toContain('Remove Chrome on a Mac?');
  });

  it('says that it is being removed for as long as it is on the list', async () => {
    await draw(<ChatsCardRow card={must(cardOf('addedLeaving'))} />);
    expect(plain(text())).toContain('Chrome on a MacBeing removed');
    expect(text()).not.toContain('again at');
    cleanup();
    await draw(<ChatsCardRow card={must(cardOf('addedLeavingHour'))} />);
    expect(plain(text())).toMatch(/Being removed.*You can change this again at/u);
    expect(text()).not.toContain('was removed');
    expect(screen.queryByTestId('sealed.card-no')).toBeNull();
  });

  it('takes it off at once beside that, with one press', async () => {
    const onPress = vi.fn();
    const card = { ...must(cardOf('addedLeavingNow')), onNow: { isBusy: false, onPress } };
    await draw(<ChatsCardRow card={card} />);
    expect(plain(text())).toBe('Chrome on a MacBeing removedRemove now');
    press('sealed.card-now');
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('says on what it was opened, and that it is gone', async () => {
    await draw(<ChatsCardRow card={must(cardOf('addedPhone'))} />);
    expect(plain(text())).toContain('Your chats were opened on an iPhone. Was it you?');
    cleanup();
    const onClose = vi.fn();
    const card = must(cardOf('addedRemoved'));
    await draw(<ChatsCardRow card={{ ...card, onClose }} />);
    expect(plain(text())).toContain('Chrome on a Mac was removed.');
    expect(screen.queryByTestId('sealed.card-no')).toBeNull();
    press('sealed.card-close');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(Object.entries(fixtures.over))(
    '%s has no word that is for Settings',
    async (_n, over) => {
      if (over.card === null) return;
      await draw(<ChatsCardRow card={over.card} />);
      expect(text()).not.toMatch(SETTINGS_ONLY);
    },
  );
});

describe('the small parts', () => {
  const cards = Object.values(fixtures.over).flatMap(({ card }) =>
    card !== null && (card.kind === 'sync' || card.kind === 'chats') ? [card] : [],
  );

  it.each(cards)('the line $kind leads on and goes', async (card) => {
    const onGo = vi.fn();
    const onClose = vi.fn();
    await draw(<ChatsCardRow card={{ ...card, onGo, onClose }} />);
    const buttons = within(document.body).getAllByRole('button');
    for (const button of buttons) fireEvent.click(button);
    expect(onGo).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['replaced', "Your chats can't be updated right now.", 'Try again'],
    ['twoLists', 'Some people may not be able to write to you.', 'Open Account'],
    ['wasReplaced', 'Your private chats were started fresh.', 'Check'],
  ] as const)(
    'has what may help first for %s, and starting over under it',
    async (kind, line, go) => {
      const card = { isBusy: false, onGo: vi.fn(), onStartOver: vi.fn(), onClose: vi.fn() };
      await draw(<ChatsCardRow card={{ kind, ...card }} />);
      expect(text()).toContain(line);
      expect(text()).not.toMatch(/wrong with your account/);
      const names = within(document.body)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent);
      expect(names).toEqual([go, 'Close', 'Start over']);
      press('sealed.card-go');
      expect(card.onGo).toHaveBeenCalledOnce();
      expect(card.onStartOver).not.toHaveBeenCalled();
      press('unlock.start-over');
      expect(card.onStartOver).toHaveBeenCalledOnce();
      press('sealed.card-close');
      expect(card.onClose).toHaveBeenCalledOnce();
    },
  );

  it('has no starting over where that ends nothing', async () => {
    const card = { isBusy: false, onGo: vi.fn(), onStartOver: null, onClose: vi.fn() };
    await draw(<ChatsCardRow card={{ kind: 'wasReplaced', ...card }} />);
    expect(screen.queryByTestId('unlock.start-over')).toBeNull();
  });

  it('gives nothing up while the chats are asked for anew', async () => {
    const onStartOver = vi.fn();
    const asks = { onGo: vi.fn(), onStartOver, onClose: vi.fn() };
    await draw(<ChatsCardRow card={{ kind: 'replaced', isBusy: true, ...asks }} />);
    expect(screen.getByTestId('sealed.card-go').getAttribute('aria-busy')).toBe('true');
    press('unlock.start-over');
    expect(onStartOver).not.toHaveBeenCalled();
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

  it.each([
    ['signOut', 'Log out'],
    ['remove', 'Remove'],
  ] as const)('asks before %s, and does only what was pressed', async (before, leave) => {
    const [onClose, onKeep, onLeave] = [vi.fn(), vi.fn(), vi.fn()];
    await draw(<KeepChatsDialog open={true} {...{ before, onClose, onKeep, onLeave }} />);
    expect(text()).toContain("Don't lose your chats");
    expect(screen.getByTestId('sealed.keep-leave').textContent).toBe(leave);
    press('sealed.keep-chats');
    expect([onKeep, onLeave, onClose].map((call) => call.mock.calls.length)).toEqual([1, 0, 0]);
    press('sealed.keep-leave');
    expect([onKeep, onLeave, onClose].map((call) => call.mock.calls.length)).toEqual([1, 1, 0]);
  });

  it('offers to stay instead where no passkey keeps them here', async () => {
    const [onKeep, onLeave, onClose] = [vi.fn(), vi.fn(), vi.fn()];
    const asked = { open: true, before: 'signOut', onClose, onKeep, onLeave } as const;
    await draw(<KeepChatsDialog {...asked} cannot="cannotHere" />);
    expect(screen.getByRole('alert').textContent).toBe(
      "Passkeys don't work for private chats here. Try somewhere else.",
    );
    expect(screen.queryByTestId('sealed.keep-chats')).toBeNull();
    press('sealed.keep-cancel');
    expect([onKeep, onLeave, onClose].map((call) => call.mock.calls.length)).toEqual([0, 0, 1]);
  });

  it('says how far the file of an export is', async () => {
    await draw(<ExportBlock vm={fixtures.ownExports.making} />);
    expect(text()).toContain('Making the file, 40%');
  });
});

describe('the code of another place', () => {
  const scanOf = (name: PageName): Parameters<typeof ScanningSheet>[0]['vm'] =>
    must(dataOf(name).scan);

  it('asks for the place by its name before anything opens there', async () => {
    const [onConnect, onClose] = [vi.fn(), vi.fn()];
    await draw(<ScanningSheet vm={{ ...scanOf('scanQuestion'), onConnect, onClose }} />);
    expect(plain(text())).toContain('Open your chats in Chrome on a Mac?');
    press('sealed.connect');
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    press('sealed.connect-cancel');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says that it is done', async () => {
    await draw(<ScanningSheet vm={scanOf('scanDone')} />);
    expect(plain(text())).toContain('Your chats are open in Chrome on a Mac.');
    expect(screen.getByTestId('sealed.scan-done')).toBeTruthy();
  });

  it.each([
    ['scanCamera', 'Open Chats on your other device.'],
    ['scanOld', 'That code is too old. Scan the new one.'],
    ['scanOther', "That isn't a code for your chats."],
    ['scanFailed', "That didn't work. Scan it again."],
  ] as const)('%s keeps the camera and one line under it', async (name, line) => {
    await draw(<ScanningSheet vm={scanOf(name)} />);
    expect(screen.getByTestId('sealed.camera')).toBeTruthy();
    expect(plain(screen.getByTestId('sealed.scan-line').textContent)).toBe(line);
  });
});

describe('the camera', () => {
  const scanning = async (onCode: (text: string) => void): Promise<void> => {
    await draw(<ScanningSheet vm={{ ...must(dataOf('scanCamera').scan), onCode }} />);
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

  it('leads to the settings of the system without the leave, and reads once it is given', async () => {
    uploadFake.scriptCameraPermission('blocked');
    const heard = vi.spyOn(AppState, 'addEventListener');
    await scanning(vi.fn());
    expect(screen.queryByTestId('sealed.scan')).toBeNull();
    expect(plain(text())).toContain('Allow the camera to scan the code.');
    press('sealed.scan-settings');
    expect(linksFake.calls).toContainEqual({ op: 'openAppSettings' });
    uploadFake.scriptCameraPermission('granted');
    await act(async () => {
      for (const [, onChange] of heard.mock.calls) onChange('active');
      await Promise.resolve();
    });
    expect(screen.getByTestId('sealed.scan')).toBeTruthy();
  });

  it('never opens a camera in a browser', async () => {
    scanFake.setSupported(false);
    await scanning(vi.fn());
    expect(plain(text())).toContain("The camera can't be used right now.");
    expect(screen.queryByTestId('sealed.scan-settings')).toBeNull();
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
