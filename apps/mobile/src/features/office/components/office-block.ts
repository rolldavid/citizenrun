import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';

/** What every block of the page is drawn from. */
export type OfficeBlockProps = { data: OfficeReadyData; t: TFunction; ctx: CardContext };
