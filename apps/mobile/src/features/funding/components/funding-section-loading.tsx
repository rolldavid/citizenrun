import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Rule } from '@/ui/components/rule';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { size, space } from '@/ui/tokens';

import { FUNDING_TEST_IDS } from './funding-ids';
import { useFundingWords } from './funding-words';

/** The groups of rows the section shows while it loads. */
const LOADING_GROUPS = 3;

// One column, no wider than a column of long-form text: the width the ready section keeps.
export const SECTION: ViewStyle = { alignSelf: 'stretch', width: '100%', maxWidth: size.longForm };
const AFTER_HEADER: ViewStyle = { marginTop: space.x3 };
const LOADING_GROUP: ViewStyle = { paddingVertical: space.x3 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The section while it loads: its heading, one line, then three groups of lines split by soft rules. */
export function FundingLoading(): JSX.Element {
  const { t } = useFundingWords();
  const title = t('funding:ui.section.title');
  return (
    <View
      role="region"
      aria-label={title}
      aria-busy={true}
      style={SECTION}
      testID={FUNDING_TEST_IDS.section}
    >
      <SectionHeader label={title} level={2} />
      <View style={AFTER_HEADER}>
        <Skeleton shape="line" />
      </View>
      <View {...QUIET}>
        {Array.from({ length: LOADING_GROUPS }, (_each, index) => (
          <View key={index}>
            {index === 0 ? null : <Rule variant="soft" />}
            <View style={LOADING_GROUP}>
              <Skeleton shape="line" lines={3} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
