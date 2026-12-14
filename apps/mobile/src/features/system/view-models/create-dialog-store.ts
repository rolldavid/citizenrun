import { useSyncExternalStore } from 'react';

// SCR-create's dialog at medium and expanded (PC6B-10). One boolean: the post feature is never imported here.
let open = false;
const listeners = new Set<() => void>();

function setOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

export function openCreateDialog(): void {
  setOpen(true);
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

/** Closes the dialog. Called by tests. */
export function resetCreateDialog(): void {
  setOpen(false);
}
