import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Button } from './button';
import { WordSpace } from './fact-row';
import { FigureHead } from './figure-head';
import { Icon } from './icon';
import { Popover } from './popover';
import { Pressable } from './pressable';
import { Sheet } from './sheet';
import { Text } from './text';
import { UnderReview } from './under-review';

export type FamilyLinesProps = {
  /** The body's name, where a person's lines come from more than one body. */
  body: string | null;
  /**
   * The counts the family's own sentence states, worded, and their share from 0 to 1; null for a
   * family that states none.
   */
  figure: { text: string; share: number } | null;
  /** The family's sentences, in the order sent. */
  lines: readonly string[];
  /**
   * The rule that places a vote on a side: `index` is the position in `lines` of the side line,
   * which opens `text`; `label` names that control.
   */
  sideRule: { index: number; text: string; label: string } | null;
  /** A held family: the notice with `lines[0]`, in the family's place. */
  underReview: boolean;
  /**
   * Opens the report sheet, or with `href` the correction form for a reader with no session;
   * offline it is the disabled form.
   */
  report: ReportControl;
  testID: string;
};

const LINES: ViewStyle = { gap: space.x1 };
const NAME: ViewStyle = { marginBottom: space.x1 };
const FIGURE: ViewStyle = { marginBottom: space.x2 };
// The side line with its mark after it; a sentence that wraps gives the mark its room.
const SIDE_LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const GIVES_WAY: ViewStyle = { flexShrink: 1 };
// The small button keeps its own width, under the sentences.
const CONTROL: ViewStyle = { marginTop: space.x1, marginLeft: -space.x2, alignItems: 'flex-start' };

/**
 * What the side line draws: one line of caption text. Its target reaches past that, above and below,
 * up to the smallest target, so the line keeps the place every other line has.
 */
const SIDE_LINE_DRAWN = {
  width: size.target,
  height: typography.caption.style.lineHeight ?? size.target,
};

/**
 * C-FamilyLines: one measure family's counts for a person over its sentences, as they were sent and
 * in that order, every one in the same type. The counts are "7 of 9" with a thin bar in the text's
 * ink, and are those a sentence under them states; they look alike whichever way they fall. The category, where there is one, is a sentence like the others, and
 * "for" and "against" look alike. The side line opens the rule that places a vote on a side: a
 * popover by the line, and a sheet on a phone. A held family is the notice and nothing else.
 * Nothing is counted or compared here.
 */
export function FamilyLines({
  body,
  figure,
  lines,
  sideRule,
  underReview,
  report,
  testID,
}: FamilyLinesProps): JSX.Element | null {
  const sideLine = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const layout = useBreakpoint();
  const close = (): void => {
    setOpen(false);
  };

  // A body's name leads its counts, and stands alone over a family that states none.
  const name =
    body === null || figure !== null ? null : (
      <View style={NAME}>
        <Text role="caption" tone="secondary" testID={`${testID}-body`}>
          {body}
        </Text>
      </View>
    );

  if (underReview) {
    const held = lines[0];
    return held === undefined ? null : (
      <View testID={testID}>
        {name}
        <UnderReview text={held} />
      </View>
    );
  }

  const opens = sideRule !== null && sideRule.index >= 0 && sideRule.index < lines.length;
  const rule = opens ? (
    <Text role="body" selectable={true}>
      {sideRule.text}
    </Text>
  ) : null;

  return (
    <View testID={testID}>
      {name}
      {figure === null ? null : (
        <View style={FIGURE} testID={`${testID}-figure`}>
          <FigureHead
            name={body}
            nameTestID={`${testID}-body`}
            figure={figure.text}
            share={figure.share}
          />
          <WordSpace />
        </View>
      )}
      <View style={LINES}>
        {lines.map((line, index) =>
          opens && index === sideRule.index ? (
            <Pressable
              key={index}
              ref={sideLine}
              role="button"
              // Its name opens with the line it shows, so the name holds the visible text (D-875).
              label={`${line} ${sideRule.label}`}
              state={{ expanded: open }}
              drawn={SIDE_LINE_DRAWN}
              onPress={() => {
                setOpen(true);
              }}
              testID={`${testID}-side-rule`}
            >
              <View style={SIDE_LINE}>
                <View style={GIVES_WAY}>
                  <Text role="caption" tone="secondary" selectable={true}>
                    {line}
                  </Text>
                </View>
                <Icon name="info" size="small" tone="secondary" />
              </View>
            </Pressable>
          ) : (
            <Text key={index} role="caption" tone="secondary" selectable={true}>
              {line}
            </Text>
          ),
        )}
      </View>
      {report === null ? null : (
        <View style={CONTROL}>
          {'disabled' in report ? (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              disabled={true}
              testID={`${testID}-report`}
            />
          ) : 'href' in report ? (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              href={report.href}
              testID={`${testID}-report`}
            />
          ) : (
            <Button
              variant="quiet"
              size="sm"
              label={report.label}
              onPress={report.onPress}
              testID={`${testID}-report`}
            />
          )}
        </View>
      )}
      {!opens ? null : layout.breakpoint === 'compact' ? (
        <Sheet
          open={open}
          onClose={close}
          title={sideRule.label}
          testID={`${testID}-side-rule-detail`}
        >
          {rule}
        </Sheet>
      ) : (
        <Popover
          open={open}
          onClose={close}
          anchor={sideLine}
          label={sideRule.label}
          testID={`${testID}-side-rule-detail`}
        >
          {rule}
        </Popover>
      )}
    </View>
  );
}
