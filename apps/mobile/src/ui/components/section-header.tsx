import { BRAND } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { useLargerText } from './crowded-beside';
import { Text } from './text';

export type SectionHeaderProps = {
  /** Four words at most, and never the product's name. */
  label: string;
  /** At the right of the label's line: a count in meta, a small quiet button. */
  trailing?: ReactNode;
  /** The heading level; default 2. */
  level?: 2 | 3;
};

const MOST_WORDS = 4;

const LINE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
  paddingBottom: space.x2,
};
const LABEL: ViewStyle = { flexShrink: 1 };
// With larger text the label keeps its width, so none of its words is broken, and what trails it
// goes under it where one line does not hold both.
const LINE_LARGER: ViewStyle = { ...LINE, flexWrap: 'wrap', rowGap: space.x1 };
const LABEL_LARGER: ViewStyle = { flexShrink: 0, maxWidth: '100%' };

/** Throws for a label that breaks the rules of an eyebrow. Development only. */
function checkLabel(label: string): void {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length > MOST_WORDS) {
    throw new Error('A section label has four words at most');
  }
  if (label.toLowerCase().includes(BRAND.displayName.toLowerCase())) {
    throw new Error('A section label never holds the product name');
  }
}

/**
 * C-SectionHeader: starts a group on a page, a sheet or the right column. The label in capitals in
 * the brand text color, with whatever trails it on the same line, or under it where larger text
 * leaves no room for both, and no rule. It keeps no room
 * above its label: the screen sets the space before a section.
 */
export function SectionHeader({ label, trailing, level = 2 }: SectionHeaderProps): JSX.Element {
  if (__DEV__) {
    checkLabel(label);
  }
  const larger = useLargerText();
  return (
    <View style={larger ? LINE_LARGER : LINE}>
      <View style={larger ? LABEL_LARGER : LABEL}>
        <Text role="eyebrow" tone="brand" heading={level}>
          {label}
        </Text>
      </View>
      {trailing}
    </View>
  );
}
