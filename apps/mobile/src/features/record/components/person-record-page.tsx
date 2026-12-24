import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PersonRow } from '@/ui/components/person-row';
import { Rule } from '@/ui/components/rule';
import { space } from '@/ui/tokens';

import { RecordSectionBlock } from '../screens/record-section-screen';
import type { PersonRecordViewModel } from '../view-models/person-record.types';

import { RECORD_SCREEN_TEST_IDS } from './person-record-ids';
import { usePublicPageReady } from './public-page';

// What the screen draws once the person has answered. It loads it on demand, by
// './person-record-page-loader' (D-448).

type ReadyRecord = Extract<PersonRecordViewModel, { status: 'ready' }>;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const RULE: ViewStyle = { paddingVertical: space.x4 };

/**
 * The screen itself: the person, a rule, and the Record section as the person's page draws it.
 * Nothing here asks the reader to do anything for the person: the only ways on are back, the
 * person's page, the rows' own taps and "Report a problem".
 */
export function PersonRecordPage({ vm }: { vm: ReadyRecord }): JSX.Element {
  const { t } = useTranslation('common');
  const { person, section, publicPage } = vm.data;
  usePublicPageReady(publicPage);
  return (
    <View style={PAGE}>
      <PersonRow
        image={person.photo === null ? null : { key: person.photo.key, url: person.photo.url }}
        name={person.name}
        handle={null}
        line={person.line}
        note={person.termEnded ? t('termEnded') : null}
        tag={null}
        action={null}
        href={person.href}
        testID={RECORD_SCREEN_TEST_IDS.person}
      />
      <View style={RULE}>
        <Rule variant="strong" />
      </View>
      <RecordSectionBlock model={section} />
    </View>
  );
}
