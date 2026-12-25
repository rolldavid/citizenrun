import type { CandidacyView, TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { FilingTimeline } from '@/ui/components/filing-timeline';
import { GroupCard } from '@/ui/components/group-card';
import { IconButton } from '@/ui/components/icon-button';
import { Link } from '@/ui/components/link';
import { Menu } from '@/ui/components/menu';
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
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x2 };
const HEAD_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const STEPS: ViewStyle = { paddingTop: space.x3 };
// The source is a target of its own: its row is as high as one. The room the row keeps under its
// words reaches into the card's own padding, so the card ends as far under it as under a step.
const SOURCE: ViewStyle = {
  marginTop: space.x2,
  marginBottom: -space.x3,
  alignItems: 'flex-start',
};
const SOURCE_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };

type GroupProps = {
  candidacy: CandidacyView;
  /** Reports this candidacy as a wrong match; null where the viewer cannot report. */
  onReport: (() => void) | null;
  t: TFunction;
  ctx: PresentCtx;
};

/**
 * One candidacy: the office as the way to its page, the election's date, the statuses the public
 * list states with their dates, and the list itself as an outside link by its site. Where the
 * viewer can report, a menu offers to say the filing is matched to the wrong person.
 */
function CandidacyGroup({ candidacy, onReport, t, ctx }: GroupProps): JSX.Element {
  const anchor = useRef<ViewInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const shown = presentCandidacy(candidacy, t, ctx);
  const menuLabel = t('profile:timeline.menu');
  return (
    <GroupCard>
      <View style={HEAD}>
        <View style={HEAD_WORDS}>
          <Text role="label">
            <Link href={shown.officeHref} testID={PERSON_TEST_IDS.candidacyOffice}>
              {shown.officeTitle}
            </Link>
          </Text>
          <Text role="caption" tone="secondary">
            {shown.electionLine}
          </Text>
        </View>
        {onReport === null ? null : (
          // The menu's anchor: a view of the button's own size, which a phone keeps in its tree.
          <View ref={anchor} collapsable={false}>
            <IconButton
              icon="more"
              size="sm"
              label={menuLabel}
              onPress={() => {
                setMenuOpen(true);
              }}
              testID={PERSON_TEST_IDS.candidacyMenu}
            />
          </View>
        )}
      </View>
      <View style={STEPS}>
        <FilingTimeline steps={shown.steps} />
      </View>
      {shown.source === null ? null : (
        <View style={SOURCE}>
          <Link
            href={shown.source.href}
            external={true}
            label={t('profile:timeline.source', { domain: shown.source.domain })}
            row={SOURCE_ROW}
            testID={PERSON_TEST_IDS.timelineSource}
          >
            <Text role="caption">
              {t('profile:timeline.source', { domain: shown.source.domain })}
            </Text>
          </Link>
        </View>
      )}
      {onReport === null ? null : (
        <Menu
          open={menuOpen}
          onClose={() => {
            setMenuOpen(false);
          }}
          anchor={anchor}
          items={[
            {
              id: 'report',
              label: t('profile:timeline.reportMatch'),
              icon: 'report',
              onSelect: onReport,
            },
          ]}
          label={menuLabel}
          testID={PERSON_TEST_IDS.matchMenu}
        />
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
  const { person, menu, report } = data;
  if (person.candidacies.length === 0) {
    return null;
  }
  return (
    <View style={SECTION} testID={PERSON_TEST_IDS.timeline}>
      <SectionHeader label={t('profile:person.timeline')} />
      <View style={GROUPS}>
        {person.candidacies.map((candidacy) => (
          <CandidacyGroup
            key={candidacy.id}
            candidacy={candidacy}
            onReport={
              menu.onReport === null
                ? null
                : () => {
                    report.onOpen({ type: 'candidacy', id: candidacy.id });
                  }
            }
            t={t}
            ctx={ctx}
          />
        ))}
      </View>
    </View>
  );
}
