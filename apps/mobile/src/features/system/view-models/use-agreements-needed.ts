import type { AgreementsViewModel } from './agreements.types';

import { useMe } from '../data/me';

const NONE: AgreementsViewModel['needed'] = [];

/** The documents that wait for an answer. Apart from the sheet's view-model, which loads with the sheet. */
export function useAgreementsNeeded(): AgreementsViewModel['needed'] {
  return useMe().me?.consents.needed ?? NONE;
}
