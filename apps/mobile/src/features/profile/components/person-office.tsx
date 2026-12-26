import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { WordSpace } from '@/ui/components/fact-row';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import type { FieldProofBind } from '@/ui/present/present-field-proof';

import { presentPersonOfficeRow, presentSeatSource } from './present-person';
import type { PresentCtx } from './present-person';

/**
 * The office a person holds or runs for, as a row that opens it, and under an office held the
 * source of who holds it. Nothing for a person with no office.
 */
export function PersonOffice({
  data,
  besideFilings,
  bind,
  onOpenProof,
  t,
  ctx,
}: {
  data: PersonReadyData;
  /** The filings are beside it: they say the term and name its source under the seat itself. */
  besideFilings: boolean;
  /** What the footing binds its actions to. */
  bind: FieldProofBind;
  /** Opens the footing. */
  onOpenProof: (proof: FieldProofProps) => void;
  t: TFunction;
  ctx: PresentCtx;
}): JSX.Element | null {
  const office = presentPersonOfficeRow(data, t, ctx, besideFilings);
  if (office === null) {
    return null;
  }
  const held = besideFilings ? null : office.held;
  const seat = held === null ? undefined : data.seats[held];
  const facts = held === null ? undefined : data.depth.seats[held];
  const source =
    seat === undefined || facts === undefined || facts.name === null
      ? null
      : presentSeatSource(seat, facts, t, ctx, bind);
  return (
    // What it says of the term is longer than a line on a phone, so it wraps and is never cut.
    <View>
      <RowNameContext.Provider
        value={[office.row.subtitle, office.note].reduce<string>(
          (name, caption) =>
            caption === null ? name : t('common:ui.factTile.withCaption', { name, caption }),
          office.row.title,
        )}
      >
        <ListRow
          {...office.row}
          subtitle={
            <>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {office.row.subtitle}
              </Text>
              {office.note === null ? null : (
                <>
                  <WordSpace />
                  <Text role="caption" tone="secondary">
                    {office.note}
                  </Text>
                </>
              )}
            </>
          }
          form="floating"
        />
      </RowNameContext.Provider>
      {source === null ? null : (
        <SourceLink
          confidence={source.confidence}
          text={source.text}
          testID={source.testID}
          onPress={() => {
            onOpenProof(source.proof);
          }}
        />
      )}
    </View>
  );
}
