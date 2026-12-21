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

/** One group's rows of the named committees in one period. */
export type TopicRowsEntry = {
  rows: readonly MoneyRow[];
  status: 'loading' | 'ready' | 'failed';
  onRetry: () => void;
};

/** The rows a topic line names, keyed '<cycle>:<group>'. */
export type TopicRows = {
  keys: readonly string[];
  rows: Readonly<Record<string, TopicRowsEntry>>;
  onClear: () => void;
};

export type FundingSectionData = {
  money: PersonMoney; // E-FND-01, unchanged
  scope: { value: string; options: readonly string[]; onSelect: (scope: string) => void } | null;
  selectedCycle: number | null; // the period drawn; starts at money.defaultCycle, or the first period when that is null; null when periods is []
  onSelectCycle: (cycle: number) => void; // local: every period is already in `money`
  /** "Show all" for one group of the selected period, keyed '<cycle>:<group>'. Absent until asked for. */
  all: Readonly<Record<string, ShowAllEntry>>;
  onShowAll: (cycle: number, group: MoneyGroupName) => void; // first page of E-FND-02
  /** The committees a topic line named: the `campaign` and `earmarked` groups list their rows from E-FND-02 with `committee`. null otherwise, and after onClear. */
  committees: TopicRows | null;
  focus: ItemFocus; // 'row', 'link', 'none' or 'committees' on SCR-c-slug-funding; null inline on the person's page
  report: RecordReportFlow;
  share: ReceiptShare;
  shareMenu: ShareMenuViewModel; // the share menu `share` opens: open, or closed
  onOpenLink: (url: string) => void; // links.openExternal
  methodHref: Href; // '/how-we-count#money'
  notShownHref: Href; // '/how-we-count#not-shown'
};

/** null: PersonDetail.funding is null (the switch is off), or E-FND-01 answered 404. */
export type FundingSectionModel = SectionState<FundingSectionData> | null;
