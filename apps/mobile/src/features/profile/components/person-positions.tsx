import type { TFunction } from '@citizenrun/shared';
import { useCallback, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { GroupCard } from '@/ui/components/group-card';
import { PositionSummary } from '@/ui/components/position-summary';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import { presentPersonPositions } from './present-person';
import type { PresentCtx } from './present-person';

export type PersonPositionsProps = {
  data: PersonReadyData;
  t: TFunction;
  ctx: PresentCtx;
};

const SECTION: ViewStyle = { paddingTop: space.x4 };
// A column of reading text at the page's left, as the Record and Funding under it are; one card
// for each issue, the cards of the one section a step apart.
const CARDS: ViewStyle = {
  alignSelf: 'stretch',
  width: '100%',
  maxWidth: size.longForm,
  gap: space.x3,
};
const NONE: ViewStyle = { paddingVertical: space.x3, maxWidth: size.longForm };

/** Stands where C-PositionSummary asks for a handler: an outside link opens itself. */
function nothing(): void {
  // No control calls it.
}

/**
 * "On your issues" (D-943, D-948): where the person stands on each of the viewer's issues, one
 * card to an issue, the starred ones first. Each is one sentence with what it is based on and who
 * wrote it, and the words it rests on one press away. Every person gets the same group in the same
 * form, whoever wrote a summary and whatever it says: nothing is tinted, tagged or scored. Where
 * no issue has anything to summarize, one sentence says so; nothing is drawn while the summaries
 * are switched off.
 */
export function PersonPositionsGroup({ data, t, ctx }: PersonPositionsProps): JSX.Element | null {
  // The issues whose quotes are open: each opens and closes by itself, so nothing above moves.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set<string>());
  const onToggle = useCallback((issueId: string): void => {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(issueId)) {
        next.add(issueId);
      }
      return next;
    });
  }, []);
  const shown = presentPersonPositions(data, t, ctx, { open, onToggle, onOpenLink: nothing });
  if (shown === null) {
    return null;
  }
  return (
    <View style={SECTION} testID={PERSON_TEST_IDS.positions}>
      <SectionHeader label={t('profile:section.positions')} />
      {shown.kind === 'none' ? (
        <View style={NONE}>
          <Text role="body" testID={PERSON_TEST_IDS.positionsNone}>
            {shown.text}
          </Text>
        </View>
      ) : (
        <View style={CARDS}>
          {shown.summaries.map((summary) => (
            <GroupCard key={summary.testID}>
              <PositionSummary {...summary} />
            </GroupCard>
          ))}
        </View>
      )}
    </View>
  );
}
