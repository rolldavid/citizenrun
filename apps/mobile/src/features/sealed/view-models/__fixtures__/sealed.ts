import { encodeQr } from '@citizenrun/shared/qr';

import { noop } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';

import type {
  AskingBrowser,
  NewPlace,
  OwnPasskey,
  OwnPlace,
  PlacesReady,
  RemovingPlace,
  ScanViewModel,
  StillYours,
} from '../places.types';
import type { ChatSeal, ChatsSeal, DetailsViewModel, FreshStart, OwnExport } from '../sealed.types';

// Every state of private chats, with invented people, numbers and codes. `sealIn` and `over` go into
// the fixtures of the chats; the rest is the settings page's own.

const CODE = encodeQr(`example:${'a-code-that-links-nothing-'.repeat(5)}`);
const GROUPS = '31416 27183 16180 14142 17320 22360 26457 30000 33166 36055 41231 43588'.split(' ');

const DETAILS: DetailsViewModel = {
  open: true,
  step: 'details',
  isGroup: false,
  other: { name: 'Dana Okafor', handle: 'dana.okafor' },
  compared: { state: 'never' },
  numbers: null,
  differs: false,
  hasNewNumbers: false,
  onScan: null,
  onCompare: noop,
  onBlock: noop,
  onReport: noop,
  onMatch: noop,
  onNoMatch: noop,
  onBack: null,
  onClose: noop,
};
const COMPARE: DetailsViewModel = {
  ...DETAILS,
  step: 'compare',
  numbers: { you: GROUPS.slice(0, 6), other: GROUPS.slice(6), code: CODE },
  onBack: noop,
};

export const details = {
  never: DETAILS,
  same: {
    ...DETAILS,
    compared: { state: 'same', at: '2026-05-03T10:00:00.000Z' },
  },
  changed: { ...DETAILS, compared: { state: 'changed' } },
  group: { ...DETAILS, isGroup: true, other: null, compared: null, onBlock: null },
  compare: COMPARE,
  compareScan: { ...COMPARE, onScan: noop },
  comparing: { ...COMPARE, numbers: null },
  differs: { ...COMPARE, differs: true },
  newNumbers: { ...COMPARE, hasNewNumbers: true },
} satisfies Record<string, DetailsViewModel>;

const SEAL: ChatSeal = {
  notes: [],
  standing: {},
  shut: null,
  isRequest: null,
  asks: false,
  canDelete: true,
  removing: null,
  onDetails: noop,
  report: { target: null, status: 'idle', onConfirm: noop, onClose: noop },
  onReport: noop,
  details: null,
};

/** What a private chat adds, over fields a fixture names. */
export function sealIn(fields: Partial<ChatSeal> = {}): ChatSeal {
  return { ...SEAL, ...fields };
}

const REPORTED = { kind: 'person', name: 'Dana Okafor' } as const;

export const reports = {
  person: { ...SEAL.report, target: REPORTED },
  sending: { ...SEAL.report, target: REPORTED, status: 'sending' },
  failed: { ...SEAL.report, target: REPORTED, status: 'error' },
  group: { ...SEAL.report, target: { kind: 'group', name: 'Neighbors for Cedar Bend' } },
} satisfies Record<string, ChatSeal['report']>;

const FRESH: FreshStart = {
  open: true,
  isBusy: false,
  isHere: false,
  isBroken: false,
  onFresh: noop,
  onClose: noop,
};

export const fresh = {
  asked: FRESH,
  busy: { ...FRESH, isBusy: true },
  broken: { ...FRESH, isBroken: true },
  here: { ...FRESH, isHere: true },
} satisfies Record<string, FreshStart>;

const LAPTOP: OwnPlace = {
  id: 'a-browser',
  name: { kind: 'browser', name: 'Chrome on a Mac' },
  addedAt: '2026-05-04T10:00:00.000Z',
  usedAt: '2026-11-16T15:00:00.000Z',
  isThis: false,
  isLeaving: false,
};
const PHONE: OwnPlace = {
  id: 'a-phone',
  name: { kind: 'iphone' },
  addedAt: '2026-05-03T10:00:00.000Z',
  usedAt: '2026-11-02T15:00:00.000Z',
  isThis: false,
  isLeaving: false,
};
const OLD_PHONE: OwnPlace = {
  id: 'an-old-phone',
  name: { kind: 'android' },
  addedAt: '2025-12-20T10:00:00.000Z',
  usedAt: null,
  isThis: false,
  isLeaving: false,
};
const PASSKEY: OwnPasskey = {
  id: 'a-passkey',
  addedAt: '2026-05-03T10:00:00.000Z',
  place: PHONE.name,
  isLeaving: false,
};
const OLD_PASSKEY: OwnPasskey = {
  id: 'an-old-passkey',
  addedAt: '2025-12-20T10:00:00.000Z',
  place: null,
  isLeaving: false,
};

const REMOVING: RemovingPlace = {
  name: PHONE.name,
  passkeys: [],
  state: 'resting',
  onCancel: noop,
  onConfirm: noop,
};

