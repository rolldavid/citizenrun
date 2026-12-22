import type { ExecutiveActionRow } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { RecordReportFlow } from './shared.types';

export type RecordActionsReadyData = {
  person: { name: string; slug: string; href: Href; recordHref: Href };
  items: Paged<ExecutiveActionRow>; // E-REC-12's pages, newest first, in the order sent
  // The issue the address names, or null. E-REC-12 takes no issue filter, so the list is every
  // action of the person whichever issue is named here.
  issueId: string | null;
  report: RecordReportFlow;
  onOpenLink: (url: string) => void; // links.openExternal
};

/** SCR-c-slug-record-actions. notFound: no such person, a person whose Record does not show, or E-REC-12's 404. */
export type RecordActionsViewModel = ViewState<RecordActionsReadyData> | { status: 'notFound' };
