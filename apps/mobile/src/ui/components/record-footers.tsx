import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { Rule } from './rule';
import { Text } from './text';

export type RecordFootersProps = {
  /** The fixed footers of a record, in the order sent. */
  lines: readonly string[];
  /** The ways to how votes are counted and to which bodies are covered. */
  links: readonly { label: string; href: string }[];
  /** The note that stands when a line was left out. */
  note: string | null;
  testID: string;
};

const UNDER_RULE: ViewStyle = { marginTop: space.x3 };
const LINES: ViewStyle = { gap: space.x1 };
// Side by side while they fit, then one under the other.
const LINKS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.x4 };
// Each link keeps a target's height to itself.
const LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINK_LINE = { role: 'caption' } as const;

/**
 * C-RecordFooters: what stands at the foot of every record. A rule, the fixed footers in the
 * secondary caption, the two links to the method side by side, and last the note that says a line
 * was left out. It is always open: nothing here folds away.
 */
export function RecordFooters({ lines, links, note, testID }: RecordFootersProps): JSX.Element {
  return (
    <View testID={testID}>
      <Rule variant="strong" />
      <View style={UNDER_RULE}>
        {lines.length === 0 ? null : (
          <View style={LINES}>
            {lines.map((line, index) => (
              <Text key={index} role="caption" tone="secondary" selectable={true}>
                {line}
              </Text>
            ))}
          </View>
        )}
        {links.length === 0 ? null : (
          <View style={LINKS}>
            {links.map((link, index) => (
              <Link
                key={index}
                href={link.href}
                row={LINK}
                line={LINK_LINE}
                testID={`${testID}-link-${String(index)}`}
              >
                {link.label}
              </Link>
            ))}
          </View>
        )}
        {note === null ? null : (
          <Text role="caption" tone="secondary">
            {note}
          </Text>
        )}
      </View>
    </View>
  );
}