const ON_CARD = { onGo: noop, onClose: noop };
const NEW: NewPlace = {
  place: LAPTOP.name,
  state: 'new',
  removing: null,
  onGo: noop,
  onNo: noop,
  onClose: noop,
};

function withNew(fields: Partial<NewPlace>): ChatsSeal {
  return { arriving: false, card: { kind: 'added', ...NEW, ...fields }, sync: null };
}

const withAsking = (fields: Partial<AskingBrowser> = {}): ChatsSeal => ({
  arriving: false,
  card: {
    ...{ kind: 'asks', place: LAPTOP.name, signedInAt: '2026-11-16T19:05:00.000Z' },
    ...{ asksToo: false, isRefused: false, isBusy: false, isFailed: false },
    ...{ ...ON_CARD, onNo: noop, onLogOut: noop, ...fields },
  },
  sync: null,
});

export const over = {
  asks: withAsking(),
  asksBusy: withAsking({ isBusy: true }),
  asksFailed: withAsking({ isFailed: true }),
  asksTwice: withAsking({ asksToo: true }),
  asksRefused: withAsking({ isRefused: true }),
  asksRefusedFailed: withAsking({ isRefused: true, isFailed: true }),
  sync: { arriving: false, card: { kind: 'sync', ...ON_CARD }, sync: null },
  added: withNew({}),
  addedPhone: withNew({ place: { kind: 'iphone' } }),
  addedRemoving: withNew({ removing: { ...REMOVING, name: NEW.place } }),
  addedRemoved: withNew({ state: 'removed' }),
  addedLeaving: withNew({ state: 'leaving' }),
  addedLeavingNow: withNew({
    state: 'leaving',
    waitsUntil: '2026-11-16T17:42:00.000Z',
    onNow: { isBusy: false, onPress: noop },
  }),
  addedLeavingHour: withNew({ state: 'leaving', waitsUntil: '2026-11-16T17:42:00.000Z' }),
  replaced: {
    arriving: false,
    card: { kind: 'replaced', isBusy: false, onStartOver: noop, ...ON_CARD },
    sync: null,
  },
  twoLists: {
    arriving: false,
    card: { kind: 'twoLists', isBusy: false, onStartOver: noop, ...ON_CARD },
    sync: null,
  },
  wasReplaced: {
    arriving: false,
    card: { kind: 'wasReplaced', isBusy: false, onStartOver: noop, ...ON_CARD },
    sync: null,
  },
  recovery: { arriving: false, card: { kind: 'chats', ...ON_CARD }, sync: null },
  startsOver: { arriving: false, card: null, startsAt: '2026-11-16T17:42:00.000Z', sync: null },
  missing: { arriving: false, missing: { onClose: noop }, card: null, sync: null },
  notBackedUp: { arriving: false, isNotBackedUp: true, card: null, sync: null },
  arriving: { arriving: true, card: null, sync: null },
} satisfies Record<string, ChatsSeal>;

/** The list of chats with the question before a fresh start over it. */
export function asking(vm: FreshStart): ChatsSeal {
  return { ...over.sync, sync: vm };
}

const SCAN: ScanViewModel = {
  open: true,
  step: { kind: 'camera', state: 'on', problem: null },
  onOpenSettings: noop,
  onConnect: noop,
  onClose: noop,
};
const ASKED = { kind: 'question', place: LAPTOP.name, isBusy: false } as const;

const THIS_BROWSER = { ...LAPTOP, isThis: true };
const THIS_PHONE = { ...PHONE, isThis: true };
const ELSEWHERE: OwnPlace = {
  ...LAPTOP,
  id: 'another-browser',
  name: { kind: 'browser', name: 'Safari on an iPad' },
};

const PLACES: PlacesReady = {
  places: [THIS_BROWSER, PHONE],
  passkeys: [PASSKEY],
  isUnsure: false,
  waitsUntil: null,
  removing: null,
  leaving: null,
  scan: null,
  onScan: null,
  onAskRemove: noop,
  onRemoveNow: noop,
  onAskLeave: noop,
};
const LEAVING = {
  state: 'resting',
  isBehind: false,
  hasUnsent: false,
  onCancel: noop,
  onKeep: noop,
  onConfirm: noop,
} as const;

type Page = ViewState<PlacesReady>;

function page(fields: Partial<PlacesReady> = {}, stale = false): Page {
  return { status: 'ready', data: { ...PLACES, ...fields }, refreshing: false, stale };
}
/** The page of a phone, which can scan a code. */
function onPhone(fields: Partial<PlacesReady> = {}): Page {
  return page({ places: [THIS_PHONE, LAPTOP], onScan: noop, ...fields });
}
function scanning(fields: Partial<ScanViewModel>): Page {
  return onPhone({ scan: { ...SCAN, ...fields } });
}
function camera(fields: Partial<Extract<ScanViewModel['step'], { kind: 'camera' }>>): Page {
  return scanning({ step: { kind: 'camera', state: 'on', problem: null, ...fields } });
}

