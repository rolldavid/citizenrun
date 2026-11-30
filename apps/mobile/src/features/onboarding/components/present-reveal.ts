import { assertNever, pluralCategory } from '@citizenrun/shared';
import type { Level, TFunction } from '@citizenrun/shared';

import type { DistrictRevealViewModel } from '../view-models/reveal.types';

/** What the closing line's sentence is drawn from: its key and the values the key takes. */
export type RevealSummaryProps = {
  i18nKey: 'onboarding:reveal.summaryOneOffice' | 'onboarding:reveal.summaryManyOffices';
  values: { count: number; offices: number };
};

/**
 * SCR-onboarding-reveal: the closing line, a sentence with two counted nouns. The office count
 * picks the sentence by its plural category, and the district count picks the sentence's plural
 * form, so no count is compared with a number here.
 */
export function revealSummaryProps(
  vm: Pick<DistrictRevealViewModel, 'exactDistrictCount' | 'officeCount'>,
  locale: string,
): RevealSummaryProps {
  return {
    i18nKey:
      pluralCategory(vm.officeCount, locale) === 'one'
        ? 'onboarding:reveal.summaryOneOffice'
        : 'onboarding:reveal.summaryManyOffices',
    values: { count: vm.exactDistrictCount, offices: vm.officeCount },
  };
}

/** The name of a district's level, as the map's level switch names it. */
export function revealRowLevel(level: Level, t: TFunction): string {
  switch (level) {
    case 'local':
      return t('explore:map.levelLocal');
    case 'county':
      return t('explore:map.levelCounty');
    case 'special':
      return t('explore:map.levelSpecial');
    case 'state':
      return t('explore:map.levelState');
    case 'federal':
      return t('explore:map.levelFederal');
    default:
      return assertNever(level);
  }
}
