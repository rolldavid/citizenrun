import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import type { PersonSupport } from './present-person';

export type PersonSupportLinksProps = { support: PersonSupport };

const BLOCK: ViewStyle = { gap: space.x1 };
// The links stand side by side where the column holds them, and under one another where it does not.
const LINKS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x6,
  rowGap: space.x1,
};
// Each link is a target of its own: its words and its site stand in a box as high as one.
const ITEM: ViewStyle = {
  minHeight: size.target,
  maxWidth: '100%',
  justifyContent: 'center',
  alignItems: 'flex-start',
};
// The words under the link are part of its target: a press on them falls through.
const LINK_ROOM = { top: space.x1 };
/**
 * The campaign's own pages (D-948): its site and, where it publishes them, its donation and
 * volunteer pages, each a plain outside link with the site it opens printed under it,
 * on one card. The same form for every candidate; the app takes no part in what
 * happens on those pages.
 */
export function PersonSupportLinks({ support }: PersonSupportLinksProps): JSX.Element | null {
  const linkTarget = useLineTarget('label');
  // The donation and volunteer pages stand in the header: with those alone there is no card.
  if (support.links.length === 0) {
    return null;
  }
  return (
    <View testID={PERSON_TEST_IDS.support}>
      <GroupCard>
        <View style={BLOCK}>
          <View style={LINKS}>
            {support.links.map((link, index) => (
              <View key={link.id} style={ITEM}>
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
                    {link.host}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      </GroupCard>
    </View>
  );
}
