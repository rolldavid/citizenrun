import type { CardContext } from '@citizenrun/cards';
import type { ElectionView, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { FactRow } from '@/ui/components/fact-row';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { SectionHeader } from '@/ui/components/section-header';
import { Sheet } from '@/ui/components/sheet';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentTracks } from './present-office';
import type { OfficePageActions, RunStepProps } from './present-office';
import { SHEET_SCROLL_CONTENT, useSheetScroll } from './sheet-scroll';

export type TracksSheetProps = {
  open: boolean;
  onClose: () => void;
  /** The next election; null draws the sentence that says the steps are not known. */
  election: ElectionView | null;
  /** Every step onto the ballot, in order, where they are sent: they lead the sheet. */
  steps: readonly RunStepProps[];
  t: TFunction;
  ctx: CardContext;
  onOpenSources: OfficePageActions['openSources'];
};

const DETENTS = ['content', 'full'] as const;
const TRACK: ViewStyle = { marginTop: space.x4 };
const STEP_HEAD: ViewStyle = { gap: space.x1, paddingBottom: space.x1 };
const FORM_LINE = { role: 'label' } as const;
// A row may end its target right over the link. The site's name under it is part of the link's own.
const FORM_ROOM = { top: 0 };
const NONE: ViewStyle = { paddingVertical: space.x3 };
const CAUTION: ViewStyle = { marginTop: space.x6 };
const RUN_HINT: ViewStyle = { marginTop: space.x2 };

/**
 * The filing steps: every step onto the ballot in order, where the steps are sent, each with its
 * day, what it asks, its form and its own source (D-945); then each way onto the ballot with its
 * dates, what it asks and its own source. It ends with the caution line, then one quiet line that
 * points to Run. A source row opens its footing or the sources sheet in this one's place.
 */
export function TracksSheet({
  open,
  onClose,
  election,
  steps: runSteps,
  t,
  ctx,
  onOpenSources,
}: TracksSheetProps): JSX.Element {
  const formTarget = useLineTarget('label', 'text');
  const scroller = useSheetScroll(open);
  const steps = presentTracks(election, t, ctx, { openSources: onOpenSources });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('office:filing.stepsTitle')}
      detents={DETENTS}
      testID={OFFICE_TEST_IDS.stepsSheet}
    >
      <ScrollView
        style={scroller}
        contentContainerStyle={SHEET_SCROLL_CONTENT}
        showsVerticalScrollIndicator={false}
      >
        {runSteps.map((step, index) => (
          <View key={step.key} style={index === 0 ? null : TRACK} testID={step.testID}>
            <View style={STEP_HEAD}>
              <Text role="label" heading={3}>
                {step.title}
              </Text>
              {step.due === null ? null : (
                <Text role="caption" tone="secondary">
                  {step.due}
                </Text>
              )}
            </View>
            {step.rows.map(({ key, ...row }) => (
              <FactRow key={key} {...row} />
            ))}
            {step.form === null ? null : (
              <View>
                <Link
                  href={step.form.url}
                  external={true}
                  line={FORM_LINE}
                  drawn={formTarget}
                  room={FORM_ROOM}
                  testID={step.form.testID}
                >
                  {step.form.label}
                </Link>
                <View pointerEvents="none">
                  <Text role="meta" tone="secondary" selectable={true}>
                    {step.form.host}
                  </Text>
                </View>
              </View>
            )}
            {step.source === null ? null : <SourceLink {...step.source} />}
          </View>
        ))}
        {steps.none === null || runSteps.length > 0 ? null : (
          <View style={NONE}>
            <Text role="body">{steps.none}</Text>
          </View>
        )}
        {steps.tracks.map((track, index) => (
          <View key={track.key} style={index === 0 && runSteps.length === 0 ? null : TRACK}>
            <SectionHeader label={track.name} level={3} />
            {track.rows.map(({ key, ...row }) => (
              <FactRow key={key} {...row} />
            ))}
            <SourceLink {...track.source} />
          </View>
        ))}
        <View style={CAUTION}>
          <Text role="label">{steps.caution}</Text>
        </View>
        <View style={RUN_HINT}>
          <Text role="caption" tone="secondary">
            {steps.runHint}
          </Text>
        </View>
      </ScrollView>
    </Sheet>
  );
}
