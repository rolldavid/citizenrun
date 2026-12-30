/** The path the browser opened this page at, before the router has read it. */
export const openedPath = (): string | null => window.location.pathname;

/** Whether the server wrote this page for somebody who is signed in. */
export const isOpenedForAccount = (): boolean =>
  document.getElementById('os-viewer')?.getAttribute('content') === 'account';
