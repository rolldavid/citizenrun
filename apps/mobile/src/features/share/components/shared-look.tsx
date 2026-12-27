import { canvasColorsFrom, illustrationFor } from '@citizenrun/cards';
import {
  APP_PICTURES,
  buildSharedCard,
  buildSharedRow,
  sharedCardAlt,
  SharedCardCanvas,
  SharedThumbnailCanvas,
} from '@citizenrun/cards/shared';
import type { SharedThing, TFunction } from '@citizenrun/shared';
import { useContext, useMemo, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';

import { useNow } from '@/lib/now';
import { Avatar } from '@/ui/components/avatar';
import { MediaBoxContext, MediaTapLayer } from '@/ui/components/media-tap-layer';
import { OfficeTile } from '@/ui/components/office-tile';
import { Skeleton } from '@/ui/components/skeleton';
import { useFontsReady } from '@/ui/fonts';
import { useTheme } from '@/ui/theme';
import { color, issue, radius } from '@/ui/tokens';

import { useShareT } from './use-share-t';

// What draws a shared thing: its card, its tile and its row in a message. Loaded on demand, by
// './shared-thing', so the drawings stay off every route's first load.

/** The box of a post: as wide as its place, and every card is four wide by five high. */
const BOX: ViewStyle = { width: '100%', aspectRatio: 4 / 5, overflow: 'hidden' };
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

/** What a card is read as, for a screen reader. */
export function sharedAlt(
  shared: SharedThing,
  t: TFunction,
  ctx: { locale: string; now: Date },
): string {
  return sharedCardAlt(shared, t, ctx);
}

/** A line whose last number, a district's or a year's, never stands alone on a line of its own. */
function withItsNumber(line: string): string {
  return line.replace(/ (?=\d+$)/u, '\u00a0');
}

/** A shared thing in a message: its large words, the lines that make them true, and its picture. */
export type SharedRow = { title: string; lines: readonly string[]; leading: ReactElement };

export function sharedRow(
  shared: SharedThing,
  t: TFunction,
  ctx: { locale: string; now: Date },
): SharedRow {
  const { title, picture, ...row } = buildSharedRow(shared, t, ctx);
  const lines = row.lines.map(withItsNumber);
  if (picture === null) {
    // What is checked or gone has no picture: whose it is stands as initials, or as a plain tile.
    const [name] = lines;
    const isPersons = shared.type !== 'office' && shared.type !== 'result';
    return {
      title,
      lines,
      leading:
        isPersons && name !== undefined ? (
          <Avatar size="md" image={null} name={name} handle={null} decorative={true} />
        ) : (
          <OfficeTile illustration={null} size="lg" decorative={true} />
        ),
    };
  }
  return {
    title,
    lines,
    leading:
      picture.kind === 'person' ? (
        <Avatar
          size="md"
          image={
            picture.avatar === null ? null : { key: picture.avatar.key, url: picture.avatar.url }
          }
          name={picture.name}
          handle={null}
          decorative={true}
        />
      ) : (
        <OfficeTile
          illustration={illustrationFor(picture.officeTypeId)}
          size="lg"
          decorative={true}
        />
      ),
  };
}

type Drawing = 'card' | 'tile' | 'square';

/** The thing's own canvas, `width` wide. It says nothing itself: who holds it names it. */
export function SharedCanvas({
  shared,
  width,
  drawing,
}: {
  shared: SharedThing;
  width: number;
  drawing: Drawing;
}): JSX.Element {
  const theme = useTheme();
  const { t, locale } = useShareT();
  const now = useNow();
  const model = useMemo(
    () => buildSharedCard(shared, t, { locale, now }, APP_PICTURES),
    [shared, t, locale, now],
  );
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  return drawing === 'card' ? (
    <SharedCardCanvas model={model} colors={colors} width={width} />
  ) : (
    <SharedThumbnailCanvas
      model={model}
      colors={colors}
      width={width}
      square={drawing === 'square'}
    />
  );
}

/**
 * The card in a post's 4:5 box, as large as the box. A press opens the page of the thing, and
 * where it has none, what the box itself opens; two presses do what they do on a photo. The link
 * lies over the card and holds none of it: the card's words are a picture's, read as its alt text.
 */
export function SharedCardInBox({
  shared,
  onOpenThing,
  testID,
}: {
  shared: SharedThing;
  onOpenThing: ((href: string) => void) | undefined;
  testID: string;
}): JSX.Element {
  const { t, locale } = useShareT();
  const now = useNow();
  const box = useContext(MediaBoxContext);
  const fontsReady = useFontsReady();
  const [width, setWidth] = useState<number | null>(null);
  const alt = sharedAlt(shared, t, { locale, now });
  const { corner = radius.none } = box;
  const { href: thing } = shared;
  const href = thing ?? box.href;
  const onOpen =
    thing === null || onOpenThing === undefined
      ? box.onOpen
      : () => {
          onOpenThing(thing);
        };
  const picture = href === null ? { role: 'img' as const, 'aria-label': alt } : HIDDEN;
  return (
    <View
      style={[BOX, { borderRadius: corner }]}
      onLayout={(event: LayoutChangeEvent) => {
        setWidth(event.nativeEvent.layout.width);
      }}
    >
      <View style={FILL} {...picture}>
        {width === null || !fontsReady ? (
          <Skeleton shape="canvas" />
        ) : (
          <SharedCanvas shared={shared} width={width} drawing="card" />
        )}
      </View>
      <MediaBoxContext value={{ ...box, href, onOpen }}>
        <MediaTapLayer label={alt} testID={testID}>
          {null}
        </MediaTapLayer>
      </MediaBoxContext>
    </View>
  );
}

const HIDDEN = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;
