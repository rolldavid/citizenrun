import type { Href } from '@/lib/view-models/common.types';

// The public-page chrome a record_page screen carries for a visitor with no session on the web. The
// nudges feature builds it; until that feature exists every record_page view-model passes null.

export type QrPopoverState = {
  open: boolean;
  matrix: readonly (readonly boolean[])[] | null; // null until the encoder has loaded
  appStoreUrl: string | null;
  playStoreUrl: string | null;
  onOpenStore: (store: 'apple' | 'google') => void;
  onClose: () => void;
};

export type PublicPageChrome = {
  signUpHref: Href; // '/sign-in?next=<this page's path>'
  onOpenInApp: (() => void) | null; // null while no store has the app for this visitor
  qr: QrPopoverState;
  onReady: () => void; // a no-op on a record_page screen: it has no hero to remove
};
