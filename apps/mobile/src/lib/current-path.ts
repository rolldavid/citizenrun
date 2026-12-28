// The page the app is on. A module of its own with no import, so the design system can read it without the router.
let trackedPath = '/';

export function trackCurrentPath(path: string): void {
  trackedPath = path;
}

export function currentPath(): string {
  return trackedPath;
}
