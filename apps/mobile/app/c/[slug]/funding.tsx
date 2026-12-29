import { useLocalSearchParams } from 'expo-router';

import {
  PersonFundingScreen,
  committeesParam,
  cycleParam,
  personFundingFocus,
} from '@/features/funding';
import { loadPersonFundingPage } from '@/features/funding/components/person-funding-page-loader';
import { PersonScreen } from '@/features/profile/screens/person-screen';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function PersonFundingRoute() {
  const params = useLocalSearchParams<{
    slug: string;
    cycle?: string;
    row?: string;
    link?: string;
    none?: string;
    committees?: string;
  }>();
  const focus = personFundingFocus(params);
  const cycle = cycleParam(params.cycle);
  const committees = committeesParam(params.committees);
  const alone = (
    <RecordCatalogs warm={loadPersonFundingPage}>
      <PersonFundingScreen slug={params.slug} focus={focus} cycle={cycle} committees={committees} />
    </RecordCatalogs>
  );
  // A link to one row, one period or one topic's committees is about that line alone: it has the
  // screen with every line open. Without one the address is the person's page, open at the money.
  return focus === null && cycle === null && committees === null ? (
    <PersonScreen slug={params.slug} address={{ section: 'funding', alone }} />
  ) : (
    alone
  );
}
