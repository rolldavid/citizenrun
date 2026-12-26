import type { MoneyMethod } from '@citizenrun/shared';
import { formatNumber } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { MethodTable } from '@/ui/components/method-table';
import { MoreRows, QUIET_FOCUS, useFirstRows } from '@/ui/components/more-rows';
import type { WebFocusProps } from '@/ui/components/more-rows';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Select } from '@/ui/components/select';
import { Text } from '@/ui/components/text';
import type { DisplayValue } from '@/ui/display-value';
import { presentLines } from '@/ui/present/present-line';
import { newestEndedCycle, presentPeriod } from '@/ui/present/present-method-money';
import { space } from '@/ui/tokens';

import { statusCount, statusCycles } from '../view-models/how-we-count.build';

import type { MethodWords } from './method-words';
import { Paragraphs, PartTitle } from './prose-parts';

type FilerStatus = MoneyMethod['filersByStatus'][number]['status'];

const STATUSES = [
  'reconciled',
  'complete',
  'lagging',
  'over_itemised',
  'no_report',
  'not_yet_due',
  'unreconciled',
  'held',
  'partial',
] as const satisfies readonly FilerStatus[];
// A status the API gains and this table lacks stops the build here.
type EveryStatus = FilerStatus extends (typeof STATUSES)[number] ? typeof STATUSES : never;
/** Every status a committee's rows can carry, in the order the API declares them. */
const ALL_STATUSES: EveryStatus = STATUSES;

/** More periods than this and their names no longer stand side by side on a phone. */
const MOST_CELLS = 3;
const UNKNOWN: DisplayValue = { text: null, about: false };
const LINES: ViewStyle = { gap: space.x3 };

const known = (text: string): DisplayValue => ({ text, about: false });

/**
 * How complete each committee's rows are: the statuses with the count of committees in one period.
 * The table opens on the newest period that has ended, says which it is, and lets the reader choose
 * another. A count nobody sent is not known yet, never zero.
 */
export function StatusParts({
  money,
  words,
  testID,
}: {
  money: MoneyMethod;
  words: MethodWords;
  testID: string;
}): JSX.Element {
  const { t, money: moneyT, ctx, locale } = words;
  const cycles = statusCycles(money);
  const [chosen, setChosen] = useState<number | null>(null);
  const cycle =
    chosen !== null && cycles.includes(chosen) ? chosen : newestEndedCycle(cycles, ctx.now);
  const title =
    cycle === null
      ? t('method:status.countedUnknown')
      : t('method:status.counted', { period: presentPeriod(cycle, moneyT, ctx) });
  const countOf = (line: 'line23' | 'spending', status: FilerStatus): DisplayValue => {
    const count = cycle === null ? null : statusCount(money, cycle, line, status);
    return count === null ? UNKNOWN : known(formatNumber(count, locale));
  };
  const control = {
    label: t('method:status.period'),
    value: String(cycle),
    options: cycles.map((each) => ({
      value: String(each),
      label: presentPeriod(each, moneyT, ctx),
    })),
    onChange: (value: string) => {
      setChosen(Number(value));
    },
    testID: `${testID}-period`,
  };
  return (
    <>
      <Paragraphs texts={[t('method:status.intro')]} />
      {cycles.length < 2 ? null : cycles.length <= MOST_CELLS ? (
        <SegmentedControl {...control} />
      ) : (
        <Select {...control} placeholder={control.label} />
      )}
      <PartTitle>{title}</PartTitle>
      <MethodTable
        caption={title}
        columns={[
          { id: 'status', header: t('method:status.colStatus') },
          { id: 'meaning', header: t('method:status.colMeaning'), prose: true },
          { id: 'shown', header: t('method:status.colShown') },
          { id: 'giving', header: t('method:status.colGiving'), numeric: true },
          { id: 'spending', header: t('method:status.colSpending'), numeric: true },
        ]}
        rows={ALL_STATUSES.map((status, index) => ({
          id: String(index),
          cells: {
            status: known(t(`method:statusName.${status}`)),
            meaning: known(t(`method:statusMeaning.${status}`)),
            shown: known(t(`method:statusShown.${status}`)),
            giving: countOf('line23', status),
            spending: countOf('spending', status),
          },
        }))}
        testID={`${testID}-table`}
      />
    </>
  );
}

/**
 * The committees whose rows are not shown, under the period each line is about, in the order sent:
 * the first rows, and more when the reader asks.
 */
export function NotShownParts({
  notShown,
  words,
  testID,
}: {
  notShown: MoneyMethod['notShown'];
  words: MethodWords;
  testID: string;
}): JSX.Element {
  const { t, money, lines, ctx } = words;
  const { shown, landing, landingRef, onMore } = useFirstRows(notShown.length);
  const focusable: WebFocusProps = { tabIndex: -1 };
  const first = notShown.slice(0, shown);
  const { dropped } = presentLines(
    first.map((item) => item.line),
    lines,
  );
  return (
    <>
      {notShown.length === 0 ? (
        <Text role="body" selectable={true}>
          {t('method:notShown.none')}
        </Text>
      ) : (
        <View style={LINES}>
          {first.map((item, index) => {
            const [text] = presentLines([item.line], lines).texts;
            const newPeriod = index === 0 || first[index - 1]?.cycle !== item.cycle;
            return (
              // The lines stand in the order sent and never reorder, so a line's place is its key.
              <View
                key={index}
                style={landing === index ? [LINES, QUIET_FOCUS] : LINES}
                {...(landing === index ? { ref: landingRef, ...focusable } : {})}
              >
                {newPeriod ? <PartTitle>{presentPeriod(item.cycle, money, ctx)}</PartTitle> : null}
                {text === undefined ? null : (
                  <Text role="body" selectable={true}>
                    {text}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      )}
      {dropped === 0 ? null : (
        <Text role="caption" tone="secondary">
          {t('funding:ui.newerLines')}
        </Text>
      )}
      <MoreRows
        label={t('funding:ui.showMore')}
        accessibilityLabel={t('funding:ui.showMoreOf', { list: t('method:section.notShown') })}
        onMore={onMore}
        testID={`${testID}-more`}
      />
    </>
  );
}
