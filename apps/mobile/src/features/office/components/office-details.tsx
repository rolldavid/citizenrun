import type { OfficePartHead } from '@citizenrun/shared/pages/office-parts';
import { officePartHeads } from '@citizenrun/shared/pages/office-parts';
import type { JSX, RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';

import { LatePart } from './late-part';
import type { OfficeBlockProps } from './office-block';
import { partBodies } from './office-part-bodies-loader';
import { OFFICE_TEST_IDS } from './office-test-ids';

/** One part of the page behind a section link: its closed head, and how it is drawn once it is open. */
export type OfficePart = OfficePartHead & {
  draw: (opener: RefObject<ViewInstance | null>) => JSX.Element;
};

/**
 * The parts of the office's page behind their links. `mapped`: the map stands beside the page
 * already, so it is no part of its own.
 */
export function officeParts(block: OfficeBlockProps, mapped: boolean): OfficePart[] {
  const { data, t, ctx } = block;
  return officePartHeads(data.office, data.depth, t, ctx, data.pastHolders.total)
    .filter(({ id }) => id !== 'where' || !mapped)
    .map((head) => ({
      ...head,
      draw: (opener) => (
        <LatePart
          source={partBodies}
          opener={opener}
          waiting={<Skeleton shape="plainRow" />}
          testID={`${OFFICE_TEST_IDS.partBody}-${head.id}`}
        >
          {({ OfficePartBody }) => <OfficePartBody id={head.id} block={block} opener={opener} />}
        </LatePart>
      ),
    }));
}
