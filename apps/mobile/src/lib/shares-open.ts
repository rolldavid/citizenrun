import { useSyncExternalStore } from 'react';

// Whether sharing is open, for the pages that offer it. The account's answer says it, so it is closed
// until that has come, and for a visitor, whom no answer tells it: then every page keeps the controls
// it had before.

let account: boolean | null = null;
// The development screens draw every control either way, with no account to ask.
let shown: boolean | null = null;
const listeners = new Set<() => void>();

export function sharesOpen(): boolean {
  return shown ?? account ?? false;
}

/** Whether it has been said yet: before that a page can only keep the place of a control. */
export function sharesOpenSaid(): boolean {
  return (shown ?? account) !== null;
}

function change(next: { account?: boolean | null; shown?: boolean | null }): void {
  const before = sharesOpen();
  account = next.account === undefined ? account : next.account;
  shown = next.shown === undefined ? shown : next.shown;
  if (sharesOpen() !== before) for (const listener of [...listeners]) listener();
}

/** Takes what the account's answer says; null while a person with a session waits for it. */
export function setSharesOpen(open: boolean | null): void {
  change({ account: open });
}

/** Draws sharing open or closed whatever the account says, until it is given null. */
export function showSharesOpen(open: boolean | null): void {
  change({ shown: open });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the controls of the share window stand on the page. */
export function useSharesOpen(): boolean {
  return useSyncExternalStore(subscribe, sharesOpen, () => false);
}
