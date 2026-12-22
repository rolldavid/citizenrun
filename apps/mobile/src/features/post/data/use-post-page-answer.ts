import type { PublicPageData } from '@citizenrun/shared';
import { useState } from 'react';

import { takePublicPageData } from '@/lib/public-page-data';

export type PostPageAnswer = Extract<PublicPageData, { route: 'post' }>;

/** The post page's own data (E-WEB-18) and the time the screen took it, the query's initial data. */
export type PostPage = { answer: PostPageAnswer; takenAt: number };

/** The post data the page inlined for this id and the time it was taken; null when absent or for another id. */
export function usePostPageAnswer(id: string): PostPage | null {
  // Taken once for the screen's life: the page hands its data out once per page load. The time it
  // was taken is the page's load time, the data's updated-at.
  const [page] = useState((): PostPage | null => {
    const answer = takePublicPageData('post', { id });
    return answer === null ? null : { answer, takenAt: Date.now() };
  });
  return page !== null && page.answer.params.id === id ? page : null;
}
