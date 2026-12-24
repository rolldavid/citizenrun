import type { Media } from '@citizenrun/shared';

import type { PublicPageChrome, SectionState } from '@/features/record';
import type { Href } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { FundingSectionData } from './funding-section.types';
import type { ShareMenuViewModel } from './share-menu.types';

/** The person row at the top of SCR-c-slug-funding. */
export type PersonFundingPerson = {
  id: string;
  name: string;
  slug: string;
  photo: Media | null; // PersonDetail.photo, the image of the screen's person row
  line: string | null; // an office title as data, with nothing joined to it: the newest candidacy's, else the first current seat's, else null
  termEnded: boolean; // the line's office is a seat whose term ended with no successor on file (D-1111)
  href: Href;
};

export type PersonFundingReadyData = {
  person: PersonFundingPerson;
  section: SectionState<FundingSectionData>; // never null here: a null section is this screen's notFound
  share: (() => void) | null; // the page link (link items only)
  shareMenu: ShareMenuViewModel; // that menu: open, or closed
  publicPage: PublicPageChrome | null;
  onRefresh: () => void;
};

export type PersonFundingViewModel = ViewState<PersonFundingReadyData> | { status: 'notFound' };
