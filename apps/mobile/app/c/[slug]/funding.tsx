import { useLocalSearchParams } from 'expo-router';
import type { JSX } from 'react';

import type { PersonFundingParams } from '@/features/funding/components/person-funding-alone';
import { useFundingAlone } from '@/features/funding/components/person-funding-alone-loader';
// Its own module: the feature's index carries what the menu reads as well.
import { discussSlot } from '@/features/messages/components/discuss-entry';
import { SectionAlone } from '@/features/profile/components/section-alone';
import { PersonScreen } from '@/features/profile/screens/person-screen';

function Alone({ slug, params }: { slug: string; params: PersonFundingParams }): JSX.Element {
  return (
    <SectionAlone load={useFundingAlone()}>
      {(parts) => <parts.PersonFundingAlone slug={slug} params={params} />}
    </SectionAlone>
  );
}

/**
 * The person's page, open at the money. An address that names one row, one period or one topic's
 * committees is about that line alone: it has the screen with every line open.
 */
export default function PersonFundingRoute() {
  const { slug, cycle, row, link, none, committees } = useLocalSearchParams<
    PersonFundingParams & { slug: string }
  >();
  const params = { cycle, row, link, none, committees };
  const alone = <Alone slug={slug} params={params} />;
  return Object.values(params).some((each) => each !== undefined) ? (
    alone
  ) : (
    <PersonScreen slug={slug} address={{ section: 'funding', alone }} discuss={discussSlot} />
  );
}
