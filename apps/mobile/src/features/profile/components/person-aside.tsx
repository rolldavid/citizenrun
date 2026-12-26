import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { Button } from '@/ui/components/button';
import { WordSpace } from '@/ui/components/fact-row';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { space } from '@/ui/tokens';

import { PersonPositionsGroup } from './person-positions';
import { PersonSupportLinks } from './person-support';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import { presentPersonOfficeRow, presentPersonOrigin, presentSeatSource } from './present-person';
import type { PersonSupport, PresentCtx } from './present-person';

const STACK: ViewStyle = { gap: space.x3 };
const UNDER_TABS: ViewStyle = { ...STACK, paddingTop: space.x8 };

export type PersonAsideProps = {
  data: PersonReadyData;
  support: PersonSupport | null;
  /** Record or Funding is on the screen: the page does not offer the claim beside it. */
  besideMoney: boolean;
  /** Filings is on the screen: it names the office itself, with its dates. */
  besideFilings: boolean;
  /** The posts over it are still on their way, and the page is laid out again when they come. */
  settling: boolean;
  /** Shown from the cache with no connection: a claim cannot be made. */
  stale: boolean;
  /** What the footing of the office held binds its actions to. */
  bind: FieldProofBind;
  /** Opens the footing of the office held. */
  onOpenProof: (proof: FieldProofProps) => void;
  t: TFunction;
  ctx: PresentCtx;
};

/**
 * What stands beside a person's tabs at expanded, and under them elsewhere: where the office is,
 * the office as a row with the source of who holds it, where the page came from, the campaign's
 * links with their source, and where the person stands on the viewer's issues. "Claim this profile"
 * is one quiet button under the words that say the page is a public record.
 */
export function PersonAside({
  data,
  support,
  besideMoney,
  besideFilings,
  settling,
  stale,
  bind,
  onOpenProof,
  t,
  ctx,
}: PersonAsideProps): JSX.Element {
  const expanded = useBreakpoint().breakpoint === 'expanded';
  const { person, claim } = data;
  // Under the filings the row would repeat what stands right above it.
  const office = besideFilings && !expanded ? null : presentPersonOfficeRow(data, t, ctx);
  // The filings name the source under the seat itself, so it is not said twice.
  const held = besideFilings ? null : (office?.held ?? null);
  const seat = held === null ? undefined : data.seats[held];
  const facts = held === null ? undefined : data.depth.seats[held];
  const source =
    seat === undefined || facts === undefined || facts.name === null
      ? null
      : presentSeatSource(seat, facts, t, ctx, bind);
  // Elsewhere the header says it, where it is read first.
  const origin = expanded ? presentPersonOrigin(data, t) : null;
  const claims =
    claim !== null && claim.status === 'none' && person.retiredAt === null && !besideMoney;
  return (
    <View style={expanded ? STACK : UNDER_TABS} testID={PERSON_TEST_IDS.aside}>
      <PersonWhere where={data.where} still={settling} t={t} />
      {office === null ? null : (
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
      )}
      {support === null ? null : <PersonSupportLinks support={support} />}
      {origin === null ? null : (
        <Text role="caption" tone="secondary" testID={PERSON_TEST_IDS.unclaimedNote}>
          {origin}
        </Text>
      )}
      {claims ? (
        <Button
          variant="quiet"
          label={stale ? t('common:states.offlineAction') : t('profile:person.claim')}
          disabled={stale}
          onPress={claim.onOpen}
          testID={PERSON_TEST_IDS.claim}
        />
      ) : null}
      {/* Another person's page starts with every summary closed. */}
      <PersonPositionsGroup key={`positions:${person.id}`} data={data} t={t} ctx={ctx} />
    </View>
  );
}
