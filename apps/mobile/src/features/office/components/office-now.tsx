import {
  presentHeldBy,
  presentNextDate,
  presentOpenSeat,
  presentWhereToVote,
  standsAlone,
} from '@citizenrun/shared/pages/office-top';
import type { OpenSeat } from '@citizenrun/shared/pages/office-top';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { ListRow } from '@/ui/components/list-row';
import { PersonRow } from '@/ui/components/person-row';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-block';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentHolders } from './present-office';

// Who holds it, then the date: as close as two tiles stand, over the hero's edge.
const BLOCK: ViewStyle = { gap: space.x2 + space.pip, marginTop: -size.heroOverlap };
// An open seat: the measures of a row card standing alone in a list (C-ListRow).
const SEAT: ViewStyle = {
  minHeight: size.listRowMin,
  justifyContent: 'center',
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
// What is said of the holder starts where the row's words do.
const UNDER_ROW: ViewStyle = { paddingHorizontal: space.rowPadding };
const LINK: ViewStyle = { alignItems: 'flex-start', paddingHorizontal: space.rowPadding };

/** That the seat is open and why, the holder where none can be opened, or that none is listed. It opens nothing. */
function SeatCard({ title, line, testID }: OpenSeat): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[SEAT, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
      testID={testID}
    >
      <Text role="label">{title}</Text>
      {line === null ? null : (
        <>
          <WordSpace />
          <Text role="caption" tone="secondary">
            {line}
          </Text>
        </>
      )}
    </View>
  );
}

/**
 * The page's first answer, over the hero's edge: who holds the office, and the one date that comes
 * next (D-1175). One holder is a row that leads to the person; the holders of a board are one row
 * that names the first of them and leads to them all. Where no holder is on file, one line says so.
 */
export function OfficeNow({
  data,
  t,
  ctx,
  onOpenHolders,
}: OfficeBlockProps & { onOpenHolders: () => void }): JSX.Element | null {
  const { office, officeholders } = data;
  const whereTarget = useLineTarget('label');
  const seat = presentOpenSeat(office, officeholders, t, ctx.locale);
  const [holder] = standsAlone(data)
    ? presentHolders(office, officeholders, t, ctx, data.depth, data.roles)
    : [];
  const heldBy = presentHeldBy(data, t, ctx.locale);
  const next = presentNextDate(office, t, ctx);
  const where = presentWhereToVote(office, t, ctx);
  if (seat === null && holder === undefined && heldBy === null && next === null) {
    return null;
  }
  return (
    <View style={BLOCK} testID={OFFICE_TEST_IDS.now}>
      {seat === null ? null : <SeatCard {...seat} />}
      {holder === undefined ? null : <PersonRow {...holder.person} />}
      {holder === undefined || holder.leaving === null ? null : (
        <View style={UNDER_ROW}>
          <Text role="caption" tone="secondary">
            {holder.leaving}
          </Text>
        </View>
      )}
      {heldBy === null ? null : (
        <ListRow
          form="floating"
          title={heldBy.title}
          subtitle={heldBy.line}
          trailing={{ kind: 'chevron' }}
          onPress={onOpenHolders}
          testID={OFFICE_TEST_IDS.heldBy}
        />
      )}
      {next === null ? null : (
        // A count of days follows the clock: the wrapper is what a journey's screenshot masks.
        <View {...(next.daysLeft === null ? {} : { testID: OFFICE_TEST_IDS.nextDateLive })}>
          <FactTiles>
            <FactTile
              label={next.label}
              icon="calendar"
              value={{ text: next.value, about: false }}
              valueRole="heading"
              line={next.line}
              form={next.daysLeft === null ? 'wide' : 'split'}
              daysLeft={next.daysLeft}
              testID={next.testID}
            />
          </FactTiles>
        </View>
      )}
      {where === null ? null : (
        <View style={LINK}>
          <Link
            href={where.href}
            external={true}
            drawn={whereTarget}
            testID={OFFICE_TEST_IDS.whereToVote}
          >
            <Text role="label">{where.label}</Text>
          </Link>
        </View>
      )}
    </View>
  );
}
