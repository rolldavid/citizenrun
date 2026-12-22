import { postPageMeta } from '@citizenrun/shared';
import type { PostView } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import { head } from '@/platform/head';

import { usePostT } from './use-post-t';

export type PostDocumentTitleProps = { post: PostView };

/**
 * The document title of a loaded post: the title the server writes for the post's page
 * (L-public-page-meta). Only the title is read, and it names the author alone, so what feeds the
 * rest of a head is left empty: no caption, no origin, no store id and no image (D-165).
 */
export function PostDocumentTitle({ post }: PostDocumentTitleProps): ReactElement {
  const { t } = usePostT();
  const { title } = postPageMeta(
    { id: post.id, author: { handle: post.author.handle }, caption: null, status: post.status },
    { t, origin: '', appStoreId: null, image: null },
  );
  return <head.Title>{title}</head.Title>;
}
