import { holdersNotKnownText, seatsNotKnown, sentOrNull } from '@citizenrun/shared';
import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { TrackRecordBlock } from '@/features/track-record';
import { knownTrackRecordOf } from '@/lib/view-models/listed-money';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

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

const ENTRENCHED: ViewStyle = { marginTop: space.x2 };
// A caption under a holder's row starts where the row's words start being read: at the row's edge.
const UNDER_ROW: ViewStyle = { paddingHorizontal: space.rowPadding };

/**
 * Block 10: who holds the office now, every person the same row card: the party as a word in a
 * neutral tag, the year the holder took the seat and the day the term ends (D-944). Under a holder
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
 * (D-1111).
 */
export function OfficeHolders({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const ended = sentOrNull(data.office.endedOn) !== null;
  const notKnown = holdersNotKnownText(
    data.office,
    ended ? 0 : (sentOrNull(data.office.holdersNotKnown) ?? 0),
    t,
  );
  const holders = presentHolders(data.office, data.officeholders, t, ctx, page, data.depth);
  const sources = presentHolderSources(holders, t, ctx, page.openProof);
  const gaps = presentHolderGaps(
    data.officeholders.map(({ holder }) => holder),
    ended,
    t,
  );
  const incoming = presentIncoming(data.office, t, ctx, page);
  const unnamed = presentUnnamedSeats(data.office, t, ctx, page);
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
  return (
    <View>
      <SectionHeader
        label={ended ? t('office:section.holdersLast') : t('office:section.holders')}
      />
      <View style={ROWS}>
        {holders.map(({ person: row, retention, leaving }, index) => {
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
      {seatsNotKnown(data.office) ? (
        <View style={ENTRENCHED}>
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.seatsNotKnown}>
            {ended ? t('office:holder.seatsNotKnownEnded') : t('office:holder.seatsNotKnown')}
          </Text>
        </View>
      ) : null}
      {notKnown === null ? null : (
        <View style={ENTRENCHED}>
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.holdersNotKnown}>
            {notKnown}
          </Text>
        </View>
      )}
      {gaps === null ? null : (
        <View style={ENTRENCHED}>
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.holderGaps}>
            {gaps}
          </Text>
        </View>
      )}
      {!ended && data.office.entrenched === true ? (
        <View style={ENTRENCHED}>
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.holderEntrenched}>
            {t('office:holder.entrenched')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
