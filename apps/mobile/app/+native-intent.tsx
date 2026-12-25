import { closeRunPlanSheet } from '@/lib/navigation';
import { keepLinkOpener, routeSystemLink } from '@/lib/start-link';

// PM-auth: Apple's Android return reaches the router as a deep link; runs on cold and warm starts.
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  const target = routeSystemLink(path, initial);
  // A link kept for the end of the start closes nothing yet.
  if (target !== '') closeRunPlanSheet(target);
  return target;
}

/** The router hands over its own way to open a link, for one that came while the app was starting. */
export function legacy_subscribe(listener: (url: string) => void): () => void {
  return keepLinkOpener((url) => {
    closeRunPlanSheet(url);
    listener(url);
  });
}
