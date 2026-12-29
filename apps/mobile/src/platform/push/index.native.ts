import Constants from 'expo-constants';
import { getCalendars } from 'expo-localization';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import { fromExpoPermission } from '../shared';
import type { PermissionState, Unsubscribe } from '../shared';

import { parsePushData } from './push-data';
import type { Push, PushChannelId, PushData, PushRegistration } from './types';

// PM-push on iOS and Android (D-173, D-489, D-542). Nothing here logs; the token leaves only as a result.

const TOKEN_PATTERN = /^Expo(nent)?PushToken\[[^\]]{1,200}\]$/;
const TOKEN_MAX_LENGTH = 256;
const ZONE_MAX_LENGTH = 64;
const FALLBACK_ZONE = 'America/New_York';
const HANDLED_IDS_KEPT = 20;

/** The five channels every account has, in creation order, with their importance (PC6C-22). */
const CHANNELS: readonly { id: PushChannelId; importance: AndroidImportance }[] = [
  { id: 'social', importance: AndroidImportance.DEFAULT },
  { id: 'messages', importance: AndroidImportance.HIGH },
  { id: 'civic', importance: AndroidImportance.DEFAULT },
  { id: 'deadlines', importance: AndroidImportance.HIGH },
  { id: 'account', importance: AndroidImportance.DEFAULT },
];

let initPromise: Promise<void> | null = null;
let initialized = false;
const listeners = new Set<(data: PushData) => void>();
let launchTaken = false;
/** The identifiers of the last responses already delivered, oldest first. */
const handledIds: string[] = [];

// PM-push-open-thread: read when each notification arrives, so a filter set after initialize applies to the next one.
let foregroundFilter: (data: Readonly<Record<string, unknown>>) => boolean = () => true;

const NOT_CONFIGURED: PushRegistration = { kind: 'failed', code: 'push.not_configured' };
const TOKEN_FAILED: PushRegistration = { kind: 'failed', code: 'push.token_failed' };

/** True once the identifier is remembered as delivered; false when it already was. */
function markHandled(id: string): boolean {
  if (handledIds.includes(id)) {
    return false;
  }
  handledIds.push(id);
  if (handledIds.length > HANDLED_IDS_KEPT) {
    handledIds.shift();
  }
  return true;
}

function deliverResponse(response: Notifications.NotificationResponse): void {
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
    return;
  }
  if (!markHandled(response.notification.request.identifier)) {
    return;
  }
  const data = parsePushData(response.notification.request.content.data);
  if (data === null) {
    return;
  }
  for (const listener of [...listeners]) {
    try {
      listener(data);
    } catch {
      // A listener's failure never stops the others.
    }
  }
}

async function createChannels(
  channelNames: Readonly<Record<PushChannelId, string>>,
): Promise<void> {
  for (const { id, importance } of CHANNELS) {
    try {
      await Notifications.setNotificationChannelAsync(id, { name: channelNames[id], importance });
    } catch {
      // A missing channel falls into the system default.
    }
  }
}

function permissionOf(res: Notifications.NotificationPermissionsStatus): PermissionState {
  if (res.ios?.status === IosAuthorizationStatus.PROVISIONAL) {
    return 'granted';
  }
  return fromExpoPermission(res, false);
}

async function getPermission(): Promise<PermissionState> {
  try {
    return permissionOf(await Notifications.getPermissionsAsync());
  } catch {
    return 'undetermined';
  }
}

function isGranted(state: PermissionState): boolean {
  return state === 'granted' || state === 'limited';
}

/** The EAS project id from the build's `extra.eas`, or null while it is unset. */
function projectId(): string | null {
  const extra: unknown = Constants.expoConfig?.extra;
  if (typeof extra !== 'object' || extra === null) {
    return null;
  }
  const eas: unknown = Reflect.get(extra, 'eas');
  if (typeof eas !== 'object' || eas === null) {
    return null;
  }
  const id: unknown = Reflect.get(eas, 'projectId');
  return typeof id === 'string' && id !== '' ? id : null;
}

function validToken(value: unknown): string | null {
  return typeof value === 'string' && value.length <= TOKEN_MAX_LENGTH && TOKEN_PATTERN.test(value)
    ? value
    : null;
}

/** The library's token, validated, or null on any error. */
async function readToken(id: string): Promise<string | null> {
  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    return validToken(data);
  } catch {
    return null;
  }
}

function validZone(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || value.length > ZONE_MAX_LENGTH) {
    return null;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

function localizationZone(): unknown {
  try {
    return getCalendars().at(0)?.timeZone;
  } catch {
    return null;
  }
}

function intlZone(): unknown {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function deviceTimezone(): string {
  return validZone(localizationZone()) ?? validZone(intlZone()) ?? FALLBACK_ZONE;
}

export const push: Push = {
  supported: true,

  initialize: (channelNames) => {
    initPromise ??= (async () => {
      Notifications.setNotificationHandler({
        handleNotification: (n) => {
          const data = n.request.content.data ?? {};
          let show: boolean;
          try {
            show = foregroundFilter(data);
          } catch {
            show = true; // a failing filter never hides a notification
          }
          return Promise.resolve({
            shouldShowBanner: show,
            shouldShowList: show,
            shouldPlaySound: show,
            shouldSetBadge: false,
          });
        },
      });
      if (Platform.OS === 'android') {
        await createChannels(channelNames);
      }
      Notifications.addNotificationResponseReceivedListener(deliverResponse);
      initialized = true;
    })().catch(() => undefined);
    return initPromise;
  },

  getPermission,

  requestPermission: async () => {
    try {
      return permissionOf(
        await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: false, allowSound: true },
        }),
      );
    } catch {
      return getPermission();
    }
  },

  register: async () => {
    if (!initialized) {
      return { kind: 'failed', code: 'push.not_initialized' };
    }
    const state = await getPermission();
    if (!isGranted(state)) {
      return { kind: 'denied', state };
    }
    const id = projectId();
    if (id === null) {
      return NOT_CONFIGURED;
    }
    const token = await readToken(id);
    return token === null
      ? TOKEN_FAILED
      : { kind: 'registered', token, timezone: deviceTimezone() };
  },

  getToken: async () => {
    if (!isGranted(await getPermission())) {
      return null;
    }
    const id = projectId();
    return id === null ? null : readToken(id);
  },

  deviceTimezone,

  onOpen: (listener): Unsubscribe => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  takeLaunchData: () => {
    if (launchTaken) {
      return Promise.resolve(null);
    }
    launchTaken = true;
    try {
      const response = Notifications.getLastNotificationResponse();
      if (
        response === null ||
        response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER ||
        !markHandled(response.notification.request.identifier)
      ) {
        return Promise.resolve(null);
      }
      return Promise.resolve(parsePushData(response.notification.request.content.data));
    } catch {
      return Promise.resolve(null);
    }
  },

  setForegroundFilter: (filter) => {
    foregroundFilter = filter;
  },

  clearDelivered: async () => {
    try {
      await Notifications.dismissAllNotificationsAsync();
    } catch {
      // They stay; what they open asks for the person's own session.
    }
  },
};

export type * from './types';
