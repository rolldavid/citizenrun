import { loadShareCatalogs } from '@citizenrun/shared';
import type { PostView, SharedThing, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { sharedOf } from '@/lib/shared-of';
import type { Href } from '@/lib/view-models/common.types';
import { useNow } from '@/lib/now';
import { Button } from '@/ui/components/button';
import type { MediaGridProps } from '@/ui/components/media-grid';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useFontsReady } from '@/ui/fonts';
import { presentPostCell } from '@/ui/present/post-cell';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

import type { SharedRow } from './shared-look';
import { useShareT } from './use-share-t';

// A shared thing where people read it: in a feed, on the page of its post, in a grid and in a
// message. Its drawings and their words load together when the first one is drawn.
const look = onDemand(async () => {
  const [parts] = await Promise.all([import('./shared-look'), loadShareCatalogs()]);
  return parts;
});

// The box of a post, where the drawing did not arrive.
const FAILED: ViewStyle = {
  width: '100%',
  aspectRatio: 4 / 5,
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x3,
  padding: space.x4,
};

/**
 * The card of a shared thing in the 4:5 box of its post, in a feed and on the post's page. The box
 * keeps its size while the drawing loads, and offers to try again where it did not arrive.
 */
export function SharedThingBox({
  shared,
  onOpenThing,
  testID,
}: {
  shared: SharedThing;
  /** Told the page of the thing as a press goes there. */
  onOpenThing?: (href: string) => void;
  testID: string;
}): JSX.Element {
  const { t } = useShareT();
  const theme = useTheme();
  const { parts, failed, retry } = look.useParts();
  if (parts !== null) {
    return <parts.SharedCardInBox shared={shared} onOpenThing={onOpenThing} testID={testID} />;
  }
  if (!failed) return <Skeleton shape="canvas" />;
  return (
    <View style={[FAILED, { backgroundColor: theme.color.well }]} testID={testID}>
      <Text role="body" tone="secondary">
        {t('share:cardFailed')}
      </Text>
      <Button
        variant="quiet"
        label={t('common:ui.retry')}
        onPress={retry}
        testID={`${testID}-retry`}
      />
    </View>
  );
}

/** A shared thing as a cell of a grid of squares; its ground alone until it can be drawn. */
function SharedSquare({ shared, width }: { shared: SharedThing; width: number }): JSX.Element {
  const theme = useTheme();
  const { parts } = look.useParts();
  const fontsReady = useFontsReady();
  return parts === null || !fontsReady ? (
    <View style={{ width, height: width, backgroundColor: theme.color.well }} />
  ) : (
    <parts.SharedCanvas shared={shared} width={width} drawing="square" />
  );
}

/** The words of shared things, which come with their drawings. */
export type SharedWords = {
  /** What the card is read as. */
  alt: (shared: SharedThing) => string;
  row: (shared: SharedThing) => SharedRow;
};

/** The words of shared things; null until they have loaded, and while `wanted` is false. */
export function useSharedWords(wanted: boolean): SharedWords | null {
  const { t, locale } = useShareT();
  const now = useNow();
  const { parts } = look.useParts(wanted);
  return useMemo(() => {
    if (parts === null) return null;
    const ctx = { locale, now };
    return {
      alt: (shared) => parts.sharedAlt(shared, t, ctx),
      row: (shared) => parts.sharedRow(shared, t, ctx),
    };
  }, [parts, t, locale, now]);
}

type GridCell = MediaGridProps['cells'][number];

/** The cells of a grid of squares for posts: the card of what a post shares, or its first photo. */
export function usePostSquares(
  posts: readonly { post: PostView; href: Href }[],
  t: TFunction,
): readonly GridCell[] {
  const words = useSharedWords(posts.some(({ post }) => sharedOf(post) !== null));
  return useMemo(
    () =>
      posts.map((cell): GridCell => {
        const { post, href } = cell;
        const shared = sharedOf(post);
        if (shared === null) return presentPostCell(cell, t);
        return {
          kind: 'slide',
          id: post.id,
          // The grid gives each cell its width.
          canvas: <SharedSquare shared={shared} width={0} />,
          altText:
            words?.alt(shared) ??
            t('share:tile', { name: post.author.name ?? `@${post.author.handle}` }),
          href,
        };
      }),
    [posts, t, words],
  );
}
