import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, rule, space } from '@/ui/tokens';

import { Button } from './button';
import { Icon } from './icon';
import { Text } from './text';

export type DropZoneProps = {
  /** "Drag photos or a video here". */
  title: string;
  /** What may be dropped: "Up to 10 photos, or one video up to 60 seconds." */
  helper: string;
  chooseLabel: string;
  onChoose: () => void;
  /** A file is over the page: the caller's own reading of the drag. */
  active: boolean;
  /** The button's id; the block takes `<testID>-zone`. */
  testID: string;
};

const ROOT: ViewStyle = {
  flex: 1,
  alignItems: 'center',
  justifyContent: 'center',
  padding: space.x6,
  borderRadius: radius.card,
};
// The edge lies over the block and takes no room in it, so nothing moves when it thickens.
const EDGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.card,
  borderStyle: 'solid',
};
const TITLE: ViewStyle = { marginTop: space.x4 };
const HELPER: ViewStyle = { marginTop: space.x2 };
const CHOOSE: ViewStyle = { marginTop: space.x6 };

/**
 * C-DropZone: where photos or a video are dropped in the create dialog of a wide window, with a
 * button that chooses them instead. A well with a solid edge; while a file is over the page the
 * edge thickens and darkens in one frame, and nothing else changes. It listens for nothing: the
 * caller reads the drag and says so. The button is the keyboard's way in, and the block is no stop.
 */
export function DropZone({
  title,
  helper,
  chooseLabel,
  onChoose,
  active,
  testID,
}: DropZoneProps): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[ROOT, { backgroundColor: theme.color.well }]} testID={`${testID}-zone`}>
      <View
        style={[
          EDGE,
          active
            ? { borderWidth: rule.focus, borderColor: theme.color.text }
            : { borderWidth: rule.control, borderColor: theme.color.rule },
        ]}
        pointerEvents="none"
        testID={`${testID}-edge`}
      />
      <Icon name="image" size="standard" />
      <View style={TITLE}>
        <Text role="heading" align="center">
          {title}
        </Text>
      </View>
      <View style={HELPER}>
        <Text role="caption" tone="secondary" align="center">
          {helper}
        </Text>
      </View>
      <View style={CHOOSE}>
        <Button variant="secondary" label={chooseLabel} testID={testID} onPress={onChoose} />
      </View>
    </View>
  );
}
