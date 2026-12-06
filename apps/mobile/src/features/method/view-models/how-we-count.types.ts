import type { MoneyMethod } from '@citizenrun/shared/api';

import type { PublicPageChrome, SectionState } from '@/features/record';
import type { Href } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-how-we-count
export type HowWeCountViewModel =
  | ViewState<{
      money: SectionState<MoneyMethod> | null; // null: funding_on is off; a 404 of every read is notFound
      correctionsHref: Href; // '/corrections'
      supportHref: string; // the correction form, built as RecordReportFlow.supportHref is
      anchor: string | null; // one of METHOD_ANCHORS, without '#'
      publicPage: PublicPageChrome | null;
      onRefresh: () => void;
    }>
  | { status: 'notFound' };
