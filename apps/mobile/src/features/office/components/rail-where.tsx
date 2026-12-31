import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance } from 'react-native';

import { useMapCardFullHeight } from '@/ui/components/map-card-height';
import { Skeleton } from '@/ui/components/skeleton';

import { LatePart } from './late-part';
import type { OfficeBlockProps } from './office-block';
import { partBodies } from './office-part-bodies-loader';
import { OFFICE_TEST_IDS } from './office-test-ids';

/**
 * Where the office is, under the action card of a wide page. The card's code comes with that of the
 * parts, and a block of the card's own height keeps its place until then, so nothing under it moves.
 */
export function RailWhere(block: OfficeBlockProps): JSX.Element {
  const place = useRef<ViewInstance>(null);
  const height = useMapCardFullHeight();
  return (
    // It takes the focus of a retry button that goes as it is pressed.
    <View ref={place} tabIndex={-1} testID={`${OFFICE_TEST_IDS.partBody}-where`}>
      <LatePart
        source={partBodies}
        opener={place}
        waiting={<Skeleton shape="block" height={height} />}
        testID={`${OFFICE_TEST_IDS.partBody}-where`}
      >
        {({ OfficePartBody }) => <OfficePartBody id="where" block={block} opener={place} />}
      </LatePart>
    </View>
  );
}
