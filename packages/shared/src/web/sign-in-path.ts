// The way to sign in and back. The server writes it into the landing page's first view and the app
// draws the same link, so both read it from here.

/** A path inside the site as it is; the root for anything else (rule N1). */
export function safeInternalPath(path: string | null): string {
  if (path === null || !path.startsWith('/')) {
    return '/';
  }
  const second = path.charAt(1);
  return second === '/' || second === '\\' ? '/' : path;
}

/** The sign-in page's path, with where to go after it; the root needs no mention (rule N4). */
export function signInPath(path: string): `/${string}` {
  return path === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(path)}`;
}

/** The private place a visitor was sent to sign-in from. */
export type SignInPlace =
  | 'campaigns'
  | 'chats'
  | 'activity'
  | 'profile'
  | 'settings'
  /** The address of a discussion, of which nothing is known here. */
  | 'discussion';

const PLACES = [
  ['/chats/discussion', 'discussion'],
  ['/campaigns', 'campaigns'],
  ['/chats', 'chats'],
  ['/activity', 'activity'],
  ['/profile', 'profile'],
  ['/settings', 'settings'],
] as const satisfies readonly (readonly [string, SignInPlace])[];

/** The place an address belongs to, worked out from the address alone; null for any other. */
export function signInPlaceOf(next: string | null): SignInPlace | null {
  const page = next?.split(/[?#]/, 1)[0] ?? '';
  const place = PLACES.find(([path]) => page === path || page.startsWith(`${path}/`));
  return place?.[1] ?? null;
}
