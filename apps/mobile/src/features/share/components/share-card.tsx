import { canvasColorsFrom } from '@citizenrun/cards';
import {
  APP_PICTURES,
  buildSharedCard,
  sharedCardAlt,
  SharedCardCanvas,
} from '@citizenrun/cards/shared';
import type { SharedThing } from '@citizenrun/shared';
import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useNow } from '@/lib/now';
import { Skeleton } from '@/ui/components/skeleton';
import { elevationStyle } from '@/ui/elevation';
import { useFontsReady } from '@/ui/fonts';
import { motion, useRise, useSpringScale } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { color, issue, radius } from '@/ui/tokens';

import { SHARE_TEST_IDS } from './share-test-ids';
import { useShareT } from './use-share-t';

/** Every card is four wide by five high. */
const BOX_RATIO = 4 / 5;
const CLIP: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };

/** The card as followers will see it. A canvas is never drawn in a fallback face. */
function Drawn({ shared, width }: { shared: SharedThing; width: number }): JSX.Element {
  const theme = useTheme();
  const { t, locale } = useShareT();
  const now = useNow();
  const { model, alt } = useMemo(() => {
    const ctx = { locale, now };
    return {
      model: buildSharedCard(shared, t, ctx, APP_PICTURES),
      alt: sharedCardAlt(shared, t, ctx),
    };
  }, [shared, t, locale, now]);
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  return (
    <View role="img" aria-label={alt} testID={SHARE_TEST_IDS.card} style={CLIP}>
      <SharedCardCanvas model={model} colors={colors} width={width} />
    </View>
  );
}

/**
 * The card of the share window. It swings softly into place as it first stands; what the API's
 * answer changes in it afterwards is drawn in place, with no second entrance.
 */
export function ShareCard({
  shared,
  width,
}: {
  shared: SharedThing | null;
  width: number;
}): JSX.Element {
  const theme = useTheme();
  const ready = useFontsReady() && shared !== null;
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (!ready) return undefined;
    const frame = requestAnimationFrame(() => {
      setLanded(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [ready]);
  const rise = useRise(landed, motion.distance.entrance, motion.duration.sheet);
  const swing = useSpringScale(landed ? 1 : null, motion.scale.pressIcon);

  return (
    <View style={{ width, height: width / BOX_RATIO }}>
      {ready ? (
        <Animated.View style={rise}>
          <Animated.View style={swing}>
            <View
              style={[
                { borderRadius: radius.card, backgroundColor: theme.color.surface },
                elevationStyle(theme.name, 'card'),
              ]}
            >
              <Drawn shared={shared} width={width} />
            </View>
          </Animated.View>
        </Animated.View>
      ) : (
        <Skeleton shape="canvas" />
      )}
    </View>
  );
}
