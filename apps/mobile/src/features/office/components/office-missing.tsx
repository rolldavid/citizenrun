import type { JSX } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeSectionId } from '@/features/office/view-models/office.types';
import { Button } from '@/ui/components/button';
import { ConfidenceBadge } from '@/ui/components/confidence-badge';
import { GroupCard } from '@/ui/components/group-card';
import { Pressable } from '@/ui/components/pressable';
import { SectionHeader } from '@/ui/components/section-header';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import {
  markStandsWithMissing,
  presentMissing,
  presentRecordMark,
  presentStillCollecting,
} from './present-office';

const LINE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  minHeight: size.target,
  // Room for a list that takes two lines; one line has it from the target.
  paddingVertical: space.x1,
  columnGap: space.x2 + space.pip,
  marginTop: space.x1,
};
const NAMES: ViewStyle = { flexShrink: 1, minWidth: 0 };
// The words are a whole target high, and the line under them stands close to them.
const TELL: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const TELL_WORDS: ViewStyle = { borderBottomWidth: rule.hairline };
const FOOT: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x3,
  marginTop: space.x3,
};

/** The tag the sentence wraps its list of sections in. */
const NAMED = { n: <Text role="bodyStrong">{null}</Text> };

/**
 * The one line that closes a section: what is not known yet, named once, with a way to help. No tile
 * is drawn for a value nobody knows. Nothing where the section lacks nothing.
 */
export function UnknownLine({
  data,
  t,
  section,
}: Pick<OfficeBlockProps, 'data' | 't'> & { section: OfficeSectionId }): JSX.Element | null {
  const theme = useTheme();
  const { tellSource } = useOfficeSheets();
  const missing = presentMissing(data.sections, section, t);
  if (missing === null) {
    return null;
  }
  const tell = t('office:missing.tell');
  return (
    <View style={LINE} testID={`${OFFICE_TEST_IDS.missing}-${section}`}>
      {/* The tag holds itself to the start of what it stands in: here, to the middle of the line. */}
      <View>
        <Tag variant="unknown" label={t('office:missing.tag')} />
      </View>
      <View style={NAMES}>
        <Text role="caption" tone="secondary">
          {missing}
        </Text>
      </View>
      {tellSource === null ? null : (
        <Pressable
          role="button"
          label={tell}
          onPress={tellSource}
          radius={radius.small}
          testID={`${OFFICE_TEST_IDS.tellSource}-${section}`}
        >
          <View style={TELL}>
            <View style={[TELL_WORDS, { borderBottomColor: theme.color.linkText }]}>
              <Text role="meta" tone="brand">
                {tell}
              </Text>
            </View>
          </View>
        </Pressable>
      )}
    </View>
  );
}

/**
 * The last of the page: the sections with nothing in them, named once, the way to tell a source, and
 * how complete the record is. The page draws it only where a section is empty.
 */
export function StillCollecting({
  data,
  t,
}: Pick<OfficeBlockProps, 'data' | 't'>): JSX.Element | null {
  const { tellSource } = useOfficeSheets();
  const { t: catalog } = useTranslation(['office']);
  const sections = presentStillCollecting(data.sections, t);
  if (sections === null) {
    return null;
  }
  const mark = markStandsWithMissing(data) ? presentRecordMark(data.office) : null;
  return (
    <View testID={OFFICE_TEST_IDS.stillCollecting}>
      <SectionHeader label={t('office:missing.title')} />
      <GroupCard>
        <Text role="body">
          <Trans
            t={catalog}
            i18nKey="office:missing.body"
            values={{ sections }}
            components={NAMED}
          />
        </Text>
        {tellSource === null && mark === null ? null : (
          <View style={FOOT}>
            {tellSource === null ? null : (
              <Button
                variant="secondary"
                size="sm"
                label={t('office:missing.tell')}
                onPress={tellSource}
                testID={OFFICE_TEST_IDS.tellSource}
              />
            )}
            {mark === null ? null : (
              <View testID={OFFICE_TEST_IDS.recordMark}>
                <ConfidenceBadge {...mark} />
              </View>
            )}
          </View>
        )}
      </GroupCard>
    </View>
  );
}
