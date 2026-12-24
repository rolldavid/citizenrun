import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PersonRow } from '@/ui/components/person-row';
import { Rule } from '@/ui/components/rule';
import { space } from '@/ui/tokens';

import { FundingSectionBlock } from '../screens/funding-section-screen';
import type { PersonFundingViewModel } from '../view-models/person-funding.types';

import { FUNDING_TEST_IDS } from './funding-ids';
import { usePublicPageReady } from './public-page';

// What the screen draws once the person has answered. It loads it on demand, by
// './person-funding-page-loader' (D-448).

type ReadyFunding = Extract<PersonFundingViewModel, { status: 'ready' }>;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const RULE: ViewStyle = { paddingVertical: space.x4 };

/**
 * The screen itself: the person, a rule, and the Funding section as the person's page draws it.
 * Nothing here asks the reader to do anything for the person: the only ways on are back, the
 * person's page, the rows' own taps and "Report a problem".
 */
export function PersonFundingPage({ vm }: { vm: ReadyFunding }): JSX.Element {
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
        testID={FUNDING_TEST_IDS.person}
      />
      <View style={RULE}>
        <Rule variant="strong" />
      </View>
      <FundingSectionBlock model={section} />
    </View>
  );
}
