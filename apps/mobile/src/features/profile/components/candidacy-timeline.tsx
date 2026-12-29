import type { PersonCandidacyView, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { FilingTimeline } from '@/ui/components/filing-timeline';
import { GroupCard } from '@/ui/components/group-card';
import { Link } from '@/ui/components/link';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import { presentCandidacy } from './present-person';
import type { PresentCtx } from './present-person';

export type CandidacyTimelineProps = {
  data: PersonReadyData;
  t: TFunction;
  ctx: PresentCtx;
};

const SECTION: ViewStyle = { paddingTop: space.x4 };
// One candidacy stands clear of the next.
const GROUPS: ViewStyle = { gap: space.x6 };
const STEPS: ViewStyle = { paddingTop: space.x3 };
// The way to the results is a target of its own. The room it keeps under its words reaches into the
// card's own padding, so the card ends as far under it as under a step.
const WAY: ViewStyle = { marginTop: space.x2, marginBottom: -space.x3, alignItems: 'flex-start' };
const WAY_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };

type GroupProps = {
  candidacy: PersonCandidacyView;
  t: TFunction;
  ctx: PresentCtx;
};

/**
 * One candidacy: the office as the way to its page, the election's date, the statuses the public
 * list states with their dates, and the way to the office's results where they list this race.
 */
function CandidacyGroup({ candidacy, t, ctx }: GroupProps): JSX.Element {
  const shown = presentCandidacy(candidacy, t, ctx);
  return (
    <GroupCard>
      <View>
        <Text role="label">
          <Link href={shown.officeHref} testID={PERSON_TEST_IDS.candidacyOffice}>
            {shown.officeTitle}
          </Link>
        </Text>
        <Text role="caption" tone="secondary">
          {shown.electionLine}
        </Text>
        {shown.filedLine === null ? null : (
          <Text role="caption" tone="secondary">
            {shown.filedLine}
          </Text>
        )}
      </View>
      <View style={STEPS}>
        <FilingTimeline steps={shown.steps} />
      </View>
      {shown.results === null ? null : (
        <View style={WAY}>
          <Link
            href={shown.results.href}
            label={shown.results.label}
            row={WAY_ROW}
            testID={PERSON_TEST_IDS.candidacyResults}
          >
            <Text role="caption">{shown.results.text}</Text>
          </Link>
        </View>
      )}
    </GroupCard>
  );
}

/**
 * The filing timeline: every candidacy of the person, the newest election first, each with the
 * statuses it has reached. A status the list does not state is not drawn (D-325). Nothing is
 * drawn for a person with no candidacy.
 */
export function CandidacyTimeline({ data, t, ctx }: CandidacyTimelineProps): JSX.Element | null {
  const { person } = data;
  if (person.candidacies.length === 0) {
    return null;
  }
  return (
    <View style={SECTION} testID={PERSON_TEST_IDS.timeline}>
      <SectionHeader label={t('profile:person.timeline')} />
      <View style={GROUPS}>
        {person.candidacies.map((candidacy) => (
          <CandidacyGroup key={candidacy.id} candidacy={candidacy} t={t} ctx={ctx} />
        ))}
      </View>
    </View>
  );
}
