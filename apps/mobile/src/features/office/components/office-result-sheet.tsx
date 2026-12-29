import type { CardContext } from '@citizenrun/cards';
import type { OfficeDetail, ResultView, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { OfficeResultPeople } from './office-result-people';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentNoVote } from './present-no-vote';
import { presentResultPeople, resultName, seatWords } from './present-office-scores';
import { ResultShare, canShareResult } from './result-share';

const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const NO_VOTE: ViewStyle = { marginTop: space.x3 };
const SCROLL: ViewStyle = { flexShrink: 1 };

/** Everyone who ran in one past election, by votes: its name, the seat it was for, and the way to share it. */
export function OfficeResultSheet({
  office,
  result,
  open,
  share,
  onClose,
  t,
  ctx,
}: {
  office: OfficeDetail;
  result: ResultView;
  open: boolean;
  /** Whether a result can be shared from here at all. */
  share: boolean;
  onClose: () => void;
  t: TFunction;
  ctx: CardContext;
}): JSX.Element {
  const name = resultName(result, t, ctx);
  const seat = seatWords(result, t);
  const noVote = presentNoVote(result, t);
  return (
    <Sheet open={open} onClose={onClose} label={name} testID={OFFICE_TEST_IDS.resultSheet}>
      <View style={HEAD}>
        <View style={WORDS}>
          <Text role="heading" heading={2}>
            {name}
          </Text>
          {seat === null ? null : (
            <Text role="body" tone="secondary" testID={OFFICE_TEST_IDS.resultSheetSeat}>
              {seat}
            </Text>
          )}
        </View>
        {share && canShareResult(office, result) ? (
          <ResultShare office={office} result={result} name={name} onStands={onClose} />
        ) : null}
      </View>
      <ScrollView
        style={[SCROLL, ROW_ROOM.area]}
        contentContainerStyle={ROW_ROOM.content}
        showsVerticalScrollIndicator={false}
      >
        {noVote === null ? null : (
          <View style={NO_VOTE}>
            <Text role="body">{noVote}</Text>
          </View>
        )}
        <OfficeResultPeople {...presentResultPeople(office, result, t, ctx)} />
      </ScrollView>
    </Sheet>
  );
}
