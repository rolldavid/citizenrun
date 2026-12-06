import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { Rule } from './rule';
import { Text } from './text';

export type LabelChangeRowProps = {
  /** The day of the change, worded. */
  date: string;
  /** What changed, and its page; null where the entry stands on that page already. */
  subject: { label: string; href: string } | null;
  /** The change, as the sentence that was sent. */
  line: string;
  testID: string;
};

const ROW: ViewStyle = { paddingVertical: space.x3 };
// The subject's link keeps a target's height to itself.
const SUBJECT: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINE: ViewStyle = { marginTop: space.x1 };

/**
 * C-LabelChangeRow: one entry of a change log. The day, what changed as a link to its page, and the
 * sentence that says what changed, over a soft rule. It never says who reported it, carries no
 * note, and shows no before and after in color.
 */
export function LabelChangeRow({ date, subject, line, testID }: LabelChangeRowProps): JSX.Element {
  return (
    <View testID={testID}>
      <View style={ROW}>
        <Text role="meta" tone="secondary">
          {date}
        </Text>
        {subject === null ? null : (
          <View style={SUBJECT}>
            <Text role="label">
              <Link href={subject.href} testID={`${testID}-subject`}>
                {subject.label}
              </Link>
            </Text>
          </View>
        )}
        <View style={subject === null ? LINE : null}>
          <Text role="body" selectable={true}>
            {line}
          </Text>
        </View>
      </View>
      <Rule variant="soft" />
    </View>
  );
}
