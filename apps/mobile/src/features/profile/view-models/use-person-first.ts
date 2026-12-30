import type { PersonDetail } from '@citizenrun/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { personPlaceholderFromPage } from '../data/person-page-data';
import { usePerson } from '../data/use-person';
import { usePersonPageAnswer } from '../data/use-person-page-answer';
import type { PersonPageAnswer } from '../data/use-person-page-answer';

/** What a person's page asks for before anything else: the page's own data, and the person. */
export type PersonFirst = {
  answer: PersonPageAnswer | null;
  person: UseQueryResult<PersonDetail>;
};

/**
 * Takes the page's own data and asks for the person as the screen mounts, before the code that draws
 * them is here. The screen holds the one request for its whole life and hands it on.
 */
export function usePersonFirst(slug: string): PersonFirst {
  const answer = usePersonPageAnswer(slug);
  const placeholder = useMemo(
    () => (answer === null ? null : personPlaceholderFromPage(answer)),
    [answer],
  );
  return { answer, person: usePerson(slug, placeholder) };
}
