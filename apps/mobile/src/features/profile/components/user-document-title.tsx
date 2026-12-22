import { userPageMeta } from '@citizenrun/shared';
import type { UserProfile } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import { head } from '@/platform/head';

import { useUserT } from './use-user-t';

export type UserDocumentTitleProps = { profile: UserProfile };

/**
 * The document title of a loaded account: the title the server writes for the account's page
 * (L-public-page-meta). Only the title is read, so what feeds the rest of a head is left empty:
 * no origin, no store id and no image (D-165).
 */
export function UserDocumentTitle({ profile }: UserDocumentTitleProps): ReactElement {
  const { t } = useUserT();
  const { title } = userPageMeta(profile, { t, origin: '', appStoreId: null, image: null });
  return <head.Title>{title}</head.Title>;
}
