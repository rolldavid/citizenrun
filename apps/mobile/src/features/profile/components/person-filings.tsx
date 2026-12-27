import { sentOrNull } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import { WordSpace } from '@/ui/components/fact-row';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { RowIcon } from '@/ui/components/row-icon';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { space } from '@/ui/tokens';

import { CandidacyTimeline } from './candidacy-timeline';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import { presentSeat, presentSeatSource } from './present-person';
import type { PersonFacts, PresentCtx, PresentedSeat, SeatSource } from './present-person';

const SECTION: ViewStyle = { paddingTop: space.x6 };
const MISSING: ViewStyle = { marginTop: space.x3 };
const NONE: ViewStyle = { paddingVertical: space.x3 };
// A lone tile and the lines beside it; on a narrow column the lines go under it.
const BESIDE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x4,
  rowGap: space.x2,
};
const MISSING_BESIDE: ViewStyle = { flexShrink: 1 };
// The offices held, each a row card.
const ROWS: ViewStyle = { gap: space.x2 };

/**
 * The Facts group: the dated, sourced facts of a holder or a candidate as tiles, two to a row. A
 * tile with a footing is one target that opens it. What no source gives stands under them, quietly
 * and together. Nothing is drawn for a person with no facts.
 */
function PersonFactsGroup({
  facts,
  label,
  onOpen,
}: {
  facts: PersonFacts;
  label: string;
  onOpen: (proof: FieldProofProps) => void;
}): JSX.Element | null {
  const { known, missing } = facts;
  // One tile with the quiet lines beside it is as wide as its words; else tiles share the row.
  const lone = known.length === 1 && missing.length > 0;
  if (known.length === 0 && missing.length === 0) {
    return null;
  }
  return (
    <View style={SECTION} testID={DEPTH_TEST_IDS.personFacts}>
      <SectionHeader label={label} />
      <View style={lone ? BESIDE : null}>
        {known.length === 0 ? null : (
          <FactTiles>
            {known.map(({ id, proof, ...tile }) => (
              <FactTile
                key={id}
                {...tile}
                proof={proof}
                {...(proof === null
                  ? {}
                  : {
                      onPress: () => {
                        onOpen(proof);
                      },
                    })}
              />
            ))}
          </FactTiles>
        )}
        {missing.length === 0 ? null : (
          <View style={known.length === 0 ? null : lone ? MISSING_BESIDE : MISSING}>
            {missing.map(({ id, text, testID }) => (
              <Text key={id} role="caption" tone="secondary" testID={testID}>
                {text}
              </Text>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

/**
 * One office held, as a row card that opens the office. A term with its end is longer than a line
 * on a phone, so it wraps and is never cut, and a date that was worked out says so under it. Under
 * a term that ended with no successor on file stands the source of its last day (D-1114).
 */
function SeatRow({
  seat,
  source,
  current,
  onOpenSource,
  t,
}: {
  seat: PresentedSeat;
  source: SeatSource | null;
  current: boolean;
  onOpenSource: (proof: FieldProofProps) => void;
  t: TFunction;
}): JSX.Element {
  const { row, line, note } = seat;
  const leading = <RowIcon name={current ? 'pin' : 'clock'} />;
  const said =
    line ?? t('common:ui.factTile.withCaption', { name: row.title, caption: row.subtitle });
  return (
    <View>
      <RowNameContext.Provider
        value={
          note === null ? said : t('common:ui.factTile.withCaption', { name: said, caption: note })
        }
      >
        <ListRow
          {...row}
          subtitle={
            <>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {row.subtitle}
              </Text>
              {note === null ? null : (
                <>
                  <WordSpace />
                  <Text role="caption" tone="secondary">
                    {note}
                  </Text>
                </>
              )}
            </>
          }
          leading={leading}
          form="floating"
        />
      </RowNameContext.Provider>
      {source === null ? null : (
        <SourceLink
          confidence={source.confidence}
          text={source.text}
          testID={source.testID}
          onPress={() => {
            onOpenSource(source.proof);
          }}
        />
      )}
    </View>
  );
}

export type PersonFilingsProps = {
  data: PersonReadyData;
  facts: PersonFacts;
  /** The column beside the tabs shows where the office is. */
  placeBeside: boolean;
  /** What the footings of the seats bind their actions to. */
  bind: FieldProofBind;
  /** Opens the footing of a fact. */
  onOpenProof: (proof: FieldProofProps) => void;
  t: TFunction;
  ctx: PresentCtx;
};

/**
 * What public records say of the person: the name as its source prints it where the page writes it
 * another way, the filing timeline, the facts with their footings, the offices held and where the office
 * the page is about is. The dates of the office held now stand once, in the facts.
 */
export function PersonFilings({
  data,
  facts,
  placeBeside,
  bind,
  onOpenProof,
  t,
  ctx,
}: PersonFilingsProps): JSX.Element {
  const { person, seats } = data;
  const nameAsFiled = sentOrNull(person.nameAsFiled);
  // The facts give the dates of the first office held now, each with its footing.
  const told = facts.known.some(({ id }) => id === 'since' || id === 'termEnds')
    ? seats.findIndex(({ seat }) => seat.current)
    : -1;
  return (
    <View>
      {nameAsFiled === null ? null : (
        <View testID={PERSON_TEST_IDS.nameAsFiled}>
          <Text role="caption" tone="secondary">
            {t('profile:person.nameAsFiled')}
          </Text>
          <Text role="body" selectable={true}>
            {nameAsFiled}
          </Text>
        </View>
      )}
      <CandidacyTimeline data={data} t={t} ctx={ctx} />
      <PersonFactsGroup facts={facts} label={t('profile:section.facts')} onOpen={onOpenProof} />
      <View style={SECTION}>
        <SectionHeader label={t('profile:person.seats')} />
        {seats.length === 0 ? (
          <View style={NONE}>
            <Text role="body">{t('profile:person.noSeats')}</Text>
          </View>
        ) : (
          <View style={ROWS}>
            {seats.map((item, index) => (
              // A person may have held one office twice, so the place in the list is in the key.
              <SeatRow
                key={`${item.seat.office.id}-${String(index)}`}
                seat={presentSeat(item, data.depth.seats[index] ?? null, t, ctx, index === told)}
                source={presentSeatSource(item, data.depth.seats[index] ?? null, t, ctx, bind)}
                current={item.seat.current}
                onOpenSource={onOpenProof}
                t={t}
              />
            ))}
          </View>
        )}
      </View>
      {data.where === null || placeBeside ? null : (
        <View style={SECTION}>
          <SectionHeader label={t('office:section.whereOffice')} />
          <PersonWhere where={data.where} t={t} />
        </View>
      )}
    </View>
  );
}
