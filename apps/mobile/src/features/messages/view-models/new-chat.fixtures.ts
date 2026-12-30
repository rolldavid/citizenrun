import type { UserSummary } from '@citizenrun/shared';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import { userEntryFor } from './inbox.build';
import type { NewChatViewModel } from './new-chat.types';

// Invented people for New chat. No real person appears.

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(4600 + n).padStart(12, '0')}`;
}

function person(n: number, handle: string, name: string | null): UserSummary {
  return fixtureUser({ id: fixtureId(n), handle, name, avatar: null });
}

const DANA = userEntryFor(person(1, 'dana.okafor', 'Dana Okafor'));
const CAROL = userEntryFor(person(2, 'carol.wynn', 'Carol Wynn'));
const JO = userEntryFor(person(3, 'test_jo', 'Jo Fixture'));
const RIVER = userEntryFor(person(4, 'test_river', null));
const LONG = userEntryFor(person(5, 'test_longname', LONG_TEXT.personName));
const RECENT = [DANA, CAROL, JO, RIVER, LONG] as const;

const noop = (): void => undefined;

const FIRST: NewChatViewModel = {
  open: true,
  step: 'choice',
  sharing: false,
  dmsOpen: { enabled: true, message: null },
  roomsOpen: true,
  people: { text: '', recent: RECENT, results: [], status: 'idle', onQueryChange: noop },
  chosen: { entries: [], refused: [], isFull: false, onToggle: noop, onDropRefused: noop },
  name: '',
  nameError: null,
  creating: false,
  onDirect: noop,
  onGroup: noop,
  onExplore: noop,
  onPick: noop,
  onNext: noop,
  onName: noop,
  onCreate: noop,
  onBack: null,
  onClose: noop,
  toast: null,
};

const DIRECT: NewChatViewModel = { ...FIRST, step: 'direct', onBack: noop };
const PEOPLE: NewChatViewModel = { ...DIRECT, step: 'people' };
const CHOSEN: NewChatViewModel = {
  ...PEOPLE,
  chosen: { ...FIRST.chosen, entries: [DANA, JO] },
};
const NAME: NewChatViewModel = { ...CHOSEN, step: 'name', name: 'Neighbors for Cedar Bend' };

export const newChat = FIRST;
/** Only a direct message can begin, and that is paused too. */
export const newChatNothing: NewChatViewModel = {
  ...FIRST,
  roomsOpen: false,
  dmsOpen: { enabled: false, message: null },
};
/** While groups and discussions let nobody in, New chat opens at the people at once. */
export const newChatAlone: NewChatViewModel = { ...DIRECT, roomsOpen: false, onBack: null };
export const newChatPaused: NewChatViewModel = {
  ...FIRST,
  dmsOpen: { enabled: false, message: null },
};
export const newChatDirect = DIRECT;
export const newChatFound: NewChatViewModel = {
  ...DIRECT,
  people: { ...FIRST.people, text: 'ca', results: [CAROL], status: 'ready' },
};
export const newChatSearching: NewChatViewModel = {
  ...DIRECT,
  people: { ...FIRST.people, text: 'ca', status: 'loading' },
};
export const newChatNobody: NewChatViewModel = {
  ...DIRECT,
  people: { ...FIRST.people, text: 'zz', status: 'empty' },
};
export const newChatSharing: NewChatViewModel = { ...DIRECT, sharing: true, onBack: null };
export const newChatPeople = PEOPLE;
export const newChatChosen = CHOSEN;
export const newChatRefused: NewChatViewModel = {
  ...CHOSEN,
  chosen: { ...CHOSEN.chosen, refused: [JO.user.id] },
};
export const newChatFull: NewChatViewModel = {
  ...CHOSEN,
  chosen: { ...CHOSEN.chosen, isFull: true },
};
export const newChatGroupFull: NewChatViewModel = {
  ...CHOSEN,
  chosen: { ...CHOSEN.chosen, isFull: true, groupIsFull: true },
};
export const newChatName = NAME;
export const newChatNameRefused: NewChatViewModel = { ...NAME, name: '  ', nameError: 'required' };
export const newChatCreating: NewChatViewModel = { ...NAME, creating: true };
