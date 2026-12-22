import type { PublicPageData } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import { createScreenHandOff, takePublicPageData } from '@/lib/public-page-data';

export type PersonPageAnswer = Extract<PublicPageData, { route: 'person' }>;

const handOff = createScreenHandOff<PersonPageAnswer>();

/** The person data the page inlined for this slug, taken when the screen mounts; null when absent or for another slug. */
export function usePersonPageAnswer(slug: string): PersonPageAnswer | null {
  // Taken once for the screen's life: the page hands its data out once per page load.
  const [answer] = useState(() =>
    handOff.take(
      (held) => held.params.slug === slug,
      () => takePublicPageData('person', { slug }),
    ),
  );
  useEffect(() => {
    if (answer !== null) handOff.claim(answer);
  }, [answer]);
  return answer !== null && answer.params.slug === slug ? answer : null;
}
