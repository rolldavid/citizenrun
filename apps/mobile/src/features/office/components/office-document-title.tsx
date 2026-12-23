import { officePageMeta } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import { head } from '@/platform/head';

import { useOfficeT } from './use-office-t';

export type OfficeDocumentTitleProps = { office: OfficeDetail };

/**
 * The document title of a loaded office: the title the server writes for the office's page
 * (L-public-page-meta). Only the title is read, so what feeds the rest of a head is left empty:
 * no alt-text sentence, no origin, no store id and no image (D-165).
 */
export function OfficeDocumentTitle({ office }: OfficeDocumentTitleProps): ReactElement {
  const { t } = useOfficeT();
  const { title } = officePageMeta(office, [], { t, origin: '', appStoreId: null, image: null });
  return <head.Title>{title}</head.Title>;
}
