import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Link } from './link';
import { Text } from './text';

export type PhotoCreditProps = {
  /** The author, the licence, and "cropped" when the photo was: one translated string. */
  text: string;
  /** For a share-alike photo: the licence's name, a link to its text. */
  license?: PhotoCreditLink | null;
  /** For a share-alike photo: where it came from, a link to it. */
  source?: PhotoCreditLink | null;
};

type PhotoCreditLink = { name: string; url: string };

const UNDER_PHOTO: ViewStyle = { marginTop: space.x1 };

// A space stands between the parts, never inside a link.
const SPACE = ' ';

function part(link: PhotoCreditLink, testID: string): ReactNode {
  return (
    <>
      {SPACE}
      <Link href={link.url} external={true} testID={testID}>
        {link.name}
      </Link>
    </>
  );
}

/**
 * C-PhotoCredit: the credit under a photo on a person's page (D-333), then the licence and the
 * source as links where they are given (D-1111). Never over the photo.
 */
export function PhotoCredit({ text, license, source }: PhotoCreditProps): JSX.Element {
  return (
    <View style={UNDER_PHOTO}>
      <Text role="meta" tone="secondary" selectable={true}>
        {text}
        {license == null ? null : part(license, 'photo-credit.license')}
        {source == null ? null : part(source, 'photo-credit.source')}
      </Text>
    </View>
  );
}
