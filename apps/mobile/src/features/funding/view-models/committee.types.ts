import type { CommitteeDetail } from '@citizenrun/shared';

import type { ItemFocus, PublicPageChrome, RecordReportFlow } from '@/features/record';
import type { ViewState } from '@/lib/view-state';

import type { ShareMenuViewModel } from './share-menu.types';

export type CommitteeReadyData = {
  committee: CommitteeDetail; // E-FND-03, unchanged
  focus: ItemFocus; // 'fact' or 'platform'
  report: RecordReportFlow;
  share: (() => void) | null; // the page link (link items only)
  shareMenu: ShareMenuViewModel; // that menu: open, or closed
  publicPage: PublicPageChrome | null;
  onOpenLink: (url: string) => void; // links.openExternal
  onRefresh: () => void;
};

export type CommitteeViewModel = ViewState<CommitteeReadyData> | { status: 'notFound' };
