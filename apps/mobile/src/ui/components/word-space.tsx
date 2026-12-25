import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from './text';

// Out of the layout, so a word space takes no room in it, and as high as the box it stands in: a
// part-way scrolled row whose first line has left the screen still has its space on the screen.
const WORD_SPACE: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  flexDirection: 'row',
  pointerEvents: 'none',
};

/**
 * A space between two parts of what a control says. Each part stands in a box of its own with
 * nothing between them in the page's text, where the last word of one would run into the first
 * word of the next and the text would not read as the control's name does. It draws nothing and no
 * screen reader meets it.
 */
export function WordSpace(): JSX.Element {
  return (
    <View style={WORD_SPACE}>
      <Text role="caption" hidden={true}>
        {' '}
      </Text>
    </View>
  );
}
