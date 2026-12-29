import { partyLabel } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { PartyFacts } from '@/lib/view-models/depth.types';

/**
 * The party of a holder or a candidate in words, for the line under the name: one party, or the
 * parties a fusion candidate runs under. Null where no party is known, where the sources name more
 * than one, and on a ballot that names none: the row then says nothing of it (D-1175).
 */
export function partyWords(facts: PartyFacts, t: TFunction): string | null {
  const { party, fusion, partisan, disputed } = facts;
  if (partisan === false || disputed || party === null) {
    return null;
  }
  return t('common:party.lines', {
    parties: [party, ...fusion.filter((line) => line !== party)]
      .map((line) => partyLabel(line, t))
      .join(t('common:party.fusionJoin')),
  });
}
