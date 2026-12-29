import type { PermissionState } from '@/platform/shared';
import type {
  CalendarAddOutcome,
  CalendarEventKind,
  CalendarModule,
  CalendarRemoveOutcome,
  CalendarRepeat,
} from '@/platform/calendar/types';

type SubscribeOutcome = Awaited<ReturnType<CalendarModule['openSubscribeLink']>>;
type CalendarCapabilities = { oneTapSupported: boolean; updatesSupported: boolean };

/**
 * addEvents records each event's declaration id, kind and date (no title, notes or URL); openSubscribeLink
 * records the scheme only, because the link carries the calendar token.
 */
export type CalendarFakeCall =
  | { op: 'requestPermission' }
  | {
      op: 'addEvents';
      events: readonly { declarationId: string; kind: CalendarEventKind; date: string }[];
      repeat?: CalendarRepeat;
    }
  | { op: 'removeDeclarationEvents'; declarationId: string }
  | { op: 'finishRemovals' }
  | { op: 'downloadDeclarationFile'; declarationId: string }
  | { op: 'openSubscribeLink'; scheme: 'webcal' | 'https' };

const DEFAULT_CAPABILITIES: CalendarCapabilities = {
  oneTapSupported: true,
  updatesSupported: false,
};

const calls: CalendarFakeCall[] = [];
const state: {
  capabilities: CalendarCapabilities;
  permission: PermissionState;
  requestAnswer: PermissionState;
  addOutcome: CalendarAddOutcome | null;
  removeOutcome: CalendarRemoveOutcome;
  runsWithDates: readonly string[];
  subscribeOutcome: SubscribeOutcome;
} = {
  capabilities: { ...DEFAULT_CAPABILITIES },
  permission: 'granted',
  requestAnswer: 'granted',
  addOutcome: null,
  removeOutcome: 'removed',
  runsWithDates: [],
  subscribeOutcome: 'opened',
};

export const calendar: CalendarModule = {
  get oneTapSupported() {
    return state.capabilities.oneTapSupported;
  },
  get updatesSupported() {
    return state.capabilities.updatesSupported;
  },
  getPermission: () => Promise.resolve(state.permission),
  requestPermission: () => {
    calls.push({ op: 'requestPermission' });
    state.permission = state.requestAnswer; // after the prompt, the state is its answer
    return Promise.resolve(state.requestAnswer);
  },
  addEvents: (events, _ownCalendarName, repeat) => {
    calls.push({
      op: 'addEvents',
      events: events.map(({ declarationId, kind, date }) => ({ declarationId, kind, date })),
      ...(repeat === undefined ? {} : { repeat }),
    });
    return Promise.resolve(
      state.addOutcome ?? { kind: 'done', added: events.length, updated: 0, unchanged: 0 },
    );
  },
  removeDeclarationEvents: (declarationId) => {
    calls.push({ op: 'removeDeclarationEvents', declarationId });
    return Promise.resolve(state.removeOutcome);
  },
  finishRemovals: () => {
    calls.push({ op: 'finishRemovals' });
    return Promise.resolve();
  },
  runsWithDates: () => Promise.resolve(state.runsWithDates),
  downloadDeclarationFile: (declarationId) => {
    calls.push({ op: 'downloadDeclarationFile', declarationId });
    return 'started';
  },
  subscribeLink: (feed) => (state.capabilities.oneTapSupported ? feed.webcalUrl : feed.url),
  openSubscribeLink: (link) => {
    calls.push({
      op: 'openSubscribeLink',
      scheme: link.startsWith('webcal:') ? 'webcal' : 'https',
    });
    return Promise.resolve(state.subscribeOutcome);
  },
};

function scriptAddEvents(outcome: CalendarAddOutcome): void {
  state.addOutcome = outcome;
}

function scriptOpenSubscribeLink(outcome: SubscribeOutcome): void {
  state.subscribeOutcome = outcome;
}

export const calendarFake = {
  calls: calls as readonly CalendarFakeCall[],
  /** The answer of getPermission (default granted). */
  scriptPermission: (permission: PermissionState): void => {
    state.permission = permission;
  },
  /** The answer of requestPermission (default granted); getPermission answers it afterwards. */
  scriptRequestPermission: (permission: PermissionState): void => {
    state.requestAnswer = permission;
  },
  /** The answer of addEvents; by default every event is added. */
  scriptAddEvents,
  /** The answer of removeDeclarationEvents (default removed). */
  scriptRemoveEvents: (outcome: CalendarRemoveOutcome): void => {
    state.removeOutcome = outcome;
  },
  /** The answer of runsWithDates (default none). */
  scriptRunsWithDates: (declarationIds: readonly string[]): void => {
    state.runsWithDates = declarationIds;
  },
  /** The answer of openSubscribeLink (default opened). */
  scriptOpenSubscribeLink,
  /** The earlier names of scriptAddEvents and scriptOpenSubscribeLink. */
  scriptAddOutcome: scriptAddEvents,
  scriptSubscribeOutcome: scriptOpenSubscribeLink,
  setCapabilities: (flags: Partial<CalendarCapabilities>): void => {
    state.capabilities = { ...state.capabilities, ...flags };
  },
  reset: (): void => {
    calls.length = 0;
    state.capabilities = { ...DEFAULT_CAPABILITIES };
    state.permission = 'granted';
    state.requestAnswer = 'granted';
    state.addOutcome = null;
    state.removeOutcome = 'removed';
    state.runsWithDates = [];
    state.subscribeOutcome = 'opened';
  },
};
