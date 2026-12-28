import { typeRoles } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { DeadlineLine } from './deadline-line';
import { Icon } from './icon';
import { Pressable } from './pressable';
import { Progress } from './progress';
import { Rule } from './rule';
import { Text, TextScaleLimit } from './text';

export type ChecklistStepProps = {
  title: string;
  /** The step's place in the list, from 1: drawn in the disc of a step that is not done. */
  number: number;
  done: boolean;
  /** The first step not done: its disc is the accent, inside its halo. */
  current: boolean;
  onToggle: () => void;
  /** The step's date, already translated; `flagLabel` at seven days or fewer. */
  deadline: { text: string; flagLabel: string | null } | null;
  /** The current step's amount bar ("18 of 50 collected"). Drawn on the current step only. */
  amount?: { value: number; max: number; label: string } | null;
  /** A step that leads to a route. */
  href: string | null;
  /** Opens a detail that is not a route; it wins over `href`. */
  onOpen?: () => void;
  /** The id of the deadline line where a test names it; else `<testID>-deadline` (D-522). */
  partTestIDs?: { deadline?: string };
  /** The final step: no line runs on from its disc and no rule is drawn under it. */
  last?: boolean;
  testID: string;
};

/** The room above and below the row's parts. */
const PAD = space.x2;
/** From the top of the check zone to the top of the disc in it. */
const DISC_INSET = (size.target - size.stepDot) / 2;
/** The number stays inside its disc, which does not grow with the text size. */
const LARGEST_NUMBER = size.stepDot / 2 / typeRoles.captionStrong.size;

const ROW: ViewStyle = { flexDirection: 'row', minHeight: size.listRowMin };
// The check zone's column: the zone at its top, the track line through it.
const ZONE_COLUMN: ViewStyle = { width: size.target, paddingVertical: PAD };
const ZONE: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
};
const HALO: ViewStyle = {
  width: size.stepDot + size.stepHalo * 2,
  height: size.stepDot + size.stepHalo * 2,
  borderRadius: radius.full,
  alignItems: 'center',
  justifyContent: 'center',
};
const DISC: ViewStyle = {
  width: size.stepDot,
  height: size.stepDot,
  borderRadius: radius.full,
  borderWidth: rule.control,
  alignItems: 'center',
  justifyContent: 'center',
};
// The track line: down the middle of the check zone's column, from one disc to the next.
const LINE: ViewStyle = {
  position: 'absolute',
  left: (size.target - rule.panel) / 2,
  width: rule.panel,
};
const PART: ViewStyle = { flex: 1, minWidth: 0 };
// Takes the room the column leaves, so the rule under the step stays at the row's foot.
const WORDS: ViewStyle = { flexGrow: 1 };
// The room the step's fill and its focus ring keep at each side of the words and the chevron. The
// step reaches that far out of its column at the right, so the chevron stays on the column's edge.
const SIDE = space.x2;
const REACH: ViewStyle = { marginRight: -SIDE };
const STEP_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  paddingHorizontal: SIDE,
  paddingVertical: PAD,
};
const STEP: ViewStyle = { flex: 1, minWidth: 0, alignSelf: 'flex-start' };
const DEADLINE: ViewStyle = { marginTop: space.x1 };
const CHEVRON: ViewStyle = { marginLeft: space.x3 };
const AMOUNT: ViewStyle = { paddingLeft: SIDE, paddingBottom: space.x3, gap: space.x1 };

/**
 * C-ChecklistStep: one step of the filing checklist. Two targets side by side, never one inside
 * the other: the step disc in its zone is the step's checkbox, and the rest of the row opens the
 * step's detail. A done step is a brand disc with a check, the current step an accent disc in its
 * halo, a step still to do an outlined disc; a track line joins each disc to the next. Done changes
 * the disc and nothing else: the title and the date are never struck through, faded or animated.
 */
