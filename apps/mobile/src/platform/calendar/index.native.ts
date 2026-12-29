import * as Calendar from 'expo-calendar';
import { Linking, Platform, Share } from 'react-native';

import { fromExpoPermission } from '../shared';
import type { PermissionState } from '../shared';

import {
  addAndroid,
  finishAndroidRemovals,
  removeAndroid,
  runsWithAndroidDates,
} from './android-events';
import { answerOf, failed, startLimit, validate } from './device';
import { addIos } from './ios-events';
import { subscribeLinkFor } from './subscribe-link';
import type {
  CalendarAddOutcome,
  CalendarEventInput,
  CalendarModule,
  CalendarRemoveOutcome,
  CalendarRepeat,
  CalendarRunSigns,
} from './types';

// PM-calendar on iOS and Android (D-172), object API only (D-161). Events are all-day and carry no alarm.
// iOS writes into the default calendar with write-only access and stores nothing; Android keeps its own
// calendar and the ids of the events it made, so a changed date updates its event. Nothing is logged, and
// the feed link, which carries the calendar token, is never stored or kept.

let last: Promise<unknown> = Promise.resolve();

/**
 * One change of the calendar at a time: the next begins when the one before it has written its ids. A
 * phone that does not answer ends a change at its limit, so it holds back no other.
 */
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const turn = last.then(() => {
    startLimit();
    return change();
  });
  last = turn.catch(() => undefined);
  return turn;
}

/** iOS 17 and later have write-only access; iOS 16 has only full access. Android ignores the argument. */
function writeOnly(): boolean | undefined {
  if (Platform.OS !== 'ios') {
    return undefined;
  }
  return parseInt(Platform.Version, 10) >= 17; // a string such as '17.2' on iOS
}

async function getPermission(): Promise<PermissionState> {
  try {
    return fromExpoPermission(await Calendar.getCalendarPermissions(writeOnly()), false);
  } catch {
    return 'undetermined';
  }
}

async function requestPermission(): Promise<PermissionState> {
  try {
    // Android asks READ_CALENDAR and WRITE_CALENDAR in one request.
    return fromExpoPermission(await Calendar.requestCalendarPermissions(writeOnly()), false);
  } catch {
    return getPermission();
  }
}

async function addEvents(
  events: readonly CalendarEventInput[],
  ownCalendarName: string,
  repeat?: CalendarRepeat,
): Promise<CalendarAddOutcome> {
  const valid = validate(events);
  if (valid === null) {
    return failed('calendar.create_failed');
  }
  if (valid.length === 0) {
    return { kind: 'done', added: 0, updated: 0, unchanged: 0 };
  }
  let state: PermissionState;
  try {
    state = await answerOf(getPermission); // never prompts
  } catch {
    return failed('calendar.no_calendar');
  }
  if (state !== 'granted') {
    return { kind: 'denied', state };
  }
  return Platform.OS === 'ios' ? addIos(valid, repeat) : addAndroid(valid, ownCalendarName);
}

/**
 * Android: deletes this declaration's events; what cannot be deleted now is kept for later. iOS cannot,
 * and nothing can have been added there without access. Never rejects.
 */
async function removeDeclarationEvents(
  declarationId: string,
  signs: CalendarRunSigns,
): Promise<CalendarRemoveOutcome> {
  if (Platform.OS !== 'android') {
    return (await getPermission()) === 'granted' ? 'stays' : 'unsupported';
  }
  try {
    return await inTurn(() => removeAndroid(declarationId, signs));
  } catch {
    return 'left';
  }
}

async function finishRemovals(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  try {
    await inTurn(finishAndroidRemovals);
  } catch {
    // dropped: the next opening of the app tries again
  }
}

async function runsWithDates(): Promise<readonly string[]> {
  if (Platform.OS !== 'android') {
    return [];
  }
  try {
    return await inTurn(runsWithAndroidDates);
  } catch {
    return [];
  }
}

async function openSubscribeLink(link: string): Promise<'opened' | 'copied' | 'shared' | 'failed'> {
  // links.openExternal is not used: a webcal: link is not https, and the feed link must not open in a browser tab.
  try {
    if (link.startsWith('webcal://')) {
      await Linking.openURL(link);
      return 'opened';
    }
    if (link.startsWith('https://') && Platform.OS === 'android') {
      await Share.share({ message: link });
      return 'shared';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

export const calendar: CalendarModule = {
  oneTapSupported: true,
  updatesSupported: Platform.OS === 'android',
  getPermission,
  requestPermission,
  addEvents: (events, ownCalendarName, repeat) =>
    inTurn(() => addEvents(events, ownCalendarName, repeat)),
  removeDeclarationEvents,
  finishRemovals,
  runsWithDates,
  downloadDeclarationFile: () => 'unsupported',
  subscribeLink: (feed) => subscribeLinkFor(Platform.OS === 'ios' ? 'ios' : 'android', feed, null),
  openSubscribeLink,
};

export type * from './types';
