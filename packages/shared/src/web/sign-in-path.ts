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
