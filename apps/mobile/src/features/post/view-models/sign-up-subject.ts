import type { PostView } from '@citizenrun/shared';

import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

/** What the sign-up prompt shows of a post a visitor wants to like or to comment on. */
export function postSubject(post: Pick<PostView, 'author' | 'caption'>): SignUpSubject {
  const { name, handle } = post.author;
  const [firstLine = ''] = (post.caption ?? '').trim().split('\n');
  return {
    kind: 'post',
    title: name ?? `@${handle}`,
    detail: firstLine === '' ? null : firstLine,
    thumbnail: null,
  };
}
