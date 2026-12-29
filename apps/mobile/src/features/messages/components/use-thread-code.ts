import { useEffect } from 'react';

/**
 * On the web a route's code, and then what draws a ready chat, arrive when a chat first opens. Both
 * are fetched once the inbox stands, so a press on a row leaves no blank page behind it.
 */
export function useThreadCode(): void {
  useEffect(() => {
    import('./thread-code').then(
      ({ loadThreadCode }) => {
        loadThreadCode();
      },
      () => undefined,
    );
  }, []);
}
