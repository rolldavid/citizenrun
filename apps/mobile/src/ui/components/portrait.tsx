import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';

import { avatarInitials, AvatarPhoto } from './avatar';
import { Text, TextScaleLimit } from './text';

export type PortraitProps = {
  /** The person's photo; null draws the initials. */
  image: { key: string; url: string } | null;
  name: string;
};

const FILL: ViewStyle = {
  width: '100%',
  height: '100%',
  alignItems: 'center',
  justifyContent: 'center',
};

/**
 * C-Portrait: a person on the plate of their page's hero, as an office has its drawing there: the
 * photo, or the initials in the ink of a hero's white pill. It fills the plate, whatever its side, and
 * the plate keeps it from a screen reader: the name stands beside it.
 */
export function Portrait({ image, name }: PortraitProps): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[FILL, image === null ? null : { backgroundColor: theme.color.well }]}>
      {image !== null ? (
        <AvatarPhoto image={image} />
      ) : (
        // The plate does not grow with the text, so neither do its letters.
        <TextScaleLimit max={1}>
          <Text role="initialsLg" tone="heroInk">
            {avatarInitials(name, null)}
          </Text>
        </TextScaleLimit>
      )}
    </View>
  );
}
