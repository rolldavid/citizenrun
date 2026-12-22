import type { PublicPageData } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import { createScreenHandOff, takePublicPageData } from '@/lib/public-page-data';

export type OfficePageAnswer = Extract<PublicPageData, { route: 'office' }>;

const handOff = createScreenHandOff<OfficePageAnswer>();

/** The office data the page inlined for this slug, taken when the screen mounts; null when absent or for another slug. */
export function useOfficePageAnswer(slug: string): OfficePageAnswer | null {
  // Taken once for the screen's life: the page hands its data out once per page load.
  const [answer] = useState(() =>
    handOff.take(
      (held) => held.params.slug === slug,
      () => takePublicPageData('office', { slug }),
    ),
  );
  useEffect(() => {
    if (answer !== null) handOff.claim(answer);
  }, [answer]);
  return answer !== null && answer.params.slug === slug ? answer : null;
}
