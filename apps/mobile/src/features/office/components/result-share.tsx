import { typeRoles } from '@citizenrun/shared';
import type { OfficeDetail, ResultView } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ShareButton } from '@/features/share';
import { size } from '@/ui/tokens';

import { OFFICE_TEST_IDS } from './office-test-ids';

/**
 * Whether a past result can be shared. A primary cannot, nor its runoff: a card of it would say that
 * its winner won the office. An office that has ended is not shared either.
 */
export function canShareResult(
  office: Pick<OfficeDetail, 'retiredAt' | 'endedOn'>,
  result: Pick<ResultView, 'kind'>,
): boolean {
  return (
    office.retiredAt === null &&
    office.endedOn === null &&
    result.kind !== 'primary' &&
    result.kind !== 'primary_runoff'
  );
}

// In the head of its section the icon stands over the head's own line and never makes it higher, so
// nothing under the head moves when the icon comes.
const IN_HEAD: ViewStyle = {
  marginVertical: Math.min(0, (typeRoles.eyebrow.lineHeight - size.buttonSmall) / 2),
};

/** The share icon of one past result, named with its election. */
export function ResultShare({
  office,
  result,
  name,
  place,
  onOpened,
}: {
  office: Pick<OfficeDetail, 'slug'>;
  result: Pick<ResultView, 'id'>;
  /** "General election, November 5, 2024". */
  name: string;
  /** In the head of the section for its newest result, or in the footing of one result. */
  place: 'section' | 'footing';
  onOpened?: () => void;
}): JSX.Element {
  const button = (
    <ShareButton
      target={{ type: 'result', key: result.id, path: `/office/${office.slug}` }}
      name={name}
      size="sm"
      {...(onOpened === undefined ? {} : { onOpened })}
      testID={place === 'section' ? OFFICE_TEST_IDS.resultsShare : OFFICE_TEST_IDS.resultShare}
    />
  );
  return place === 'section' ? <View style={IN_HEAD}>{button}</View> : button;
}
