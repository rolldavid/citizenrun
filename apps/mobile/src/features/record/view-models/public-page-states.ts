import { noop } from '@/lib/view-models/__fixtures__/common';

import type { PublicPageChrome } from './public-page.types';

/** The chrome of a visitor with no session on the web, for the logged-out fixtures of the record_page screens. */
export const publicPageVisitor = {
  signUpHref: '/sign-in',
  onOpenInApp: noop,
  qr: {
    open: false,
    matrix: null,
    appStoreUrl: null,
    playStoreUrl: null,
    onOpenStore: noop,
    onClose: noop,
  },
  onReady: noop,
} satisfies PublicPageChrome;
