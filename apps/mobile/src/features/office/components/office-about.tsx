import type { AboutProps } from '@citizenrun/shared/pages/office-about';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-block';
import { FactGrid } from './office-facts';
import { OFFICE_TEST_IDS } from './office-test-ids';

const BLOCK: ViewStyle = { gap: space.x3 };

/** Whether the page has anything to say of what the office is. */
export function hasAbout({ description, filled, facts, members }: AboutProps): boolean {
  return description !== null || filled !== null || facts.length > 0 || members !== null;
}

/** What the office does in one sentence, then its pay and its term, and who may vote where not everybody may. The rest is behind the links under it. */
export function OfficeAbout({
  about: { description, filled, facts, members },
  t,
}: Pick<OfficeBlockProps, 't'> & { about: AboutProps }): JSX.Element {
  return (
    <View testID={OFFICE_TEST_IDS.about}>
      <SectionHeader label={t('office:section.about')} />
      <View style={BLOCK}>
        {description === null ? null : <Text role="body">{description}</Text>}
        {filled === null ? null : <Text role="body">{filled}</Text>}
        {facts.length === 0 ? null : <FactGrid rows={facts} />}
        {members === null ? null : (
          <Text role="caption" tone="secondary">
            {members}
          </Text>
        )}
      </View>
    </View>
  );
}
