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
