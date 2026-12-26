import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Prose } from '@/ui/components/prose';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

// The paragraph block ends with a paragraph's own room, which the section's even spacing replaces.
const PARAGRAPHS: ViewStyle = { marginBottom: -space.x3 };

// Closer to what it names than to what stands before it.
const TITLE: ViewStyle = { paddingTop: space.x3 };

/** The title of a table or a part of a list inside a section, smaller than the section's own. */
export function PartTitle({ children }: { children: string }): JSX.Element {
  return (
    <View style={TITLE}>
      <Text role="bodyStrong" heading={3}>
        {children}
      </Text>
    </View>
  );
}

/** Statements of the page, one paragraph each. */
export function Paragraphs({ texts }: { texts: readonly string[] }): JSX.Element {
  return (
    <View style={PARAGRAPHS}>
      <Prose blocks={texts.map((text) => ({ kind: 'paragraph', text }))} />
    </View>
  );
}

/** Statements of the page as one numbered list, in the order given. */
export function NumberedList({ items }: { items: readonly string[] }): JSX.Element {
  return (
    <View style={PARAGRAPHS}>
      <Prose blocks={[{ kind: 'list', ordered: true, items }]} />
    </View>
  );
}
