import { focusManager, onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void): () => void {
  return focusManager.subscribe(() => {
    listener();
  });
}

function isFocused(): boolean {
  return focusManager.isFocused();
}

/** Whether the app is in the foreground, as TanStack's focus manager reports it. */
export function useAppFocused(): boolean {
  return useSyncExternalStore(subscribe, isFocused, isFocused);
}

/** TanStack's onlineManager state at this moment. */
export function isAppOnline(): boolean {
  return onlineManager.isOnline();
}
