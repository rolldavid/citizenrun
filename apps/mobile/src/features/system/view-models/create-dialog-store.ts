import { useState, useSyncExternalStore } from 'react';

// SCR-create's dialog at medium and expanded (PC6B-10). One boolean: the post feature is never imported here.
let open = false;
// Raised by one at each press for Create, also while its dialog is open.
let presses = 0;
const pressListeners = new Set<() => void>();
const listeners = new Set<() => void>();

function tell(told: ReadonlySet<() => void>): void {
  for (const listener of [...told]) {
    listener();
  }
}

function setOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  tell(listeners);
}

/** Opens the dialog over the page that shows, or brings the open one to it. */
export function openCreateDialog(): void {
  presses += 1;
  setOpen(true);
  tell(pressListeners);
}

export function closeCreateDialog(): void {
  setOpen(false);
}

export function isCreateDialogOpen(): boolean {
  return open;
}

export function subscribeCreateDialog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCreateDialogOpen(): boolean {
  return useSyncExternalStore(subscribeCreateDialog, isCreateDialogOpen, isCreateDialogOpen);
}

function subscribePresses(listener: () => void): () => void {
  pressListeners.add(listener);
  return () => {
    pressListeners.delete(listener);
  };
}

function pressCount(): number {
  return presses;
}

/** The address that opens the dialog; the guard leaves it at once for the page under the dialog. */
const CREATE_PATH = '/create';

/**
 * Whether the open dialog waits behind a page that a link or a notification opened. It keeps what is
 * being made, and shows again on the page it was opened on and at the next press for Create.
 */
export function useCreateDialogBehind(path: string): boolean {
  const isOpen = useCreateDialogOpen();
  const press = useSyncExternalStore(subscribePresses, pressCount, pressCount);
  const [over, setOver] = useState({ press, path });
  const settles = over.press !== press || over.path === CREATE_PATH;
  if (settles && (over.press !== press || over.path !== path)) {
    setOver({ press, path });
  }
  return isOpen && !settles && over.path !== path;
}

/** Closes the dialog. Called by tests. */
export function resetCreateDialog(): void {
  setOpen(false);
}
