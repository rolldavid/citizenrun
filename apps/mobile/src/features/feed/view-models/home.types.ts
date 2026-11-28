import type { Href, OfficeEntry, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-home, milestones 2 to 5 (PC6B-20)
export type HomeOfficesData = {
  kind: 'offices';
  scope: 'mine' | 'nation';
  offices: Paged<OfficeEntry>;
  viewerIssueIds: readonly string[];
  setLocationHref: Href;
  onRefresh: () => void;
};
export type HomeOfficesViewModel = ViewState<HomeOfficesData>;