export const pages = {
  places: page(),
  placesPhone: onPhone(),
  placesOne: page({ places: [THIS_BROWSER], passkeys: [] }),
  placesFive: onPhone({
    places: [
      THIS_PHONE,
      OLD_PHONE,
      LAPTOP,
      ELSEWHERE,
      {
        ...LAPTOP,
        id: 'a-nameless-browser',
        name: { kind: 'browser', name: null },
        isLeaving: true,
      },
    ],
    passkeys: [OLD_PASSKEY, PASSKEY],
  }),
  placesUnsure: page({ isUnsure: true }),
  placesWaiting: onPhone({ waitsUntil: '2026-11-16T17:42:00.000Z' }),
  placesLeavingNow: page({
    places: [THIS_BROWSER, { ...PHONE, isLeaving: true, now: 'resting' }, LAPTOP],
    passkeys: [PASSKEY, { ...OLD_PASSKEY, isLeaving: true, now: 'resting' }],
    waitsUntil: '2026-11-16T17:42:00.000Z',
  }),
  placesRemoving: page({ removing: REMOVING }),
  placesRemovingPasskey: page({ removing: { ...REMOVING, passkeys: [PASSKEY] } }),
  placesRemovingBusy: page({ removing: { ...REMOVING, passkeys: [PASSKEY], state: 'busy' } }),
  placesRemovingFailed: page({ removing: { ...REMOVING, passkeys: [PASSKEY], state: 'failed' } }),
  placesLeaving: page({ leaving: LEAVING }),
  placesLeavingFailed: page({ leaving: { ...LEAVING, state: 'failed' } }),
  placesLeavingHere: page({ leaving: { ...LEAVING, state: 'refused', onHere: noop } }),
  placesLeavingHereBehind: page({
    leaving: { ...LEAVING, state: 'refused', isBehind: true, onHere: noop },
  }),
  placesLeavingBehind: page({ leaving: { ...LEAVING, isBehind: true } }),
  placesLeavingUnkept: page({ passkeys: [], leaving: LEAVING }),
  placesLeavingUnsent: page({ passkeys: [], leaving: { ...LEAVING, hasUnsent: true } }),
  placesLeavingLost: page({ passkeys: [], leaving: { ...LEAVING, onKeep: null } }),
  placesLeavingUnkeptFailed: page({ passkeys: [], leaving: { ...LEAVING, state: 'failed' } }),
  scanCamera: camera({}),
  scanAsking: camera({ state: 'asking' }),
  scanBlocked: camera({ state: 'blocked' }),
  scanNoCamera: camera({ state: 'off' }),
  scanOld: camera({ problem: 'old' }),
  scanOther: camera({ problem: 'other' }),
  scanFailed: camera({ problem: 'failed' }),
  scanQuestion: scanning({ step: ASKED }),
  scanQuestionBusy: scanning({ step: { ...ASKED, isBusy: true } }),
  scanDone: scanning({ step: { kind: 'done', place: LAPTOP.name } }),
  placesLoading: { status: 'loading' },
  placesError: { status: 'error', code: 'internal', onRetry: noop },
  placesOffline: { status: 'offline', onRetry: noop },
  placesStale: page({}, true),
} satisfies Record<string, Page>;

const STILL: StillYours = {
  open: true,
  places: [PHONE],
  passkeys: [],
  isOnlyHere: true,
  isOffline: false,
  removing: null,
  onAskRemove: noop,
  onClose: noop,
};
const FIVE: StillYours = {
  ...STILL,
  places: [
    OLD_PHONE,
    PHONE,
    LAPTOP,
    ELSEWHERE,
    { ...LAPTOP, id: 'a-nameless-browser', name: { kind: 'browser', name: null } },
  ],
  passkeys: [OLD_PASSKEY, PASSKEY],
};
const TAKING_OFF = { ...REMOVING, passkeys: [PASSKEY] };

/** Which of the others are still theirs, over the chats that a passkey has just opened. */
export const still = {
  one: STILL,
  five: FIVE,
  removing: { ...FIVE, removing: TAKING_OFF },
  removingPasskey: {
    ...FIVE,
    removing: { ...REMOVING, name: { kind: 'passkey', addedAt: PASSKEY.addedAt } },
  },
  removingBusy: { ...FIVE, removing: { ...TAKING_OFF, state: 'busy' } },
  removingFailed: { ...FIVE, removing: { ...TAKING_OFF, state: 'failed' } },
  leaving: {
    ...FIVE,
    places: FIVE.places.map((place) => ({ ...place, isLeaving: place.id === PHONE.id })),
    passkeys: [OLD_PASSKEY, { ...PASSKEY, isLeaving: true }],
  },
  offline: { ...FIVE, isOffline: true },
  hourOver: { ...FIVE, isOnlyHere: false },
} satisfies Record<string, StillYours>;

const EXPORT: OwnExport = { state: { kind: 'idle' }, onMake: noop, onSave: noop };

export const ownExports = {
  idle: EXPORT,
  making: { ...EXPORT, state: { kind: 'making', share: 0.4 } },
  ready: { ...EXPORT, state: { kind: 'ready' } },
  failed: { ...EXPORT, state: { kind: 'failed' } },
} satisfies Record<string, OwnExport>;
