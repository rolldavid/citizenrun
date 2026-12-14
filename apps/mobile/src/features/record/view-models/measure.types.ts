import type { MeasureDetail } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { ShareMenuViewModel } from '../data/share';

import type { PublicPageChrome } from './public-page.types';
import type { ItemFocus, RecordReportFlow } from './shared.types';

export type MeasureReadyData = {
  measure: MeasureDetail; // E-REC-03, unchanged
  focus: ItemFocus; // 'label' or null
  report: RecordReportFlow;
  share: (() => void) | null; // the page link (link items only)
  shareMenu: ShareMenuViewModel; // that menu: open, or closed
  publicPage: PublicPageChrome | null;
  onOpenLink: (url: string) => void; // links.openExternal
  methodHref: Href; // '/how-we-count#record'
  onRefresh: () => void;
};

export type MeasureViewModel = ViewState<MeasureReadyData> | { status: 'notFound' };
