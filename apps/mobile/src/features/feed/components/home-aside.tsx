import { filingWindowState, formatDate, officeFilingWindow } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import { GetAppCardSlot } from '@/features/nudges';
import { DeadlineLedger } from '@/ui/components/deadline-ledger';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';
import type { HomeData } from '../view-models/home.types';
import { Suggestions } from './feed-items';

/** The rows that wait while the first module is not known. */
const WAITING_ROWS = [0, 1, 2, 3] as const;

function Waiting({ title }: { title: string }): JSX.Element {
  return (
    <View>
      <SectionHeader label={title} />
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </View>
  );
}
/**
 * The right column until its first module is known: rows without a heading, so the column stands where
 * it will. With no deadline near, the people come first: a heading drawn before that is known would
 * move up as the deadlines went.
 */
export function HomeAsideLoading(): JSX.Element {
  return (
    <View testID="feed.right-column">
      {WAITING_ROWS.map((row) => (
        <Skeleton key={row} shape="row" />
      ))}
    </View>
  );
}
/** Home's modules for the right column. The screen's frame draws the column round them. */
export function HomeAside({
  aside,
  lead,
  t,
  now,
  locale,
}: {
  aside: NonNullable<HomeData['aside']>;
  /** The nearest deadline leads as the featured card. */
  lead: boolean;
  t: TFunction;
  now: Date;
  locale: string;
}): JSX.Element {
  const { deadlines, suggestions } = aside;
  if (deadlines === 'loading') return <HomeAsideLoading />;
  const items =
    typeof deadlines === 'string'
      ? []
      : deadlines
          .flatMap(({ office, href }) => {
            const due = office.filingDeadline;
            if (!due || office.filingStatus === 'closed' || office.filingStatus === 'no_election') {
              return [];
            }
            // The list counts to the day filing closes, whether it is open yet or not.
            const filing = filingWindowState({ ...officeFilingWindow(office), opensOn: null }, now);
            if (filing.state !== 'open') return [];
            return [
              {
                id: office.id,
                daysLeft: filing.daysLeft,
                unit:
                  filing.daysLeft === 0
                    ? t('feed:aside.today')
                    : t('feed:aside.days', { count: filing.daysLeft }),
                office: office.title,
                line: t('feed:aside.deadlineLine', {
                  place: office.jurisdiction.name,
                  date: formatDate(due.date, locale, 'weekdayShort'),
                }),
                href,
              },
            ];
          })
          .slice(0, 5);
  return (
    <View testID="feed.right-column" style={{ gap: space.x6 }}>
      {items.length > 0 ? (
        <DeadlineLedger
          title={t('feed:aside.deadlines')}
          items={items}
          lead={lead}
          caution={t('common:confirmBeforeFiling')}
          testID="feed.aside-deadlines-live"
        />
      ) : null}
      {suggestions === 'loading' ? (
        <Waiting title={t('feed:aside.people')} />
      ) : suggestions !== 'error' ? (
        <Suggestions people={suggestions} placement="aside" t={t} />
      ) : null}
      {/* The last module, drawn when the registry says so; hidden, it leaves no gap. */}
      {aside.showGetAppCard ? <GetAppCardSlot /> : null}
    </View>
  );
}
