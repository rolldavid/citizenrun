import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { Button } from '@/ui/components/button';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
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
  /** It is the column beside the tabs; else it stands under them. */
  column: boolean;
  /** Record or Funding is on the screen: the page does not offer the claim beside it. */
  besideMoney: boolean;
  /** Filings is on the screen: it names the office itself, with its dates. */
  besideFilings: boolean;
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
 * Whether the page has a column beside it at expanded: the map of the office's place makes one, and so
 * do the campaign's links and the viewer's issues. The one quiet button of a claim makes none: the
 * page is then one column, laid out as on a phone.
 */
export function hasPersonColumn(data: PersonReadyData, support: PersonSupport | null): boolean {
  return (
    data.where !== null ||
    support !== null ||
    (data.positions !== null && data.person.retiredAt === null)
  );
}

/** Whether anything stands in the column, or under the tabs, where the place of the office does not. */
export function hasPersonAside(
  data: PersonReadyData,
  support: PersonSupport | null,
  besideMoney: boolean,
  column: boolean,
): boolean {
  return column
    ? hasPersonColumn(data, support)
    : support !== null ||
        offersClaim(data, besideMoney) ||
        (data.positions !== null && data.person.retiredAt === null);
}

/**
 * What stands beside a person's tabs in a column, and under them elsewhere: in the column the office
 * as a row with the source of who holds it and, on every tab, the map of where it is; the campaign's
 * links with their source, "Claim this profile" as one quiet button, and where the person stands on
 * the viewer's issues. The filings name the office themselves, so beside them it is not said again.
 */
export function PersonAside({
  data,
  support,
  column,
  besideMoney,
  besideFilings,
  stale,
  bind,
  onOpenProof,
  t,
  ctx,
}: PersonAsideProps): JSX.Element {
  const { person, claim } = data;
  const claims = offersClaim(data, besideMoney);
  return (
    <View style={column ? STACK : UNDER_TABS} testID={PERSON_TEST_IDS.aside}>
      {/* Elsewhere the office stands above what the tab shows, and the map of it in the filings. */}
      {column && !besideFilings ? (
        <PersonOffice data={data} bind={bind} onOpenProof={onOpenProof} t={t} ctx={ctx} />
      ) : null}
      {column ? <PersonWhere where={data.where} t={t} /> : null}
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
