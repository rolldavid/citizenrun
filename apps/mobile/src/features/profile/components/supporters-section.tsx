import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { PersonRow } from '@/ui/components/person-row';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { SupporterRow } from '../view-models/own-profile.types';

export type SupportersSectionProps = { rows: readonly SupporterRow[] };

const SECTION: ViewStyle = { paddingTop: space.x6 };
// The head of a section, as C-SectionHeader lays it out: the label, then the count at its right.
const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
  paddingBottom: space.x2,
};
const HEAD_LABEL: ViewStyle = { flexShrink: 1 };
const ROWS: ViewStyle = { gap: space.x2 };

/**
 * "People who offered to help", in the Running tab: the number of offers shown, then one row an
 * offer, the newest first. A row leads to the person who offered, and its button to the
 * conversation with them where messages are open.
 */
export function SupportersSection({ rows }: SupportersSectionProps): JSX.Element {
  const { t, i18n } = useTranslation('profile');
  return (
    <View style={SECTION} testID="profile.supporters">
      {/* The sentence runs past the four words a section header takes: it is drawn as the same
          line of type. */}
      <View style={HEAD}>
        <View style={HEAD_LABEL}>
          <Text role="eyebrow" tone="brand" heading={2}>
            {t('supporters.title')}
          </Text>
        </View>
        <Text role="meta" tone="secondary" tabular={true} testID="profile.supporters-count">
          {formatNumber(rows.length, i18n.language)}
        </Text>
      </View>
      <View style={ROWS}>
        {rows.map((row) => {
          const { user } = row.offer;
          return (
            <PersonRow
              key={user.id}
              image={user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url }}
              name={user.name}
              handle={user.handle}
              line={null}
              tag={null}
              action={
                row.messageHref === null ? null : (
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t('supporters.message')}
                    href={row.messageHref}
                    testID="profile.supporter-message"
                  />
                )
              }
              href={row.profileHref}
              testID="profile.supporter-row"
            />
          );
        })}
      </View>
    </View>
  );
}
