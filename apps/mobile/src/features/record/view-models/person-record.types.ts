import type { Media } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { ShareMenuViewModel } from '../data/share';

import type { PublicPageChrome } from './public-page.types';
import type { RecordSectionData } from './record-section.types';
import type { SectionState } from './shared.types';

/** The person row at the top of SCR-c-slug-record. */
export type PersonRecordPerson = {
  id: string;
  name: string;
  slug: string;
  photo: Media | null; // PersonDetail.photo, the image of the screen's person row
  line: string | null; // an office title as data, with nothing joined to it: the newest candidacy's, else the first current seat's, else null
  termEnded: boolean; // the line's office is a seat whose term ended with no successor on file (D-1111)
  href: Href; // '/c/<slug>'
};

export type PersonRecordReadyData = {
  person: PersonRecordPerson;
  section: SectionState<RecordSectionData>; // never null here: a null section is this screen's notFound
  share: (() => void) | null; // the page link (link items only)
  shareMenu: ShareMenuViewModel; // that menu: open, or closed
  publicPage: PublicPageChrome | null;
  onRefresh: () => void;
};

export type PersonRecordViewModel = ViewState<PersonRecordReadyData> | { status: 'notFound' };
