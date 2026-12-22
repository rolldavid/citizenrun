import type { PublicPageChrome } from '@/features/nudges';
import type { Href, OfficeEntry } from '@/lib/view-models/common.types';

/** SCR-landing: what a visitor with no session on the web sees at `/`. No ViewState: the data is in the page or it is not. */
export type LandingViewModel = {
  sample: readonly OfficeEntry[] | null; // null: this page load carried no sample (the visitor arrived by a client-side move)
  signUpHref: Href; // '/sign-in', or '/sign-in?next=<safeInternalPath(next)>' (rule N2)
  stores: {
    appStoreUrl: string | null;
    playStoreUrl: string | null;
    onOpen: (store: 'apple' | 'google') => void; // links.openExternal
  };
  publicPage: PublicPageChrome;
};
