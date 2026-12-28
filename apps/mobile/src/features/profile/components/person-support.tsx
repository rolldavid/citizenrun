import { Fragment } from 'react';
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
// The source's sentence and its pages wrap as one line of words.
const SOURCE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x1,
};
const PAGE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
// The words stand in the middle of a target's height, and the room that keeps under them reaches
// into the gap under the block.
const SOURCE_TARGET: ViewStyle = {
  minHeight: size.target,
  alignContent: 'center',
  marginBottom: -space.x1,
};

/**
 * The campaign's own pages (D-948): its site and, where it publishes them, its donation and
 * volunteer pages, each a plain outside link with the site it opens printed under it, then where
 * the links were read and when, on one card. The same form for every candidate; the app takes no part in what
 * happens on those pages.
 */
export function PersonSupportLinks({ support }: PersonSupportLinksProps): JSX.Element {
  const linkTarget = useLineTarget('label');
  const pageTarget = useLineTarget('meta');
  return (
    <View testID={PERSON_TEST_IDS.support}>
      <GroupCard>
        <View style={BLOCK}>
          {/* With the donation and volunteer pages in the header, their source may stand here alone. */}
          <View style={support.links.length === 0 ? null : LINKS}>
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
          {/* A source's page is a target of its own: with one, the line is as high as a target. */}
          <View style={[SOURCE, support.source.pages.length === 0 ? null : SOURCE_TARGET]}>
            <WordSpace />
            <Text role="meta" tone="secondary">
              {support.source.text}
            </Text>
            {support.source.pages.map((page) => (
              <Fragment key={page.testID}>
                <WordSpace />
                <Link
                  href={page.href}
                  external={true}
                  label={page.label}
                  // Where two may stand one over the other, each keeps a target's height to itself.
                  {...(support.source.pages.length > 1 ? { row: PAGE } : { drawn: pageTarget })}
                  testID={page.testID}
                >
                  <Text role="meta">{page.label}</Text>
                </Link>
              </Fragment>
            ))}
          </View>
        </View>
      </GroupCard>
    </View>
  );
}
