import { encodeQr } from '@citizenrun/shared/qr';

import { noop } from '@/lib/view-models/__fixtures__/common';

import type { LockedChats, StartOver } from './unlock.types';

// Every state of the locked private chats, with a code that leads nowhere.

const START_OVER: StartOver = {
  onAsk: noop,
  isAsking: false,
  isBusy: false,
  onCancel: noop,
  onConfirm: noop,
};
const LOCKED: LockedChats = {
  state: 'resting',
  onOpen: noop,
  scan: null,
  startOver: START_OVER,
};

export const lockedChats: LockedChats = LOCKED;
export const lockedPlain: LockedChats = { ...LOCKED, startOver: null };
export const lockedCode: LockedChats = {
  ...LOCKED,
  scan: { code: encodeQr(`example:${'a-code-that-opens-nothing-'.repeat(5)}`) },
};
export const lockedCodeMaking: LockedChats = { ...LOCKED, scan: { code: null } };
export const lockedBusy: LockedChats = { ...LOCKED, state: 'busy' };
export const lockedFailed: LockedChats = { ...LOCKED, state: 'failed' };
/** They are in this browser, and no passkey opens them. */
export const lockedHere: LockedChats = {
  ...{ ...LOCKED, onOpen: null },
  closed: { until: '2026-12-16T17:42:00.000Z', isOver: false },
};
export const lockedHereLast: LockedChats = {
  ...lockedHere,
  closed: { until: '2026-11-16T22:42:00.000Z', isOver: false },
};
export const lockedHereOpened: LockedChats = {
  ...lockedHere,
  closed: { until: null, isOver: false },
};
export const lockedHereOver: LockedChats = { ...lockedHere, closed: { until: null, isOver: true } };
export const lockedPaused: LockedChats = { ...LOCKED, state: 'paused', startOver: null };
export const lockedCannotThis: LockedChats = { ...LOCKED, state: 'cannotThis' };
export const lockedCannotHere: LockedChats = { ...LOCKED, state: 'cannotHere' };
export const lockedOpening: LockedChats = { ...LOCKED, state: 'opening' };
export const lockedAsked: LockedChats = { ...LOCKED, onNotNow: noop };
export const lockedFirst: LockedChats = { ...LOCKED, isFirst: true, startOver: null };
export const lockedStartsOver: LockedChats = {
  ...LOCKED,
  startOver: { ...START_OVER, startsAt: '2026-11-16T17:42:00.000Z' },
};
export const lockedStartOver: LockedChats = {
  ...LOCKED,
  startOver: { ...START_OVER, isAsking: true },
};
export const lockedStartingOver: LockedChats = {
  ...LOCKED,
  startOver: { ...START_OVER, isAsking: true, isBusy: true },
};
