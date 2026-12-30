import type { JSX, RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { Skeleton } from '@/ui/components/skeleton';

import { LatePart } from './late-part';
import type { OfficeBlockProps } from './office-block';
import { OFFICE_TEST_IDS } from './office-test-ids';

/** The list, which is asked for when somebody opens it. */
const pastList = onDemand(() => import('./office-past-list'));

/** Who held the office before (D-1166), as far as somebody is on file. */
export function OfficePastHolders({
  opener,
  ...block
}: OfficeBlockProps & { opener: RefObject<ViewInstance | null> }): JSX.Element {
  return (
    <LatePart
      source={pastList}
      opener={opener}
      waiting={<Skeleton shape="plainRow" />}
      testID={OFFICE_TEST_IDS.pastHolders}
    >
      {({ OfficePastList }) => <OfficePastList {...block} />}
    </LatePart>
  );
}
