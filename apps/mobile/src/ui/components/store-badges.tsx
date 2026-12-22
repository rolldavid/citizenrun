import { lazy, Suspense, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ImageSourcePropType, ImageURISource, ViewStyle } from 'react-native';

import { useTight } from '@/ui/shells/use-tight';
import { STORE_BADGE_ART } from '@/ui/store-badge-art';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { Pressable } from './pressable';

type Store = 'apple' | 'google';

export type StoreBadgesProps = {
  /** The app's page in each store; null where there is none yet, and then no badge is drawn. */
  appStoreUrl: string | null;
  playStoreUrl: string | null;
  onOpen: (store: Store) => void;
  /** The accessible name of each badge, translated. */
  appleLabel: string;
  googleLabel: string;
  /** Side by side, or one above the other. A row becomes a stack on a tight layout. */
  layout: 'row' | 'stack';
  testIDs: { apple: string; google: string };
};

/**
 * The image library's view. It is loaded when the first badge is drawn, so a screen that draws
 * none does not carry it.
 */
const BadgeImage = lazy(async () => ({ default: (await import('expo-image')).Image }));

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const STACK: ViewStyle = { alignItems: 'center', gap: space.x3 };

/** One file of an artwork, as the image library takes it: its address and the size it names. */
type ArtFile = { uri: string; width?: number; height?: number };

function fileOf(one: ImageURISource): ArtFile | null {
  if (one.uri === undefined) {
    return null;
  }
  return {
    uri: one.uri,
    ...(typeof one.width === 'number' ? { width: one.width } : {}),
    ...(typeof one.height === 'number' ? { height: one.height } : {}),
  };
}

function isList(
  source: ImageURISource | readonly ImageURISource[],
): source is readonly ImageURISource[] {
  return Array.isArray(source);
}

/** An artwork as the image library takes it: a bundled file by its number, or its files by address. */
function drawable(source: ImageSourcePropType): number | ArtFile[] {
  if (typeof source === 'number') {
    return source;
  }
  const files = isList(source) ? source : [source];
  return files.map(fileOf).filter((file) => file !== null);
}

/** The width of an artwork over its height, where its source says both; null where it does not. */
function ratioOf(source: number | ArtFile[]): number | null {
  const first = typeof source === 'number' ? undefined : source[0];
  if (first?.width === undefined || first.height === undefined) {
    return null;
  }
  return first.width > 0 && first.height > 0 ? first.width / first.height : null;
}

/** One store's badge: its own artwork, whole, at the height of a target and its own proportions. */
function Badge({
  source,
  label,
  testID,
  onPress,
}: {
  source: ImageSourcePropType;
  label: string;
  testID: string;
  onPress: () => void;
}): JSX.Element {
  // The proportions the file itself gave once it loaded, for a source that names none.
  const [loaded, setLoaded] = useState<number | null>(null);
  const art = drawable(source);
  const ratio = ratioOf(art) ?? loaded;
  const box = { height: size.target, width: size.target * (ratio ?? 1) };
  return (
    // The artwork is the store's: a press neither moves nor fills it.
    <Pressable role="link" label={label} testID={testID} feedback="none" onPress={onPress}>
      <View style={box}>
        <Suspense fallback={null}>
          <BadgeImage
            source={art}
            contentFit="contain"
            // The link carries the badge's name: the picture itself says nothing more.
            alt=""
            accessibilityLabel=""
            style={box}
            onLoad={(event) => {
              const { width, height } = event.source;
              if (width > 0 && height > 0) {
                setLoaded(width / height);
              }
            }}
          />
        </Suspense>
      </View>
    </Pressable>
  );
}

/**
 * C-StoreBadges: the App Store and Google Play badges, each the store's own artwork, unmodified.
 * A badge is drawn only where its store has both an address and artwork; with none to draw the
 * component draws nothing at all, and nothing ever stands in for a missing badge.
 */
export function StoreBadges({
  appStoreUrl,
  playStoreUrl,
  onOpen,
  appleLabel,
  googleLabel,
  layout,
  testIDs,
}: StoreBadgesProps): JSX.Element | null {
  const theme = useTheme();
  const tight = useTight();
  const apple = appStoreUrl === null ? null : STORE_BADGE_ART.apple;
  const google = playStoreUrl === null ? null : STORE_BADGE_ART.google;
  if (apple === null && google === null) {
    return null;
  }
  return (
    <View style={layout === 'stack' || tight ? STACK : ROW}>
      {apple === null ? null : (
        <Badge
          source={apple[theme.name]}
          label={appleLabel}
          testID={testIDs.apple}
          onPress={() => {
            onOpen('apple');
          }}
        />
      )}
      {google === null ? null : (
        <Badge
          source={google[theme.name]}
          label={googleLabel}
          testID={testIDs.google}
          onPress={() => {
            onOpen('google');
          }}
        />
      )}
    </View>
  );
}
