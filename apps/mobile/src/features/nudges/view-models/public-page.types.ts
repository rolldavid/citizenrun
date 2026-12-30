import type { Href } from '@/lib/view-models/common.types';

/** The QR popover a desktop browser opens from "Get the app" or "Open in app" (C-QrPopover). */
export type QrPopoverState = {
  open: boolean;
  matrix: readonly (readonly boolean[])[] | null; // null until the encoder has loaded
  appStoreUrl: string | null;
  playStoreUrl: string | null;
  onOpenStore: (store: 'apple' | 'google') => void;
  onClose: () => void;
};

/** What a public page shows a visitor with no session on the web: the public footer and its popover. */
export type PublicPageChrome = {
  signUpHref: Href; // '/sign-in?next=<this page's path>' (rule N2)
  onOpenInApp: (() => void) | null; // the 'public_page' beacon, then the target for this page's path; null while no store has the app for this visitor
  qr: QrPopoverState; // a desktop browser: "Open in app" opens the QR popover
  onReady: (screen?: string) => void; // links.removePublicHero(screen); the view calls it in a layout effect of its first 'ready' render
};
