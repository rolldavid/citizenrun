import {
  formatNumber,
  holdersNotKnownText,
  saysSeatsNotKnown,
  sentOrNull,
  lastRacesBearOut,
} from '@citizenrun/shared';
import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { TrackRecordBlock } from '@/features/track-record';
import { knownTrackRecordOf } from '@/lib/view-models/listed-money';
import { GroupCard } from '@/ui/components/group-card';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { FoldControl, useFold } from './fold';
import { FactGrid, ROWS } from './office-facts';
import { OfficeFundingPointer } from './office-funding-pointer';
import { OfficePersonDepth } from './office-person-depth';
import { OfficeRecordPointer } from './office-record-pointer';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentHolderGaps } from './present-holder-gaps';
import { presentHolderSources } from './present-holder-sources';
import { presentHolders } from './present-office';
import type { Fact } from './present-office';
import { presentIncoming } from './present-office-incoming';
import { presentCash } from './present-office-scores';
import { presentUnnamedSeats } from './present-unnamed-seats';

// What is said of the holders together stands under their rows as one group of captions.
const NOTES: ViewStyle = { marginTop: space.x3, gap: space.x1 };
const ALONE: ViewStyle = { gap: space.x1 };
/** The holders a long list opens with. */
const FIRST_HOLDERS = 4;
// A caption under a holder's row starts where the row's words start being read: at the row's edge.
const UNDER_ROW: ViewStyle = { paddingHorizontal: space.rowPadding };

/**
 * Block 10: who holds the office now, every person the same row card: the party as a word in a
 * neutral tag, what they do inside the body under the name (D-1166), the year the holder took the seat and the day the term ends (D-944). Under a holder
 * who next faces a vote to be kept, the line that says so, and under one who has reached the term
 * limit or is not running, the line that says that over its source; under a holder whose name, dates or
 * party have a source, the row that names it and opens their footing. A source that several
 * holders share is said once, under them all (D-1140). Under a holder, their votes and money as
 * far as each is known, by one rule for everyone, and once under them all of how many they are not
 * known (INV-76). Under a holder with campaign cash on record, the cash and the day it was
 * reported, which opens the report; under a holder with a funding line, that line, the same words
 * for each. Under them all, the one line that says nobody has run against the holder in years, when
 * that is so, for each reason why seats have no name a tile that opens its proof, the one that says how
 * many seats have a holder nobody can name, and the one that says
 * the number of seats is not known (D-1111). Under a holder's row and the lines that belong to it,
 * the control that opens their positions on the viewer's issues, where they have any (D-943). After
 * the holders, whoever was elected and does not hold the office yet, with the first day and the
 * page of the result (D-1134). Once the government has ended the block says who held it last
 * (D-1111). A long list opens with its first rows and one button shows them all.
 */
