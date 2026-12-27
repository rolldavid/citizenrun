import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { Button } from '@/ui/components/button';
import { ConfidenceBadge } from '@/ui/components/confidence-badge';
import { WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import {
  markStandsWithMissing,
  presentGaps,
  presentRecordMark,
  presentStillCollecting,
} from './present-office';
import { presentContact } from './present-office-contact';

const PARTS: ViewStyle = { gap: space.x4 };
const FOOT: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x3,
};

/** The small button is drawn lower than a target: the free room over and under it is its own. */
const ROOM = { top: space.x1, bottom: space.x1 };

/** The tag the sentence wraps its list of sections in. */
const NAMED = { n: <Text role="bodyStrong">{null}</Text> };

/** Whether no way to reach the office is known, on a page that would say it. */
function contactNotKnown(data: OfficeReadyData, t: TFunction, ctx: CardContext): boolean {
  return data.contact !== null && (presentContact(data, t, ctx)?.rows.length ?? 0) === 0;
}

/** Whether the page has something to name as not known yet: its last card stands only then. */
export function hasGaps(data: OfficeReadyData, t: TFunction, ctx: CardContext): boolean {
  return (
    data.sections.empty.length > 0 ||
    presentGaps(data.sections, t).length > 0 ||
    contactNotKnown(data, t, ctx)
  );
}

/**
 * The last of the page: everything it does not know, once and quietly on one card. First the sections
 * with nothing in them, as one sentence; then, section by section, what the drawn ones lack; then the
 * one way to tell a source, and how complete the record is. No tile and no line is drawn for any of it
 * further up. The page draws it only where something is missing.
 */
export function StillCollecting({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const { tellSource } = useOfficeSheets();
  const { t: catalog } = useTranslation(['office']);
  const sections = presentStillCollecting(data.sections, t);
  const gaps = presentGaps(data.sections, t);
  const noContact = contactNotKnown(data, t, ctx);
  const mark = markStandsWithMissing(data) ? presentRecordMark(data.office) : null;
  return (
    <View testID={OFFICE_TEST_IDS.stillCollecting}>
      <SectionHeader label={t('office:missing.title')} />
      <GroupCard>
        <View style={PARTS}>
          <Text role="body">
            {sections === null ? (
              t('office:missing.lead')
            ) : (
              <Trans
                t={catalog}
                i18nKey="office:missing.body"
                values={{ sections }}
                components={NAMED}
              />
            )}
          </Text>
          {gaps.map(({ id, name, fields }) => (
            <View key={id} testID={`${OFFICE_TEST_IDS.missing}-${id}`}>
              <Text role="label">{name}</Text>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {fields}
              </Text>
            </View>
          ))}
          {noContact ? (
            <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.contactNotKnown}>
              {t('office:contact.notKnown')}
            </Text>
          ) : null}
          {tellSource === null && mark === null ? null : (
            <View style={FOOT}>
              {tellSource === null ? null : (
                <Button
                  variant="secondary"
                  size="sm"
                  label={t('office:missing.tell')}
                  onPress={tellSource}
                  room={ROOM}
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
        </View>
      </GroupCard>
    </View>
  );
}
