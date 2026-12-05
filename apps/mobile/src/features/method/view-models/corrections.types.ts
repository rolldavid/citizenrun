import type { CorrectionItem } from '@citizenrun/shared/api';

import type { PublicPageChrome } from '@/features/record';
import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-corrections
export type CorrectionsViewModel =
  | ViewState<{
      items: Paged<{ item: CorrectionItem; href: Href }>;
      howHref: Href;
      supportHref: string;
      publicPage: PublicPageChrome | null;
      onRefresh: () => void;
    }>
  | { status: 'notFound' };
