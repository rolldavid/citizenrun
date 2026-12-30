// Which builds of the app have Chats. An older one has no screen for a room, so it is sent no push and
// no notice that would lead there.

/** The first version with Chats on each platform; null where none is released. */
export const CHATS_CLIENT_MIN: Readonly<Record<'ios' | 'android' | 'web', string | null>> = {
  ios: '1.1.0',
  android: '1.1.0',
  web: '1.1.0',
};

/** `1.4.0` as numbers; null for anything else. */
function numbersOf(version: string): readonly number[] | null {
  return /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version) ? version.split('.').map(Number) : null;
}

/** True when that build has Chats. One that never told its version is an older one. */
export function clientHasChats(
  platform: 'ios' | 'android' | 'web',
  version: string | null,
  first: Readonly<Record<'ios' | 'android' | 'web', string | null>> = CHATS_CLIENT_MIN,
): boolean {
  const from = first[platform];
  const own = version === null ? null : numbersOf(version);
  const least = from === null ? null : numbersOf(from);
  if (own === null || least === null) {
    return false;
  }
  for (const [part, value] of own.entries()) {
    const other = least[part] ?? 0;
    if (value !== other) {
      return value > other;
    }
  }
  return true;
}
