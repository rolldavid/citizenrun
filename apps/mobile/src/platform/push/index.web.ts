import type { Push } from './types';

// PM-push on the web: no push (D-173); the web offers email deadline reminders instead.

const ZONE_MAX_LENGTH = 64;
const FALLBACK_ZONE = 'America/New_York';

function intlZone(): string | null {
  try {
    const value: unknown = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof value !== 'string' || value === '' || value.length > ZONE_MAX_LENGTH) {
      return null;
    }
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

export const push: Push = {
  supported: false,
  initialize: () => Promise.resolve(),
  getPermission: () => Promise.resolve('unsupported'),
  requestPermission: () => Promise.resolve('unsupported'),
  register: () => Promise.resolve({ kind: 'unsupported' }),
  getToken: () => Promise.resolve(null),
  deviceTimezone: () => intlZone() ?? FALLBACK_ZONE,
  onOpen: () => () => undefined,
  takeLaunchData: () => Promise.resolve(null),
  // PM-push-open-thread: nothing arrives in the foreground on the web
  setForegroundFilter: () => undefined,
  clearDelivered: () => Promise.resolve(),
};

export type * from './types';
