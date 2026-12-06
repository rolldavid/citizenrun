import type { MoneyGroupName, MoneyRow, PersonMoney } from '@citizenrun/shared';

import type { ItemFocus, ReceiptShare, RecordReportFlow, SectionState } from '@/features/record';
import type { Href } from '@/lib/view-models/common.types';

import type { ShareMenuViewModel } from './share-menu.types';

/** The rows behind one group's "Show all", as far as they are loaded. */
export type ShowAllEntry = {
  rows: readonly MoneyRow[];
  status: 'loading' | 'ready' | 'loadingMore' | 'moreFailed' | 'end';
  onMore: () => void;
  onRetry: () => void;
};

export type FundingSectionData = {
  money: PersonMoney; // E-FND-01, unchanged
  selectedCycle: number | null; // the period drawn; starts at money.defaultCycle, or the first period when that is null; null when periods is []
  onSelectCycle: (cycle: number) => void; // local: every period is already in `money`
  /** "Show all" for one group of the selected period, keyed '<cycle>:<group>'. Absent until asked for. */
  all: Readonly<Record<string, ShowAllEntry>>;
  onShowAll: (cycle: number, group: MoneyGroupName) => void; // first page of E-FND-02
  focus: ItemFocus; // 'row', 'link' or 'none' on SCR-c-slug-funding; null inline on the person's page
  report: RecordReportFlow;
  share: ReceiptShare;
  shareMenu: ShareMenuViewModel; // the share menu `share` opens: open, or closed
  onOpenLink: (url: string) => void; // links.openExternal
  methodHref: Href; // '/how-we-count#money'
  notShownHref: Href; // '/how-we-count#not-shown'
};

/** null: PersonDetail.funding is null (the switch is off), or E-FND-01 answered 404. */
export type FundingSectionModel = SectionState<FundingSectionData> | null;
