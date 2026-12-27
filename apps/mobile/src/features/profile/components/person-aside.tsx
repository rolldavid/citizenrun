import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { Button } from '@/ui/components/button';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { space } from '@/ui/tokens';

import { PersonOffice } from './person-office';
import { PersonPositionsGroup } from './person-positions';
import { PersonSupportLinks } from './person-support';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import type { PersonSupport, PresentCtx } from './present-person';

const STACK: ViewStyle = { gap: space.x3 };
const UNDER_TABS: ViewStyle = { ...STACK, paddingTop: space.x8 };

// The button's words stand in from its edge: they start on the column's own.
const CLAIM: ViewStyle = { alignItems: 'flex-start', marginLeft: -space.x2 };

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

/** Whether the page offers the viewer to claim it. */
function offersClaim({ person, claim }: PersonReadyData, besideMoney: boolean): boolean {
  return claim !== null && claim.status === 'none' && person.retiredAt === null && !besideMoney;
}

/**
 * Whether the page has a column beside it: with nothing but the office to stand there it is one
 * column, and the office stands under the tabs as on a phone.
 */
export function hasPersonAside(
  data: PersonReadyData,
  support: PersonSupport | null,
  besideMoney: boolean,
): boolean {
  return (
    data.where !== null ||
    support !== null ||
    offersClaim(data, besideMoney) ||
    (data.positions !== null && data.person.retiredAt === null)
  );
}

/**
 * What stands beside a person's tabs at expanded, and under them elsewhere: where the office is, at
 * expanded the office as a row with the source of who holds it, the campaign's links with their
 * source, "Claim this profile" as one quiet button, and where the person stands on the viewer's
 * issues. The filings name the office themselves, so beside them it is not said again.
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
  const claims = offersClaim(data, besideMoney);
  return (
    <View style={expanded ? STACK : UNDER_TABS} testID={PERSON_TEST_IDS.aside}>
      <PersonWhere where={data.where} still={settling} t={t} />
      {/* Elsewhere the office stands above what the tab shows. */}
      {expanded && !besideFilings ? (
        <PersonOffice data={data} bind={bind} onOpenProof={onOpenProof} t={t} ctx={ctx} />
      ) : null}
      {support === null ? null : <PersonSupportLinks support={support} />}
      {claims && claim !== null ? (
        <View style={CLAIM}>
          <Button
            variant="quiet"
            label={stale ? t('common:states.offlineAction') : t('profile:person.claim')}
            disabled={stale}
            onPress={claim.onOpen}
            testID={PERSON_TEST_IDS.claim}
          />
        </View>
      ) : null}
      {/* Another person's page starts with every summary closed. */}
      <PersonPositionsGroup key={`positions:${person.id}`} data={data} t={t} ctx={ctx} />
    </View>
  );
}
