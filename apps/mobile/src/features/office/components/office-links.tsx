import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { presentOfficialLinks } from './present-office';

// The links stand side by side where the column holds them, and under one another where it does not.
const LINKS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x6,
  rowGap: space.x2,
};
// Each link is a target of its own: its words and its source stand in a box as high as one.
const ITEM: ViewStyle = {
  minHeight: size.target,
  maxWidth: '100%',
  justifyContent: 'center',
  alignItems: 'flex-start',
};
// The words under the link are part of its target: a press on them falls through.
const LINK_ROOM = { top: space.x1 };

/**
 * The official pages of the body the office belongs to (D-1110): its own page and its contact page,
 * each a plain outside link with the site it was read on and the day under it. The contact link names
 * the government, never the person who holds the office, and stands in the contact block where the
 * page has one (D-1125). The page draws the block only where there is a link.
 */
export function OfficeLinks({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const linkTarget = useLineTarget('label');
  const links = presentOfficialLinks(data.office, t, ctx, data.contact !== null);
  return (
    <View>
      <SectionHeader label={t('office:links.title')} />
      <GroupCard>
        <View style={LINKS}>
          {links.map((link, index) => (
            <View key={link.key} style={ITEM}>
              {index === 0 ? null : <WordSpace />}
              <Link
                href={link.href}
                external={true}
                label={link.label}
                drawn={linkTarget}
                room={LINK_ROOM}
                testID={link.testID}
              >
                <Text role="label">{link.label}</Text>
              </Link>
              <WordSpace />
              <View pointerEvents="none">
                <Text role="meta" tone="secondary">
                  {link.source ?? link.host}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </GroupCard>
    </View>
  );
}