export function OfficeHolders({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const ended = sentOrNull(data.office.endedOn) !== null;
  const notKnown = holdersNotKnownText(
    data.office,
    ended ? 0 : (sentOrNull(data.office.holdersNotKnown) ?? 0),
    t,
  );
  const holders = presentHolders(
    data.office,
    data.officeholders,
    t,
    ctx,
    page,
    data.depth,
    data.roles,
  );
  const sources = presentHolderSources(holders, t, ctx, page.openProof);
  const gaps = presentHolderGaps(
    data.officeholders.map(({ holder }) => holder),
    ended,
    t,
  );
  const incoming = presentIncoming(data.office, t, ctx, page);
  const unnamed = presentUnnamedSeats(data.office, t, ctx, page);
  const fold = useFold(holders.length, FIRST_HOLDERS);
  // In the order of the rows: a holder's cash, or null for a holder with none on record.
  const cash = data.officeholders.map(({ holder }): Fact | null => {
    const value = presentCash(holder, t, ctx);
    if (value === null) {
      return null;
    }
    const { cashSourceUrl } = holder;
    return {
      key: 'cashOnHandCents',
      label: t('office:holder.cash'),
      value,
      testID: `${OFFICE_TEST_IDS.field}-cashOnHandCents`,
      ...(cashSourceUrl === null
        ? {}
        : {
            onPress: () => {
              data.onOpenSource(cashSourceUrl);
            },
          }),
    };
  });
  const notes = [
    {
      testID: OFFICE_TEST_IDS.seatsNotKnown,
      text: !saysSeatsNotKnown(data.office)
        ? null
        : ended
          ? t('office:holder.seatsNotKnownEnded')
          : t('office:holder.seatsNotKnown'),
    },
    { testID: OFFICE_TEST_IDS.holdersNotKnown, text: notKnown },
    { testID: OFFICE_TEST_IDS.holderGaps, text: gaps },
    {
      testID: OFFICE_TEST_IDS.holderEntrenched,
      text:
        ended || data.office.entrenched !== true
          ? null
          : lastRacesBearOut(data.office.results)
            ? t('office:holder.entrenched')
            : t('office:holder.entrenchedNoneListed'),
    },
  ].flatMap(({ testID, text }) => (text === null ? [] : [{ testID, text }]));
  const people = holders.length + (incoming?.people.length ?? 0);
  return (
    <View>
      <SectionHeader
        label={ended ? t('office:section.holdersLast') : t('office:section.holders')}
      />
      <View style={people === 0 ? null : ROWS}>
        {holders.slice(0, fold.shown).map(({ person: row, retention, leaving, role }, index) => {
          const source = sources.own[index] ?? null;
          const reported = cash[index] ?? null;
          const holder = data.officeholders[index]?.holder;
          const figures = holder !== undefined && knownTrackRecordOf(holder) !== null;
          return (
            <Fragment key={row.testID}>
              <PersonRow {...row} />
              {retention === null ? null : (
                <View style={UNDER_ROW}>
                  <Text role="caption" tone="secondary">
                    {retention}
                  </Text>
                </View>
              )}
              {leaving === null ? null : <SourceLink {...leaving} />}
              {role === null ? null : <SourceLink {...role} />}
              {source === null ? null : <SourceLink {...source} />}
              {holder === undefined ? null : (
                <TrackRecordBlock
                  row={holder}
                  name={holder.person.name}
                  ctx={ctx}
                  form="row"
                  knownOnly={true}
                  testID={OFFICE_TEST_IDS.trackRecord}
                />
              )}
              {holder === undefined ? null : (
                <OfficePersonDepth
                  data={data}
                  t={t}
                  ctx={ctx}
                  index={index}
                  person={holder.person}
                  href={data.officeholders[index]?.entry.href ?? null}
                />
              )}
              <OfficeRecordPointer
                item={holder}
                slug={holder?.person.slug}
                underFigures={figures}
                t={t}
              />
              <OfficeFundingPointer
                item={holder}
                slug={holder?.person.slug}
                underFigures={figures}
                t={t}
              />
              {reported === null ? null : <FactGrid rows={[reported]} />}
            </Fragment>
          );
        })}
      </View>
      <FoldControl
        fold={fold}
        total={formatNumber(holders.length, ctx.locale)}
        t={t}
        testID={OFFICE_TEST_IDS.holdersShowAll}
      />
      <View style={people === 0 ? null : ROWS}>
        {sources.shared.map((source) => (
          <SourceLink key={source.testID} {...source} />
        ))}
        {unnamed.map((fact) => (
          <FactGrid key={fact.testID} rows={[fact]} />
        ))}
        {incoming?.people.map((row) => (
          <PersonRow key={row.testID} {...row} />
        ))}
        {incoming === null || incoming.source === null ? null : <SourceLink {...incoming.source} />}
      </View>
      {notes.length === 0 ? null : people === 0 ? (
        // Nobody can be named: the words are the section's own, on a card as its rows are.
        <GroupCard>
          <View style={ALONE}>
            {notes.map(({ text, testID }) => (
              <Text key={testID} role="body" testID={testID}>
                {text}
              </Text>
            ))}
          </View>
        </GroupCard>
      ) : (
        <View style={NOTES}>
          {notes.map(({ text, testID }) => (
            <Text key={testID} role="caption" tone="secondary" testID={testID}>
              {text}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}
