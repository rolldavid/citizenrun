import type { MeasureDetail } from '@citizenrun/shared';

import type { ViewState } from '@/lib/view-state';

import type { ShareMenuViewModel } from '../data/share';

import type { PublicPageChrome } from './public-page.types';
import type { ItemFocus } from './shared.types';

export type MeasureReadyData = {
  measure: MeasureDetail; // E-REC-03, unchanged
  focus: ItemFocus; // 'label' or null
  share: (() => void) | null; // the page link (link items only)
  shareMenu: ShareMenuViewModel; // that menu: open, or closed
  publicPage: PublicPageChrome | null;
  onRefresh: () => void;
};

export type MeasureViewModel = ViewState<MeasureReadyData> | { status: 'notFound' };
