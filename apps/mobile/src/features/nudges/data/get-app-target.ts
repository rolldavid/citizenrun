import { safeInternalPath } from '@/lib/navigation';
import { links } from '@/platform/links';

/** Where "Get the app" and "Open in app" send a web visitor (D-167, D-547). */
export type GetAppTarget =
  | { kind: 'link'; href: string; device: 'ios' | 'android' }
  | {
      kind: 'qr';
      qrValue: string;
      appStoreUrl: string | null;
      playStoreUrl: string | null;
      device: 'desktop';
    };

/** Where "Get the app" and "Open in app" send this visitor. Null in the phone apps. */
export function getAppTarget(path: string): GetAppTarget | null {
  return links.appTarget(safeInternalPath(path));
}