export function ChecklistStep({
  title,
  number,
  done,
  current,
  onToggle,
  deadline,
  amount = null,
  href,
  onOpen,
  partTestIDs,
  last = false,
  testID,
}: ChecklistStepProps): JSX.Element {
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  const { t } = useTranslation('common');
  // Done wins: a step is the current one only while it is not done.
  const look = done ? 'done' : current ? 'current' : 'todo';
  const haloed = look === 'current';

  // The disc's centre sits beside the title's first line, whatever the text size.
  const titleLine = typeRoles.label.lineHeight * theme.textScale * fontScale;
  const lead = Math.max(0, (size.target - titleLine) / 2);

  const fill =
    look === 'done'
      ? theme.color.brand
      : look === 'current'
        ? theme.color.accent
        : theme.color.surface;
  const disc = (
    <View
      style={[
        DISC,
        { backgroundColor: fill, borderColor: look === 'todo' ? theme.color.ruleSoft : fill },
      ]}
    >
      {look === 'done' ? (
        <Icon name="check" size="small" tone="onBrand" />
      ) : (
        <TextScaleLimit max={LARGEST_NUMBER}>
          <Text
            role="captionStrong"
            tone={look === 'current' ? 'onAccent' : 'secondary'}
            tabular={true}
            hidden={true}
          >
            {String(number)}
          </Text>
        </TextScaleLimit>
      )}
    </View>
  );

  // The line stops at the disc, or at the halo of the current step, so nothing shows through either.
  const reach = haloed ? size.stepHalo : 0;
  const track = { backgroundColor: theme.color.track };
  const lines = (
    <>
      {number > 1 ? (
        <View
          style={[LINE, track, { top: 0, height: PAD + DISC_INSET - reach }]}
          pointerEvents="none"
        />
      ) : null}
      {last ? null : (
        <View
          style={[LINE, track, { top: PAD + DISC_INSET + size.stepDot + reach, bottom: 0 }]}
          pointerEvents="none"
        />
      )}
    </>
  );

  // The amount bar is the current step's alone.
  const bar = look === 'current' ? amount : null;
  const opens = onOpen !== undefined || href !== null;
  const words = (
    <View
      // Without a bar under it, the step is as high as the check zone's column.
      style={[STEP_ROW, bar === null ? { minHeight: size.target + PAD * 2 } : null]}
    >
      <View style={[STEP, { paddingTop: lead }]}>
        <Text role="label">
          {title}
          {/* The title and its date are two parts of the step's text, as its name says them: the
              space ends the title's own line, where it draws nothing. */}
          {deadline === null ? null : ' '}
        </Text>
        {deadline === null ? null : (
          <View style={DEADLINE}>
            <DeadlineLine
              variant="row"
              text={deadline.text}
              flagLabel={deadline.flagLabel}
              testID={partTestIDs?.deadline ?? `${testID}-deadline`}
            />
          </View>
        )}
      </View>
      {opens ? (
        <View style={CHEVRON}>
          <Icon name="chevronRight" size="small" tone="secondary" />
        </View>
      ) : null}
    </View>
  );

  const name =
    deadline === null
      ? title
      : deadline.flagLabel === null
        ? t('ui.checklist.stepDue', { step: title, deadline: deadline.text })
        : t('ui.checklist.stepFlagged', {
            step: title,
            flag: deadline.flagLabel,
            deadline: deadline.text,
          });
  let step: ReactNode;
  if (onOpen !== undefined) {
    step = (
      <Pressable
        role="button"
        onPress={onOpen}
        label={name}
        hover="fill"
        feedback="moveAndFill"
        radius={radius.control}
        testID={testID}
      >
        {words}
      </Pressable>
    );
  } else if (href !== null) {
    step = (
      <Pressable
        role="link"
        href={href}
        label={name}
        hover="fill"
        feedback="moveAndFill"
        radius={radius.control}
        testID={testID}
      >
        {words}
      </Pressable>
    );
  } else {
    step = <View testID={testID}>{words}</View>;
  }

  return (
    <View style={ROW}>
      <View style={ZONE_COLUMN}>
        <Pressable
          role="checkbox"
          label={t('ui.checklist.markDone', { step: title })}
          state={{ checked: done }}
          haptic="selection"
          feedback="fill"
          hover="fill"
          radius={radius.full}
          testID={`${testID}-toggle`}
          onPress={onToggle}
        >
          <View style={ZONE}>
            {haloed ? (
              <View style={[HALO, { backgroundColor: theme.color.accentSoft }]}>{disc}</View>
            ) : (
              disc
            )}
          </View>
        </Pressable>
        {lines}
      </View>
      <View style={PART}>
        <View style={WORDS}>
          <View style={REACH}>{step}</View>
          {bar === null ? null : (
            <View style={AMOUNT}>
              <Progress
                kind="amount"
                value={bar.value}
                max={bar.max}
                label={bar.label}
                current={true}
              />
              {/* The bar says the same words to a screen reader. */}
              <Text role="caption" tone="secondary" hidden={true}>
                {bar.label}
              </Text>
            </View>
          )}
        </View>
        {last ? null : <Rule variant="soft" />}
      </View>
    </View>
  );
}
