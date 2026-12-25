import type { TFunction } from '../i18n/format/t-function.ts';

/** The word for a party key: the catalog's for the five common keys, else the key's own words with a first capital. */
export function partyLabel(party: string, t: TFunction): string {
  switch (party) {
    case 'democratic':
      return t('common:party.democratic');
    case 'republican':
      return t('common:party.republican');
    case 'libertarian':
      return t('common:party.libertarian');
    case 'green':
      return t('common:party.green');
    case 'independent':
      return t('common:party.independent');
    default:
      // Any other key is stored data: its own words, begun with a capital as every party's are.
      return party.charAt(0).toUpperCase() + party.slice(1).replaceAll('_', ' ');
  }
}
