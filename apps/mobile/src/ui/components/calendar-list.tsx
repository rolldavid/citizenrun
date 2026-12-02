import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { Icon } from './icon';
import { Link } from './link';
import { Rule } from './rule';
import { SectionHeader } from './section-header';
import { Text } from './text';

type CalendarDay = {
  id: string;
  /** The day of the month: "27". */
  day: string;
  /** The short weekday: "Fri". */
  weekday: string;
  event: string;
  /** What a source states of the day: a closing time. Null where none does. */
  note: string | null;
  /** An in-app path, or an outside https:// URL. */
  href: string | null;
};

export type CalendarListProps = {
  months: readonly {
    id: string;
    /** The month and its year: "November 2026". */
    label: string;
    days: readonly CalendarDay[];
  }[];
  /** The add-to-calendar or subscribe controls. */
  footer?: ReactNode;
  testID: string;
};

const MONTH_AFTER: ViewStyle = { marginTop: space.x4 };
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', paddingVertical: space.x2 };
const DAY: ViewStyle = { width: size.dayColumn, marginRight: space.x3 };
const EVENT: ViewStyle = { flex: 1, minWidth: 0 };
const NOTE: ViewStyle = { marginTop: space.x1 };
const CHEVRON: ViewStyle = { marginLeft: space.x3 };
const FOOTER: ViewStyle = { marginTop: space.x4 };

/** A sentence's last full stop, which the words said after it in a name replace. */
const LAST_STOP = /\.$/;

/**
 * One dated row: the day over its weekday, then the event over its note. Each part stands in a box
 * of its own, so a word space parts it from the next in the page's text.
 */
function DayRow({ day, testID }: { day: CalendarDay; testID: string }): JSX.Element {
  const { t } = useTranslation('common');
  const parts = (
    <>
      <View style={DAY}>
        <Text role="numeralTitle" tabular={true}>
          {day.day}
        </Text>
        <WordSpace />
        <Text role="caption" tone="secondary">
          {day.weekday}
        </Text>
        <WordSpace />
      </View>
      <View style={EVENT}>
        <Text role="label">{day.event}</Text>
        {day.note === null ? null : (
          <View style={NOTE}>
            <WordSpace />
            <Text role="caption" tone="primary">
              {day.note}
            </Text>
          </View>
        )}
      </View>
    </>
  );
  if (day.href === null) {
    return (
      <View style={ROW} testID={testID}>
        {parts}
      </View>
    );
  }
  // A link says everything its row prints, in the order it is drawn: the day, the weekday, the
  // event, then the note.
  const said = day.note === null ? day.event : `${day.event}. ${day.note.replace(LAST_STOP, '')}`;
  return (
    <Link
      href={day.href}
      external={day.href.startsWith('https://')}
      variant="bare"
      label={t('ui.calendar.day', { event: said, weekday: day.weekday, day: day.day })}
      testID={testID}
    >
      <View style={ROW}>
        {parts}
        <View style={CHEVRON}>
          <Icon name="chevronRight" size="small" tone="secondary" />
        </View>
      </View>
    </Link>
  );
}

/**
 * C-CalendarList: the run plan's deadline calendar. Dated rows under month heads, a soft rule
 * between the rows of a month, and the caller's footer last. Never a month grid, never a day
 * count, and never a time the caller did not give.
 */
export function CalendarList({ months, footer, testID }: CalendarListProps): JSX.Element {
  return (
    <View testID={testID}>
      {months.map((month, place) => (
        <View key={month.id} style={place === 0 ? null : MONTH_AFTER}>
          <SectionHeader label={month.label} level={3} />
          {month.days.map((day, row) => (
            <View key={day.id}>
              {row === 0 ? null : <Rule variant="soft" />}
              <DayRow day={day} testID={`${testID}-${day.id}`} />
            </View>
          ))}
        </View>
      ))}
      {footer === undefined ? null : (
        <View style={months.length === 0 ? null : FOOTER}>{footer}</View>
      )}
    </View>
  );
}
