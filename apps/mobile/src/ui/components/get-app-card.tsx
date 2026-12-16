import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Button } from './button';
import { Text } from './text';

export type GetAppCardProps = {
  /** One line, translated. */
  text: string;
  buttonLabel: string;
  onPress: () => void;
  testID: string;
};

const CARD: ViewStyle = { borderRadius: radius.card, padding: space.x4, rowGap: space.x3 };
// The button is as wide as its label, at the start of the card.
const BUTTON: ViewStyle = { alignSelf: 'flex-start' };

/**
 * C-GetAppCard: the get-the-app card of the desktop right column. A raised panel with one line
 * and one small button under it: no heading, no rule round it and no pattern drawn as decoration.
 * It never decides whether it shows: the screen draws it only while no other prompt to get the app
 * is on screen.
 */
export function GetAppCard({ text, buttonLabel, onPress, testID }: GetAppCardProps): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
    >
      <Text role="label">{text}</Text>
      <View style={BUTTON}>
        <Button
          variant="secondary"
          size="sm"
          label={buttonLabel}
          onPress={onPress}
          testID={testID}
        />
      </View>
    </View>
  );
}
