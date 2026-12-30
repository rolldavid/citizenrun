import type { CampaignItem, CampaignsFilter, CampaignsOrder } from '@citizenrun/shared';

import type { DiscussionSubject } from '@/lib/discuss';
import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

/** One followed office or person. */
export type CampaignRow = {
  key: string;
  item: CampaignItem;
  /** The very page Explore opens. */
  href: Href;
  subject: DiscussionSubject;
  /** Its discussion is being opened. */
  opening: boolean;
};

export type CampaignsReady = {
  rows: readonly CampaignRow[];
  /** Why there is no row: nothing followed yet, or nothing that fits what is asked for. */
  none: null | 'nothingFollowed' | 'noMatch';
  list: Pick<Paged<never>, 'status' | 'onEndReached' | 'onRetryMore'>;
  /** Follows whose page can no longer be shown: a number, and a way to be rid of them. */
  unavailable: null | {
    count: number;
    status: 'idle' | 'removing' | 'failed';
    onRemove: () => void;
  };
};

/** The Campaigns page. What is asked for stands outside the answer, so the field never goes away. */
export type CampaignsViewModel = {
  search: { text: string; busy: boolean; onText: (text: string) => void; onClear: () => void };
  filter: { value: CampaignsFilter; onChange: (filter: CampaignsFilter) => void };
  order: { value: CampaignsOrder; onChange: (order: CampaignsOrder) => void };
  /** Empties the search and shows every kind. */
  onReset: () => void;
  onDiscuss: (subject: DiscussionSubject) => void;
  /** In every state: a list that gains or loses it is built anew, and the field with it. */
  onRefresh: () => void;
  exploreHref: Href;
  /** The same way, for the bar of a phone, whose controls are presses. */
  onExplore: () => void;
  answer: ViewState<CampaignsReady>;
};
