import { personPageMeta } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import { head } from '@/platform/head';

import { usePersonT } from './use-person-t';

export type PersonDocumentTitleProps = { person: PersonDetail };

/**
 * The document title of a loaded person: the title the server writes for the person's page
 * (L-public-page-meta). Only the title is read, so what feeds the rest of a head is left empty:
 * no origin, no store id and no image (D-165).
 */
export function PersonDocumentTitle({ person }: PersonDocumentTitleProps): ReactElement {
  const t = usePersonT();
  const { title } = personPageMeta(person, { t, origin: '', appStoreId: null, image: null });
  return <head.Title>{title}</head.Title>;
}
