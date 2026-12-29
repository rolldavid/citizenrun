import {
  CANVAS,
  LandingCardCanvas,
  illustrationFor,
  landingCanvasHeight,
  landingCardSteps,
} from '@citizenrun/cards';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import { ActionRow } from '@/ui/components/action-row';
import { OfficeTile } from '@/ui/components/office-tile';
import { Pressable } from '@/ui/components/pressable';
import { SKELETON_TEXT_BAR, Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useFontsReady } from '@/ui/fonts';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Unread, useCanvasColors, useLandingText } from './landing-parts';
import { presentLandingCard } from './landing-present';

const CARD: ViewStyle = { borderRadius: radius.card };
const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.cardHeaderMin,
  paddingHorizontal: space.x4,
};
/**
 * The header in the height the page keeps for it: its room is over the words, where the card's edge
 * is, and the canvas under it brings its own. Its sides are the canvas's own margin.
 */
function headerOf(width: number): ViewStyle {
  const side = Math.round((width * CANVAS.margin) / CANVAS.width);
  return {
    ...HEADER,
    paddingTop: size.cardHeaderMin - size.officeTile.md,
    paddingHorizontal: side,
  };
}
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const BARS: ViewStyle = { flex: 1, gap: space.x2 };
/** A canvas without its empty room is lower than the shape that waits for it. */
const CROP: ViewStyle = { overflow: 'hidden' };
const OVER: ViewStyle = { position: 'absolute', top: 0, left: 0 };

/**
 * The featured office on the hero: the card the feed draws, at the width the window leaves it, with
 * no rows under its three actions. A visitor's press on one asks for an account in place.
 */
export function LandingCard({ entry, width }: { entry: OfficeEntry; width: number }): JSX.Element {
  const theme = useTheme();
  const { t, ctx } = useLandingText([entry.office]);
  const colors = useCanvasColors();
  const fontsReady = useFontsReady();
  const { office, href, actions } = entry;
  const { model, alt, line, place } = useMemo(
    () => presentLandingCard(office, t, ctx),
    [office, t, ctx],
  );
  const box: ViewStyle = { width, height: landingCanvasHeight(width, landingCardSteps(model)) };
  return (
    <View
      role="group"
      aria-label={office.title}
      style={[
        CARD,
        elevationStyle(theme.name, 'overlay'),
        { width, backgroundColor: theme.color.surface },
      ]}
      testID="landing.card"
    >
      <View style={headerOf(width)}>
        <OfficeTile illustration={illustrationFor(office.officeTypeId)} size="md" />
        <View style={WORDS}>
          <Text role="label">{line}</Text>
          <Text role="caption" tone="secondary">
            {place}
          </Text>
        </View>
      </View>
      <View>
        <Unread>
          {fontsReady ? (
            <LandingCardCanvas model={model} colors={colors} width={width} />
          ) : (
            <View style={[box, CROP]}>
              <Skeleton shape="canvas" />
            </View>
          )}
        </Unread>
        <View style={OVER}>
          <Pressable
            role="link"
            href={href}
            label={alt}
            feedback="none"
            radius={radius.small}
            testID="landing.card-box"
          >
            <View style={box} />
          </Pressable>
        </View>
      </View>
      <ActionRow
        kind="office"
        run={{ state: 'idle' }}
        following={actions.following}
        bookmarked={actions.bookmarked}
        onRun={actions.onRun}
        onToggleFollow={actions.onToggleFollow}
        onToggleBookmark={actions.onToggleBookmark}
        itemKey={entry.itemKey}
        testID="landing.card-actions"
      />
    </View>
  );
}

/** What holds the card's place while an office is on its way: the same box, so nothing moves. */
export function LandingCardSkeleton({ width }: { width: number }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        CARD,
        elevationStyle(theme.name, 'overlay'),
        { width, backgroundColor: theme.color.surface },
      ]}
      testID="landing.card-skeleton"
    >
      <View style={headerOf(width)}>
        <Skeleton shape="block" width={size.officeTile.md} height={size.officeTile.md} />
        <View style={BARS}>
          <Skeleton shape="block" width={width / 2} height={SKELETON_TEXT_BAR} />
          <Skeleton shape="block" width={width / 3} height={SKELETON_TEXT_BAR} />
        </View>
      </View>
      <View style={[{ width, height: landingCanvasHeight(width, landingCardSteps(null)) }, CROP]}>
        <Skeleton shape="canvas" />
      </View>
      <View style={[HEADER, { minHeight: size.actionRow }]}>
        <View style={WORDS}>
          <Skeleton shape="block" height={size.button} />
        </View>
      </View>
    </View>
  );
}
