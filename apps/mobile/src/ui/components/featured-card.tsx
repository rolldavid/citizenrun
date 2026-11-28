import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Button } from './button';
import { GradientSurface } from './gradient-surface';
import { Pill } from './pill';
import type { PillProps } from './pill';
import { Text } from './text';

export type FeaturedCardProps = {
  /** "5 days left", "Featured". */
  pill: PillProps;
  /** The office. */
  title: string;
  /** One line: the place and the closing date, with any day count beside its date. */
  line: string;
  action: { label: string; href?: string; onPress?: () => void; testID: string };
  testID: string;
};

// The shadow stands under the surface, which cuts its own gradient to the card's corners.
const CARD: ViewStyle = { borderRadius: radius.card };
const INSIDE: ViewStyle = { padding: space.cardPadding, alignItems: 'flex-start' };
const TITLE: ViewStyle = { marginTop: space.x3 };
const LINE: ViewStyle = { marginTop: space.x1 };
const ACTION: ViewStyle = { marginTop: space.x4 };

/**
 * C-FeaturedCard: the one card in a list that leads: the nearest deadline, an open seat with no
 * filer. The featured gradient with one coral glow, a white pill, the office, one line and the one
 * button of the card. It never carries a canvas, a photo or an issue color laid on the gradient,
 * and it never stands inside a card.
 */
export function FeaturedCard({
  pill,
  title,
  line,
  action,
  testID,
}: FeaturedCardProps): JSX.Element {
  const theme = useTheme();
  if (__DEV__ && action.href === undefined && action.onPress === undefined) {
    throw new Error('The button of a featured card needs an address or a press.');
  }
  return (
    <View style={[CARD, elevationStyle(theme.name, 'featured')]} role="group" testID={testID}>
      <GradientSurface gradient="featured" glows={['coral']} radius="card">
        <View style={INSIDE}>
          <Pill {...pill} />
          <View style={TITLE}>
            <Text role="heading" tone="onHero">
              {title}
            </Text>
          </View>
          <View style={LINE}>
            <Text role="body" tone="onHeroSecondary">
              {line}
            </Text>
          </View>
          <View style={ACTION}>
            <Button
              variant="onHero"
              size="sm"
              label={action.label}
              trailingIcon="chevronRight"
              testID={action.testID}
              {...(action.href === undefined ? {} : { href: action.href })}
              {...(action.onPress === undefined ? {} : { onPress: action.onPress })}
            />
          </View>
        </View>
      </GradientSurface>
    </View>
  );
}
