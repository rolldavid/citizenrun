import type { JSX } from 'react';

import { RecordCatalogs } from '@/lib/record-catalogs';

import { PersonFundingScreen } from '../screens/person-funding-screen';
import { committeesParam, cycleParam, personFundingFocus } from '../view-models/route-params';
import { loadPersonFundingPage } from './person-funding-page-loader';

/** The words an address of a person's Funding may carry, as the route reads them. */
export type PersonFundingParams = {
  cycle?: string | undefined;
  row?: string | undefined;
  link?: string | undefined;
  none?: string | undefined;
  committees?: string | undefined;
};

/** The person's Funding on a screen of its own, at the line, the period or the committees named. */
export function PersonFundingAlone({
  slug,
  params,
}: {
  slug: string;
  params: PersonFundingParams;
}): JSX.Element {
  return (
    <RecordCatalogs warm={loadPersonFundingPage}>
      <PersonFundingScreen
        slug={slug}
        focus={personFundingFocus(params)}
        cycle={cycleParam(params.cycle)}
        committees={committeesParam(params.committees)}
      />
    </RecordCatalogs>
  );
}
