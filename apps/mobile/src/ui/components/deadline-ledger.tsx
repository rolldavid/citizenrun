import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { FeaturedCard } from './featured-card';
import { Pressable } from './pressable';
import { SectionHeader } from './section-header';
import { Text } from './text';

type LedgerItem = {
  id: string;
  /** Whole days until filing closes; 0 on the day it closes. */
  daysLeft: number;
  /** The word under the count, translated: "days", "day", or on the last day "Today" alone. */
  unit: string;
  office: string;
  /** The place and the closing date: "Alder · closes Fri, Nov 20". */
  line: string;
  href: string;
};

export type DeadlineLedgerProps = {
  /** The module's head, translated: "Deadlines near you". */
  title: string;
  items: readonly LedgerItem[];
  /**
   * The first item leads as the featured card and the rest are rows. Default false: a screen shows
   * one gradient card at most, and none beside a poster.
   */
  lead?: boolean;
  /** The caution line under the list, as its caller passes it. */
  caution: string;
  testID: string;
};

// C-DeadlineLedger
export const DEADLINE_LEDGER_MAX_ROWS = 5;

const ROWS: ViewStyle = { rowGap: space.x2 };
// The day column is drawn first and written last: the row's text then runs in the order of its
// name, office, line, count, so the name holds the text the row shows.
const ROW: ViewStyle = {
  flexDirection: 'row-reverse',
  alignItems: 'center',
  minHeight: size.target,
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
// The day column: the count over its word at the middle of a tile that grows with a long count and
// large text.
const DAY: ViewStyle = {
  minWidth: size.dayColumn,
  minHeight: size.dayColumn,
  paddingHorizontal: space.x1,
  paddingVertical: space.x1,
  marginRight: space.x3,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.tile,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const LEAD: ViewStyle = { marginBottom: space.x3 };
const CAUTION: ViewStyle = { marginTop: space.x2 };

/** One office: its day count in the day column, then its name over the place and the closing date. */
function LedgerRow({ item, testID }: { item: LedgerItem; testID: string }): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const today = item.daysLeft === 0;
  const words = { office: item.office, line: item.line };
  return (
    <Pressable
      role="link"
      href={item.href}
      // One sentence: the office, its date, then the count the row draws first.
      label={
        today ? t('ui.ledger.today', words) : t('ui.ledger.row', { count: item.daysLeft, ...words })
      }
      // A row card has a ground of its own, so it paints its fills itself and moves when pressed.
      hover="none"
      feedback="move"
      radius={radius.row}
      testID={testID}
    >
      {({ hovered, pressed }) => (
        <View
          style={[
            ROW,
            elevationStyle(theme.name, 'raised'),
            {
              backgroundColor: pressed
                ? theme.color.pressedBg
                : hovered
                  ? theme.color.hoverBg
                  : theme.color.surface,
            },
          ]}
        >
          <View style={WORDS}>
            <Text role="label">{item.office}</Text>
            <WordSpace />
            <Text role="caption" tone="secondary">
              {item.line}
            </Text>
            <WordSpace />
          </View>
          <View style={[DAY, { backgroundColor: theme.color.tintBlue }]}>
            {/* The row's name carries the count, so a screen reader skips the tile. */}
            {today ? null : (
              <Text role="numeralHeading" tabular={true} hidden={true}>
                {String(item.daysLeft)}
              </Text>
            )}
            <WordSpace />
            <Text role="meta" tone={today ? 'primary' : 'secondary'} hidden={true}>
              {item.unit}
            </Text>
          </View>
        </View>
      )}
    </Pressable>
  );
}

/** The nearest deadline as the featured card: the count in its pill, the date in its line. */
function LedgerLead({ item, testID }: { item: LedgerItem; testID: string }): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <FeaturedCard
      pill={{
        label:
          item.daysLeft === 0
            ? t('ui.ledger.leftToday')
            : t('ui.ledger.left', { count: item.daysLeft }),
        icon: 'clock',
      }}
      title={item.office}
      line={item.line}
      action={{ label: t('ui.ledger.see'), href: item.href, testID: `${testID}-${item.id}` }}
      testID={`${testID}-lead`}
    />
  );
}

/**
 * C-DeadlineLedger: the filing deadlines near the viewer, in the desktop right column. A head,
 * then one row card for each office, five at most: a plain day count over the word "days" in its
 * column, "Today" alone on the last day, beside the office and the line that carries its closing
 * date, so no count stands without its word and its date. Under
 * the list is the one caution line its caller passes. No ring, no flag and no color say how near a
 * date is: the count does. With `lead` the nearest one is the featured card over the rows, and
 * counts among the five. Without items it draws nothing.
 */
export function DeadlineLedger({
  title,
  items,
  lead = false,
  caution,
  testID,
}: DeadlineLedgerProps): JSX.Element | null {
  const drawn = items.slice(0, DEADLINE_LEDGER_MAX_ROWS);
  const [nearest] = drawn;
  if (nearest === undefined) {
    return null;
  }
  const rows = lead ? drawn.slice(1) : drawn;
  return (
    <View testID={testID}>
      <SectionHeader label={title} level={2} />
      {lead ? (
        <View style={rows.length === 0 ? null : LEAD}>
          <LedgerLead key={nearest.id} item={nearest} testID={testID} />
        </View>
      ) : null}
      <View style={ROWS}>
        {rows.map((item) => (
          <LedgerRow key={item.id} item={item} testID={`${testID}-${item.id}`} />
        ))}
      </View>
      <View style={CAUTION}>
        <Text role="caption" tone="secondary">
          {caution}
        </Text>
      </View>
    </View>
  );
}
