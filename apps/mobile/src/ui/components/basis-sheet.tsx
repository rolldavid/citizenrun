import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { size, space } from '@/ui/tokens';

import { Button, QUIET_INSET } from './button';
import { Link } from './link';
import { Rule } from './rule';
import { ROW_ROOM } from './row-room';
import { Sheet } from './sheet';
import { Text } from './text';
import { UnderReview } from './under-review';

export type BasisSheetProps = {
  open: boolean;
  onClose: () => void;
  /** The committee's name. */
  title: string;
  /** The neutral name of the topic whose list the committee is on. */
  topic: string;
  /** Why the committee is on the list, as the sentence that was sent; null where there is none. */
  basis: string | null;
  /** The line of a held placement: it stands in place of the basis and the review date. */
  underReview: string | null;
  /** The day a person reviewed the placement, worded. */
  reviewedOn: string | null;
  /** The committee's page. */
  committee: { label: string; href: string };
  /**
   * Opens the report sheet, or with `href` the correction form for a reader with no session.
   * Offline it is the disabled form. Null where the placement cannot be reported.
   */
  report: ReportControl;
  testID: string;
};

// A sheet no taller than its window: what it holds gives way and scrolls.
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const BASIS: ViewStyle = { marginTop: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const SPLIT: ViewStyle = { marginTop: space.x3 };
// The link keeps a target's height to itself.
const LINK_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINK_LINE = { role: 'label' } as const;
// The small button keeps its own width.
const FOOT: ViewStyle = { alignItems: 'flex-start', marginHorizontal: -QUIET_INSET };

/**
 * C-BasisSheet: why a committee is on a topic's list, behind a tap. A sheet, and a centered dialog
 * on a wider window, named by the committee: the topic's neutral name, the basis as the sentence
 * that was sent with its quotation marks and attribution, the day it was reviewed, the way to the
 * committee's page, and at the foot the report control. A held placement shows "Under review" in
 * place of the basis and its date. It holds nothing the server did not send, and no color, icon or
 * logo stands for the committee.
 */
export function BasisSheet({
  open,
  onClose,
  title,
  topic,
  basis,
  underReview,
  reviewedOn,
  committee,
  report,
  testID,
}: BasisSheetProps): JSX.Element {
  const foot =
    report === null ? undefined : (
      <View style={FOOT}>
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
    );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      testID={testID}
      {...(foot === undefined ? {} : { footer: foot })}
    >
      <ScrollView
        style={SCROLLER}
        contentContainerStyle={ROW_ROOM.content}
        showsVerticalScrollIndicator={false}
      >
        <Text role="label">{topic}</Text>
        <View style={BASIS}>
          {underReview !== null ? (
            <UnderReview text={underReview} />
          ) : (
            <>
              {basis === null ? null : (
                <Text role="body" selectable={true}>
                  {basis}
                </Text>
              )}
              {reviewedOn === null ? null : (
                <View style={basis === null ? null : UNDER}>
                  <Text role="meta" tone="secondary">
                    {reviewedOn}
                  </Text>
                </View>
              )}
            </>
          )}
        </View>
        <View style={SPLIT}>
          <Rule variant="soft" />
        </View>
        <Link href={committee.href} row={LINK_ROW} line={LINK_LINE} testID={`${testID}-committee`}>
          {committee.label}
        </Link>
      </ScrollView>
    </Sheet>
  );
}
