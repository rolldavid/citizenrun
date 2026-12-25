import { focusManager, onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void): () => void {
  return focusManager.subscribe(() => {
    listener();
  });
}

/** Whether the app is in the foreground at this moment. */
export function isAppFocused(): boolean {
  return focusManager.isFocused();
}

/** Whether the app is in the foreground, as TanStack's focus manager reports it. */
export function useAppFocused(): boolean {
  return useSyncExternalStore(subscribe, isAppFocused, isAppFocused);
}

/** TanStack's onlineManager state at this moment. */
export function isAppOnline(): boolean {
  return onlineManager.isOnline();
}

/** Calls listener each time the network or the app comes back; answers the unsubscribe. */
export function subscribeAppReturn(listener: () => void): () => void {
  const onChange = (isBack: boolean): void => {
    if (isBack) listener();
  };
  const stopOnline = onlineManager.subscribe(onChange);
  const stopFocus = focusManager.subscribe(onChange);
  return () => {
    stopOnline();
    stopFocus();
  };
}
