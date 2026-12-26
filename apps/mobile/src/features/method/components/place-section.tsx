import type { MoneyMethod, MoneyPlace } from '@citizenrun/shared';
import { formatDate } from '@citizenrun/shared';
import type { JSX } from 'react';

import { Disclosure } from '@/ui/components/disclosure';
import { Text } from '@/ui/components/text';
import { presentPlaces } from '@/ui/present/present-method-money';

import { LinkedRows } from './linked-rows';
import type { MethodWords } from './method-words';
import { Paragraphs } from './prose-parts';

/**
 * Where campaign money is covered: the sentences that count the places first, then, each one tap
 * away, the places that are loaded and the states without it, with the official page of every one.
 */
export function PlaceParts({
  places,
  loaded,
  words,
  testID,
}: {
  places: readonly MoneyPlace[];
  loaded: MoneyMethod['loaded'];
  words: MethodWords;
  testID: string;
}): JSX.Element {
  const { t, money, ctx, locale } = words;
  const shown = presentPlaces(places, money, ctx);
  return (
    <>
      <Paragraphs texts={shown.lead} />
      {shown.loaded.length === 0 ? null : (
        <Disclosure
          labels={{ open: t('method:places.showLoaded'), close: t('method:places.hideLoaded') }}
          icon="layers"
          testID={`${testID}-show-loaded`}
        >
          <LinkedRows
            label={t('method:places.listLoaded')}
            rows={shown.loaded}
            words={words}
            testID={`${testID}-loaded`}
          />
        </Disclosure>
      )}
      {shown.missing.length === 0 ? null : (
        <Disclosure
          labels={{ open: t('method:places.showMissing'), close: t('method:places.hideMissing') }}
          icon="info"
          testID={`${testID}-show-missing`}
        >
          <LinkedRows
            label={t('method:places.listMissing')}
            rows={shown.missing}
            words={words}
            testID={`${testID}-missing`}
          />
        </Disclosure>
      )}
      {loaded === null ? null : (
        <Text role="caption" tone="secondary" selectable={true}>
          {t('method:places.lastLoaded', {
            date: formatDate(loaded.loadedAt.slice(0, 10), locale, 'medium'),
          })}
        </Text>
      )}
    </>
  );
}
