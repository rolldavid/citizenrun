import type { TFunction } from '@citizenrun/shared';

import type { PersonOffice } from '@/lib/view-models/common.types';

/**
 * The office a person holds or runs for, as the one line under their name: the title and the place,
 * or the title alone where it names the place itself, as a candidate's tile has it. Whoever runs
 * for it is said to run, as on their page.
 */
export function personOfficeLine({ office, status }: PersonOffice, t: TFunction): string {
  const { title, jurisdictionName: place } = office;
  const named =
    place === '' || title.includes(place)
      ? title
      : t('cards:thumb.candidateLine', { office: title, place });
  return status === 'runs' ? t('common:runningFor', { office: named }) : named;
}
