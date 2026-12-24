import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Rule } from '@/ui/components/rule';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { RECORD_SECTION_TEST_IDS } from '@/ui/present/record-section-ids';
import { size, space } from '@/ui/tokens';

import { useRecordWords } from './record-words';

/** The groups of lines the section shows while it loads. */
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
export function RecordLoading(): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.section.title');
  return (
    <View
      role="region"
      aria-label={title}
      aria-busy={true}
      style={SECTION}
      testID={RECORD_SECTION_TEST_IDS.section}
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
