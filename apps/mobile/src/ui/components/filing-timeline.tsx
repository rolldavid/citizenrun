import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Text } from './text';

export type FilingTimelineStatus =
  | 'committee_registered'
  | 'filed'
  | 'qualified'
  | 'on_ballot'
  | 'advanced'
  | 'withdrawn'
  | 'disqualified'
  | 'won'
  | 'lost';

export type FilingTimelineStep = {
  status: FilingTimelineStatus;
  /** The step's words, already translated. */
  label: string;
  /** The step's date, already formatted; null where the list states none. */
  date: string | null;
  reached: boolean;
};

export type FilingTimelineProps = { steps: readonly FilingTimelineStep[]; testID?: string };

/** True for a status this build knows. The server may send one newer than the build. */
function isKnown(status: FilingTimelineStatus): boolean {
  switch (status) {
    case 'committee_registered':
    case 'filed':
    case 'qualified':
    case 'on_ballot':
    case 'advanced':
    case 'withdrawn':
    case 'disqualified':
    case 'won':
    case 'lost':
      return true;
    default:
      return false;
  }
}

const STEP: ViewStyle = { flexDirection: 'row' };
// The disc's column: the line runs down its middle, from one disc to the next.
const NODE_COLUMN: ViewStyle = { width: size.timelineNode, alignItems: 'center' };
const NODE: ViewStyle = {
  width: size.timelineNode,
  height: size.timelineNode,
  borderRadius: radius.full,
};
const OUTLINE: ViewStyle = { borderWidth: rule.control };
const LINE: ViewStyle = { width: rule.panel };
// The line takes what the row leaves under the disc, so it grows with the words beside it.
const LINE_ON: ViewStyle = { ...LINE, flex: 1 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0, paddingLeft: space.x3 };
const WORDS_BEFORE_NEXT: ViewStyle = { ...WORDS, paddingBottom: space.x4 };

/**
 * C-FilingTimeline: a candidacy's history, as the list states it. A vertical list of steps, each a
 * round disc with the step's words and its date; a reached step's disc is solid, one not reached
 * or one this build does not know is an outline, and a line joins each disc to the next. Only the
 * steps given are drawn, and a step with no date shows none. Every status looks the same, a win
 * and a loss included, and nothing in it can be pressed.
 */
export function FilingTimeline({ steps, testID }: FilingTimelineProps): JSX.Element {
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  // The disc's middle stands on the middle of the first line of the step's words.
  const firstLine = typeRoles.label.lineHeight * theme.textScale * fontScale;
  const above = Math.max(0, (firstLine - size.timelineNode) / 2);
  const line = { backgroundColor: theme.color.track };
  const last = steps.length - 1;
  return (
    <View role="list" {...(testID === undefined ? {} : { testID })}>
      {steps.map((step, index) => {
        const solid = step.reached && isKnown(step.status);
        return (
          <View key={index} role="listitem" style={STEP}>
            <View
              style={NODE_COLUMN}
              aria-hidden={true}
              accessibilityElementsHidden={true}
              importantForAccessibility="no-hide-descendants"
            >
              {/* The line of the step above reaches this disc. */}
              <View style={[LINE, { height: above }, index === 0 ? null : line]} />
              <View
                style={[
                  NODE,
                  solid
                    ? { backgroundColor: theme.color.brand }
                    : [
                        OUTLINE,
                        { borderColor: theme.color.rule, backgroundColor: theme.color.surface },
                      ],
                ]}
              />
              {index === last ? null : <View style={[LINE_ON, line]} />}
            </View>
            <View style={index === last ? WORDS : WORDS_BEFORE_NEXT}>
              <Text role="label">{step.label}</Text>
              {step.date === null ? null : (
                <Text role="caption" tone="secondary">
                  {step.date}
                </Text>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}
