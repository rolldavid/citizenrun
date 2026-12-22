import type { PublicPageData } from '@citizenrun/shared';
import { useState } from 'react';

import { takePublicPageData } from '@/lib/public-page-data';

export type PersonPageAnswer = Extract<PublicPageData, { route: 'person' }>;

/** The person data the page inlined for this slug, taken when the screen mounts; null when absent or for another slug. */
export function usePersonPageAnswer(slug: string): PersonPageAnswer | null {
  // Taken once for the screen's life: the page hands its data out once per page load.
  const [answer] = useState(() => takePublicPageData('person', { slug }));
  return answer !== null && answer.params.slug === slug ? answer : null;
}
