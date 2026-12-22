import type { PublicPageData } from '@citizenrun/shared';
import { useState } from 'react';

import { takePublicPageData } from '@/lib/public-page-data';

export type UserPageAnswer = Extract<PublicPageData, { route: 'user' }>;

/** The user page's own data (E-WEB-17) and the time the screen took it, the query's initial data. */
export type UserPage = { answer: UserPageAnswer; takenAt: number };

/** The user data the page inlined for this handle and the time it was taken; null when absent or for another handle. */
export function useUserPageAnswer(handle: string): UserPage | null {
  // Taken once for the screen's life: the page hands its data out once per page load. The time it
  // was taken is the page's load time, the data's updated-at.
  const [page] = useState((): UserPage | null => {
    const answer = takePublicPageData('user', { handle });
    return answer === null ? null : { answer, takenAt: Date.now() };
  });
  return page !== null && page.answer.params.handle === handle ? page : null;
}
