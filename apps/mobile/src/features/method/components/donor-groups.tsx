import type { MoneyMethod } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Disclosure } from '@/ui/components/disclosure';
import { MethodTable } from '@/ui/components/method-table';
import { Text } from '@/ui/components/text';
import type { DisplayValue } from '@/ui/display-value';
import { presentDonorGroups, presentSplits } from '@/ui/present/present-method-money';
import type { SortedShares } from '@/ui/present/present-method-money';
import { space } from '@/ui/tokens';

import { placesOf } from '../view-models/how-we-count.build';

import { LinkedRows } from './linked-rows';
import type { MethodWords } from './method-words';
import { Paragraphs, PartTitle } from './prose-parts';

const PLACE: ViewStyle = { gap: space.x3 };
const PLACES: ViewStyle = { gap: space.x6 };

const known = (text: string): DisplayValue => ({ text, about: false });

/** How much of one place's money was sorted: a small table for each kind of giver. */
function Sorted({
  shares,
  words,
  testID,
}: {
  shares: SortedShares;
  words: MethodWords;
  testID: string;
}): JSX.Element {
  const { t } = words;
  return (
    <View style={PLACE} testID={testID}>
      <PartTitle>{shares.title}</PartTitle>
      {shares.tables.map((table) => (
        <MethodTable
          key={table.givers}
          caption={table.caption}
          columns={[
            { id: 'way', header: table.caption },
            { id: 'share', header: t('method:sources.share'), numeric: true },
          ]}
          rows={table.rows.map((row, index) => ({
            id: String(index),
            cells: { way: known(row.label), share: known(row.share) },
          }))}
          testID={`${testID}-${table.givers}`}
        />
      ))}
    </View>
  );
}

/**
 * How donors are grouped: the rules in words, how much of the money they sorted, and, one tap away,
 * every published group with the official code it rests on.
 */
export function DonorGroupParts({
  money,
  words,
  testID,
}: {
  money: MoneyMethod;
  words: MethodWords;
  testID: string;
}): JSX.Element {
  const { t, money: moneyT, ctx } = words;
  const { donorCategories, thresholds } = money;
  const [first, ...others] = presentSplits(
    donorCategories?.split ?? [],
    placesOf(money) ?? [],
    moneyT,
    ctx,
  );
  const groups = presentDonorGroups(donorCategories?.categories ?? [], moneyT);
  return (
    <>
      <Paragraphs
        texts={[
          t('method:sources.individuals'),
          t('method:sources.sorting'),
          t('method:sources.people', { count: thresholds.smallGroup }),
          t('method:sources.updated'),
        ]}
      />
      {first === undefined ? (
        <Text role="body" selectable={true}>
          {t('method:sources.sortedUnknown')}
        </Text>
      ) : (
        <Sorted shares={first} words={words} testID={`${testID}-sorted`} />
      )}
      {others.length === 0 ? null : (
        <Disclosure
          labels={{ open: t('method:sources.showPlaces'), close: t('method:sources.hidePlaces') }}
          icon="coins"
          testID={`${testID}-show-places`}
        >
          <View style={PLACES}>
            {others.map((shares) => (
              <Sorted
                key={shares.scope}
                shares={shares}
                words={words}
                testID={`${testID}-sorted-${shares.scope}`}
              />
            ))}
          </View>
        </Disclosure>
      )}
      {groups.length === 0 ? null : (
        <Disclosure
          labels={{ open: t('method:sources.showGroups'), close: t('method:sources.hideGroups') }}
          icon="layers"
          testID={`${testID}-show-groups`}
        >
          <LinkedRows
            label={t('method:sources.title')}
            rows={groups}
            words={words}
            testID={`${testID}-groups`}
          />
        </Disclosure>
      )}
    </>
  );
}
