import { encodeQr } from '@citizenrun/shared/qr';

import { noop } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';

import type {
  AddViewModel,
  ChatSeal,
  ChatsSeal,
  DetailsViewModel,
  DevicesReady,
  OwnDevice,
  OwnExport,
  SyncViewModel,
} from '../sealed.types';

// Every state of private chats, with invented people, numbers and codes. `sealIn` and `sealOver` go
// into the fixtures of the chats; the rest is the settings page's own.

const CODE = encodeQr(`example:${'a-code-that-links-nothing-'.repeat(5)}`);
const GROUPS = '31416 27183 16180 14142 17320 22360 26457 30000 33166 36055 41231 43588'.split(' ');

const DETAILS: DetailsViewModel = {
  open: true,
  step: 'details',
  isGroup: false,
  other: { name: 'Dana Okafor', handle: 'dana.okafor' },
  compared: { state: 'never' },
  inBrowser: false,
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
    inBrowser: true,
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

const ASKED = { kind: 'person', name: 'Dana Okafor' } as const;

export const reports = {
  person: { ...SEAL.report, target: ASKED },
  sending: { ...SEAL.report, target: ASKED, status: 'sending' },
  failed: { ...SEAL.report, target: ASKED, status: 'error' },
  group: { ...SEAL.report, target: { kind: 'group', name: 'Neighbors for Cedar Bend' } },
} satisfies Record<string, ChatSeal['report']>;

const SYNC: SyncViewModel = {
  open: true,
  step: { kind: 'code', code: CODE },
  problem: null,
  onPasskey: null,
  onNoOther: noop,
  onFresh: noop,
  onKeep: noop,
  onBack: noop,
  onClose: noop,
};

export const sync = {
  code: SYNC,
  codePasskey: { ...SYNC, onPasskey: noop },
  codeMaking: { ...SYNC, step: { kind: 'code', code: null } },
  refused: { ...SYNC, problem: 'refused' },
  broken: { ...SYNC, problem: 'broken' },
  connected: { ...SYNC, step: { kind: 'connected', keep: null } },
  connectedBrowser: { ...SYNC, step: { kind: 'connected', keep: 'session' } },
  fresh: { ...SYNC, step: { kind: 'fresh', busy: false, isHere: false } },
  freshBusy: { ...SYNC, step: { kind: 'fresh', busy: true, isHere: false } },
} satisfies Record<string, SyncViewModel>;

const ON_CARD = { onGo: noop, onClose: noop };

export const over = {
  sync: { arriving: false, card: { kind: 'sync', ...ON_CARD }, sync: null, toast: null },
  added: {
    arriving: false,
    card: {
      kind: 'added',
      device: { kind: 'named', name: 'Chrome on Mac' },
      ...ON_CARD,
    },
    sync: null,
    toast: null,
  },
  replaced: { arriving: false, card: { kind: 'replaced', ...ON_CARD }, sync: null, toast: null },
  recovery: { arriving: false, card: { kind: 'recovery', ...ON_CARD }, sync: null, toast: null },
  keep: {
    arriving: false,
    card: { kind: 'keep', onKeep: noop, onClose: noop },
    sync: null,
    toast: null,
  },
  arriving: { arriving: true, card: null, sync: null, toast: null },
} satisfies Record<string, ChatsSeal>;

/** The list of chats with the sheet of a new device over it. */
export function syncing(vm: SyncViewModel): ChatsSeal {
  return { ...over.sync, sync: vm };
}

const PHONE: OwnDevice = {
  id: 'this-phone',
  name: { kind: 'named', name: 'iPhone' },
  addedAt: '2026-05-03T10:00:00.000Z',
  seenAt: null,
  isThis: true,
  leaving: false,
};
const LAPTOP: OwnDevice = {
  id: 'a-browser',
  name: { kind: 'named', name: 'Chrome on Mac' },
  addedAt: '2026-05-04T10:00:00.000Z',
  seenAt: '2026-11-16T15:00:00.000Z',
  isThis: false,
  leaving: false,
};
const TABLET: OwnDevice = {
  id: 'a-tablet',
  name: { kind: 'apple' },
  addedAt: '2025-12-20T10:00:00.000Z',
  seenAt: '2026-11-02T15:00:00.000Z',
  isThis: false,
  leaving: false,
};
const PASSKEY: OwnDevice = {
  id: 'a-passkey',
  name: { kind: 'recovery' },
  addedAt: '2026-05-04T10:00:00.000Z',
  seenAt: null,
  isThis: false,
  leaving: false,
};

const ADD: AddViewModel = {
  open: true,
  step: { kind: 'camera', state: 'on' },
  problem: null,
  onConnect: noop,
  onClose: noop,
};

const DEVICES: DevicesReady = {
  devices: [PHONE, LAPTOP],
  isUnsure: false,
  recovery: 'off',
  removesFrom: null,
  keep: null,
  removing: null,
  add: null,
  toast: null,
  onAdd: noop,
  onProtect: noop,
  onKeep: noop,
  onAskRemove: noop,
  onRemove: noop,
  onKeepDevice: noop,
};

type Page = ViewState<DevicesReady>;

function page(fields: Partial<DevicesReady> = {}, stale = false): Page {
  return { status: 'ready', data: { ...DEVICES, ...fields }, refreshing: false, stale };
}
function adding(fields: Partial<AddViewModel>): Page {
  return page({ add: { ...ADD, ...fields } });
}

export const pages = {
  devicesTwo: page(),
  devicesOne: page({ devices: [PHONE] }),
  devicesReady: page({ devices: [PHONE, LAPTOP, PASSKEY], recovery: 'ready' }),
  devicesStaleRecovery: page({ devices: [PHONE, LAPTOP, PASSKEY], recovery: 'stale' }),
  devicesSaving: page({ recovery: 'saving' }),
  devicesNoRecovery: page({ recovery: 'unavailable' }),
  devicesBrowser: page({
    devices: [
      { ...LAPTOP, isThis: true },
      { ...PHONE, isThis: false, seenAt: '2026-11-16T09:00:00.000Z' },
    ],
    recovery: 'unavailable',
    keep: 'session',
  }),
  devicesFull: page({
    devices: [
      PHONE,
      LAPTOP,
      TABLET,
      { ...TABLET, id: 'an-android', name: { kind: 'android' }, seenAt: null },
      { ...LAPTOP, id: 'another-browser', name: { kind: 'web' }, leaving: true },
    ],
  }),
  devicesUnsure: page({ isUnsure: true }),
  devicesTooNew: page({ removesFrom: '2026-11-20T10:00:00.000Z' }),
  devicesRemoving: page({ removing: { device: LAPTOP, busy: false } }),
  devicesRemovingBusy: page({ removing: { device: LAPTOP, busy: true } }),
  addCamera: adding({}),
  addCameraAsking: adding({ step: { kind: 'camera', state: 'asking' } }),
  addNoCamera: adding({ step: { kind: 'camera', state: 'off' } }),
  addFound: adding({ step: { kind: 'found', device: { kind: 'web' }, busy: false } }),
  addFoundBusy: adding({ step: { kind: 'found', device: { kind: 'web' }, busy: true } }),
  addConnected: adding({ step: { kind: 'connected' } }),
  addRefused: adding({ problem: 'refused' }),
  addBroken: adding({ problem: 'broken' }),
  devicesLoading: { status: 'loading' },
  devicesError: { status: 'error', code: 'internal', onRetry: noop },
  devicesOffline: { status: 'offline', onRetry: noop },
  devicesStale: page({}, true),
} satisfies Record<string, Page>;

const EXPORT: OwnExport = { state: { kind: 'idle' }, onMake: noop, onSave: noop };

export const ownExports = {
  idle: EXPORT,
  making: { ...EXPORT, state: { kind: 'making', share: 0.4 } },
  ready: { ...EXPORT, state: { kind: 'ready' } },
  failed: { ...EXPORT, state: { kind: 'failed' } },
} satisfies Record<string, OwnExport>;
