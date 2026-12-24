import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { LinkifiedText } from './linkified-text';
import { Text } from './text';

export type ProfileWordsProps = {
  bio: string | null;
  link: { href: string; domain: string } | null;
  bioTestID: string;
  linkTestID: string;
};

// A bio is read, so its lines are never longer than a paragraph's.
const WORDS: ViewStyle = { maxWidth: size.bioLine, gap: space.x1 };
const LINK: ViewStyle = { alignSelf: 'flex-start', maxWidth: '100%' };

/**
 * What a person wrote at the top of their page: the bio as it is, with its https links made links,
 * then their own link by its domain. The web's anchors say that a person wrote them (L-links).
 * C-ProfileHeader and C-CandidateHeader draw it. Internal to the design system.
 */
export function ProfileWords({
  bio,
  link,
  bioTestID,
  linkTestID,
}: ProfileWordsProps): JSX.Element | null {
  if (bio === null && link === null) {
    return null;
  }
  return (
    <View style={WORDS}>
      {bio === null ? null : <LinkifiedText text={bio} role="body" testID={bioTestID} />}
      {link === null ? null : (
        <View style={LINK}>
          <Link
            href={link.href}
            external={true}
            userContent={true}
            label={link.domain}
            testID={linkTestID}
          >
            <Text role="body">{link.domain}</Text>
          </Link>
        </View>
      )}
    </View>
  );
}
