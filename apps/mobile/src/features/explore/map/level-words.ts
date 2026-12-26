// The word of each level of government, as the map's controls, its tooltip and the place panel say it.
import type { TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

import type { MapLevel } from './layer-ids';

/** The level's word. One literal call per level, so the catalog check reads every key. */
export function levelWord(level: MapLevel, t: TFunction): string {
  switch (level) {
    case 'federal':
      return t('explore:map.levelFederal');
    case 'state':
      return t('explore:map.levelState');
    case 'county':
      return t('explore:map.levelCounty');
    case 'local':
      return t('explore:map.levelLocal');
    case 'special':
      return t('explore:map.levelSpecialShort');
  }
}

export function useLevelWord(): (level: MapLevel) => string {
  const { t } = useTranslation(['explore']);
  // The typed t accepts catalog keys only; levelWord passes each key as a plain string.
  const plain = t as unknown as TFunction;
  return (level) => levelWord(level, plain);
}

/** The offices of a level, inside a sentence. One literal call per level, as levelWord. */
export function levelOffices(level: MapLevel, t: TFunction): string {
  switch (level) {
    case 'federal':
      return t('explore:levelOffices.federal');
    case 'state':
      return t('explore:levelOffices.state');
    case 'county':
      return t('explore:levelOffices.county');
    case 'local':
      return t('explore:levelOffices.local');
    case 'special':
      return t('explore:levelOffices.special');
  }
}

/** The borders of a level's districts, inside a sentence. */
function levelBorders(level: MapLevel, t: TFunction): string {
  switch (level) {
    case 'federal':
      return t('explore:levelBorders.federal');
    case 'state':
      return t('explore:levelBorders.state');
    case 'county':
      return t('explore:levelBorders.county');
    case 'local':
      return t('explore:levelBorders.local');
    case 'special':
      return t('explore:levelBorders.special');
  }
}

export function useLevelPhrases(): {
  offices: (level: MapLevel) => string;
  borders: (level: MapLevel) => string;
} {
  const { t } = useTranslation(['explore']);
  const plain = t as unknown as TFunction;
  return {
    offices: (level) => levelOffices(level, plain),
    borders: (level) => levelBorders(level, plain),
  };
}
