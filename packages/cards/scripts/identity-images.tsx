import type { JSX, ReactElement, ReactNode } from 'react';
import { color, fixed, gradient, radius, size, space } from '@citizenrun/shared';
import type { LinearGradientToken } from '@citizenrun/shared';
import { G, Path, Rect, Svg } from '@citizenrun/cards/primitives';
import {
  MARK,
  MARK_BESIDE_NAME,
  MarkOn,
  MARK_SMALL,
  markFor,
  markSizeOnTile,
} from '../src/brand/mark.ts';
import type { MarkOutline } from '../src/brand/mark.ts';
import { WORDMARK } from '../src/brand/wordmark.ts';
import {
  gradientLine,
  LinearGradientDef,
  paintOf,
  twoStops,
} from '../src/primitives/gradients.tsx';
import type { GradientStop } from '../src/primitives/gradients.tsx';

// DS-identity-assets (D-1094): the drawings of the identity images, the app's icons, its splash
// images and the browser's icons. Every one is the mark of brand/mark.ts, the wordmark of
// brand/wordmark.ts and token values, and nothing else; gen-identity.ts writes them as PNG files.

/** One image: where it is written from the repository's root, its pixels, and its drawing. */
export type IdentityImage = {
  file: string;
  width: number;
  height: number;
  /** False for an image a store or a system refuses with an alpha channel. */
  alpha: boolean;
  element: ReactElement;
};

const IMAGES = 'apps/mobile/assets/images';
const PUBLIC = 'apps/mobile/public';

/** The side of an app icon, of each Android layer and of the store's icon. */
export const ICON_SIDE = 1024;

/**
 * An Android adaptive layer is 108 dp wide. A launcher shows the 72 dp in its middle under its own
 * mask, and promises nothing outside a circle 66 dp across.
 */
export const ADAPTIVE = { layer: 108, shown: 72, safe: 66 } as const;

/** A notification icon is 24 dp, drawn here at four pixels to the dp, with 1 dp clear on every side. */
export const NOTIFICATION = { side: 96, clear: 4 } as const;

/**
 * The browser's icon: a flat tile, drawn at three pixels to the point of its smallest size. The
 * mark's disc takes 14 of those 16 points, so its edges fall on whole pixels at 16, 32 and 48.
 */
export const FAVICON = { side: 48, markShare: 14 / 16 } as const;

/** The icon iOS shows for a page saved to the home screen. */
export const TOUCH_ICON_SIDE = 180;

/** The two sizes of the web manifest's icons. */
export const MANIFEST_ICON_SIDES = { small: 192, large: 512 } as const;

/**
 * The icons of the builds that are not the store's, so the three apps are told apart on one phone:
 * development is the white mark on ink, staging the cobalt mark on white. Each is one flat field.
 */
export const VARIANT_ICONS = {
  development: { field: fixed.ink, mark: fixed.appIconMark },
  staging: { field: fixed.white, mark: fixed.cobalt },
} as const;

/** The splash image is drawn at four pixels to the point. */
export const SPLASH_SCALE = 4;

/** The side of the mark on the splash image, in points: as beside the name in the app. */
const SPLASH_MARK = Math.round(size.wordmarkCap.splash * MARK_BESIDE_NAME.side);

/** The splash image in points: the lockup as the rail draws it. */
export const SPLASH = {
  mark: SPLASH_MARK,
  gap: space.x2,
  cap: size.wordmarkCap.splash,
  width: Math.ceil(
    SPLASH_MARK + space.x2 + (size.wordmarkCap.splash * WORDMARK.width) / WORDMARK.height,
  ),
  height: SPLASH_MARK,
} as const;

/** The app icon's field: its three stops at the hero gradient's offsets and angle. */
const FIELD: LinearGradientToken = {
  ...gradient.light.hero,
  stops: fixed.appIconField.map((stop, index): GradientStop => {
    const offset = gradient.light.hero.stops[index]?.[1];
    if (offset === undefined) {
      throw new Error('The icon field has a stop the hero gradient does not.');
    }
    return [stop, offset];
  }),
  size: 1,
};

type Box = { x: number; y: number; width: number; height: number };

/** A box painted with a gradient token across itself, as the app paints one. */
function Fill(props: {
  id: string;
  token: LinearGradientToken;
  box: Box;
  rx?: number;
}): JSX.Element {
  const { id, token, box } = props;
  return (
    <>
      <LinearGradientDef id={id} line={gradientLine(token.angle, box)} stops={token.stops} />
      <Rect {...box} fill={paintOf(id)} {...(props.rx === undefined ? {} : { rx: props.rx })} />
    </>
  );
}

function Frame(props: { width: number; height: number; children: ReactNode }): JSX.Element {
  return (
    <Svg
      width={props.width}
      height={props.height}
      viewBox={`0 0 ${String(props.width)} ${String(props.height)}`}
    >
      {props.children}
    </Svg>
  );
}

/** The mark centred in a square of `side`, its box `markSide` wide. */
function Centred(props: {
  side: number;
  markSide: number;
  outline: MarkOutline;
  fill: string;
}): JSX.Element {
  const at = (props.side - props.markSide) / 2;
  return <MarkOn outline={props.outline} x={at} y={at} size={props.markSide} fill={props.fill} />;
}

/** The app icon and the store's: the field to every edge, the mark as on its tile. The platform masks it. */
export function iconElement(side: number): ReactElement {
  return (
    <Frame width={side} height={side}>
      <Fill id="field" token={FIELD} box={{ x: 0, y: 0, width: side, height: side }} />
      <Centred
        side={side}
        markSide={markSizeOnTile(side)}
        outline={MARK}
        fill={fixed.appIconMark}
      />
    </Frame>
  );
}

/** The icon of a build that is not the store's: the app icon's drawing on that build's flat field. */
function variantIconElement(variant: keyof typeof VARIANT_ICONS): ReactElement {
  const { field, mark } = VARIANT_ICONS[variant];
  return (
    <Frame width={ICON_SIDE} height={ICON_SIDE}>
      <Rect x={0} y={0} width={ICON_SIDE} height={ICON_SIDE} fill={field} />
      <Centred side={ICON_SIDE} markSide={markSizeOnTile(ICON_SIDE)} outline={MARK} fill={mark} />
    </Frame>
  );
}

/**
 * The web manifest's icon for a system that masks nothing: the app icon as a tile of its own, its
 * corners those of the lockup's tile, on clear pixels. The maskable one is the app icon itself: its
 * disc is two thirds of the side, inside the four fifths every mask keeps.
 */
function tileIconElement(side: number): ReactElement {
  return (
    <Frame width={side} height={side}>
      <Fill
        id="field"
        token={FIELD}
        box={{ x: 0, y: 0, width: side, height: side }}
        rx={(side * radius.small) / size.chipSmall}
      />
      <Centred
        side={side}
        markSide={markSizeOnTile(side)}
        outline={MARK}
        fill={fixed.appIconMark}
      />
    </Frame>
  );
}

/** The mark's box on an adaptive layer: as on a tile the size of the part a launcher shows. */
export function adaptiveMarkSide(side: number): number {
  return markSizeOnTile((side * ADAPTIVE.shown) / ADAPTIVE.layer);
}

/** An Android layer that holds the mark alone: the foreground, and the monochrome layer a theme tints. */
function adaptiveMarkElement(fill: string = fixed.appIconMark): ReactElement {
  return (
    <Frame width={ICON_SIDE} height={ICON_SIDE}>
      <Centred side={ICON_SIDE} markSide={adaptiveMarkSide(ICON_SIDE)} outline={MARK} fill={fill} />
    </Frame>
  );
}

function adaptiveBackgroundElement(): ReactElement {
  return (
    <Frame width={ICON_SIDE} height={ICON_SIDE}>
      <Fill id="field" token={FIELD} box={{ x: 0, y: 0, width: ICON_SIDE, height: ICON_SIDE }} />
    </Frame>
  );
}

/**
 * The icon iOS shows in its dark appearance: the mark in the dark theme's drawing gradient, on no
 * ground, because the system lays its own dark ground under it. The build keeps this image's clear
 * pixels, and fills those of the other two.
 */
function iosDarkElement(): ReactElement {
  const markSide = markSizeOnTile(ICON_SIDE);
  const at = (ICON_SIDE - markSide) / 2;
  // In the outline's own units: the gradient is scaled and moved with the shape it fills.
  const box = { x: 0, y: 0, width: MARK.size, height: MARK.size };
  return (
    <Frame width={ICON_SIDE} height={ICON_SIDE}>
      <LinearGradientDef
        id="mark"
        line={gradientLine(gradient.dark.art.angle, box)}
        stops={gradient.dark.art.stops}
      />
      <MarkOn outline={MARK} x={at} y={at} size={markSide} fill={paintOf('mark')} />
    </Frame>
  );
}

/** The ground of the icon iOS tints: two grays, from the top edge to the bottom one. */
const TINTED_FIELD: LinearGradientToken = {
  kind: 'linear',
  angle: 180,
  stops: twoStops(...fixed.appIconTintedField),
  size: 1,
};

/**
 * The icon iOS tints: the mark in white on a gray ground with no clear pixel. The system reads the
 * brightness of each pixel and lays the person's tint over it, so the image holds no color.
 */
function iosTintedElement(): ReactElement {
  return (
    <Frame width={ICON_SIDE} height={ICON_SIDE}>
      <Fill
        id="field"
        token={TINTED_FIELD}
        box={{ x: 0, y: 0, width: ICON_SIDE, height: ICON_SIDE }}
      />
      <Centred
        side={ICON_SIDE}
        markSide={markSizeOnTile(ICON_SIDE)}
        outline={MARK}
        fill={fixed.appIconMark}
      />
    </Frame>
  );
}

/** The Android notification icon: the small drawing in white on nothing. The system tints it. */
function notificationElement(): ReactElement {
  const { side, clear } = NOTIFICATION;
  return (
    <Frame width={side} height={side}>
      <Centred
        side={side}
        markSide={side - 2 * clear}
        outline={MARK_SMALL}
        fill={fixed.appIconMark}
      />
    </Frame>
  );
}

/**
 * The browser's icon: the small drawing in white on a flat cobalt tile, because a gradient does not
 * read at 16 pixels. The mark takes more of this tile than of a large one, so its rings stay open.
 */
function faviconElement(): ReactElement {
  const { side, markShare } = FAVICON;
  return (
    <Frame width={side} height={side}>
      <Rect
        x={0}
        y={0}
        width={side}
        height={side}
        rx={(side * radius.small) / size.chipSmall}
        fill={fixed.cobalt}
      />
      <Centred
        side={side}
        markSide={side * markShare}
        outline={MARK_SMALL}
        fill={fixed.appIconMark}
      />
    </Frame>
  );
}

/** The splash image of a theme: the lockup, the mark in its gradient then the name, on no ground. */
function splashElement(theme: 'light' | 'dark'): ReactElement {
  const s = SPLASH_SCALE;
  const side = SPLASH.mark * s;
  const { angle, stops } = gradient[theme].mark;
  const cap = SPLASH.cap * s;
  const nameScale = cap / WORDMARK.height;
  return (
    <Frame width={SPLASH.width * s} height={SPLASH.height * s}>
      <LinearGradientDef
        id="mark"
        line={gradientLine(angle, { x: 0, y: 0, width: MARK_SMALL.size, height: MARK_SMALL.size })}
        stops={stops}
      />
      <MarkOn outline={markFor(SPLASH.mark)} x={0} y={0} size={side} fill={paintOf('mark')} />
      <G
        transform={`translate(${String((SPLASH.mark + SPLASH.gap) * s)} ${String((side - cap) / 2)}) scale(${String(nameScale)})`}
      >
        <Path d={WORDMARK.d} fill={color[theme].text} />
      </G>
    </Frame>
  );
}

/** Every identity image, in the order they are written. */
export function identityImages(): IdentityImage[] {
  const square = (file: string, side: number, alpha: boolean, element: ReactElement) => ({
    file,
    width: side,
    height: side,
    alpha,
    element,
  });
  const splash = { width: SPLASH.width * SPLASH_SCALE, height: SPLASH.height * SPLASH_SCALE };
  const { small, large } = MANIFEST_ICON_SIDES;
  return [
    square(`${IMAGES}/icon.png`, ICON_SIDE, false, iconElement(ICON_SIDE)),
    square(`${IMAGES}/ios-icon-dark.png`, ICON_SIDE, true, iosDarkElement()),
    square(`${IMAGES}/ios-icon-tinted.png`, ICON_SIDE, false, iosTintedElement()),
    square(`${IMAGES}/icon-development.png`, ICON_SIDE, false, variantIconElement('development')),
    square(`${IMAGES}/icon-staging.png`, ICON_SIDE, false, variantIconElement('staging')),
    square(`${IMAGES}/adaptive-icon.png`, ICON_SIDE, true, adaptiveMarkElement()),
    square(
      `${IMAGES}/adaptive-icon-staging.png`,
      ICON_SIDE,
      true,
      adaptiveMarkElement(VARIANT_ICONS.staging.mark),
    ),
    square(`${IMAGES}/adaptive-icon-monochrome.png`, ICON_SIDE, true, adaptiveMarkElement()),
    square(`${IMAGES}/adaptive-icon-background.png`, ICON_SIDE, false, adaptiveBackgroundElement()),
    square(`${IMAGES}/notification-icon.png`, NOTIFICATION.side, true, notificationElement()),
    square(`${IMAGES}/favicon.png`, FAVICON.side, true, faviconElement()),
    { file: `${IMAGES}/splash-icon.png`, ...splash, alpha: true, element: splashElement('light') },
    {
      file: `${IMAGES}/splash-icon-dark.png`,
      ...splash,
      alpha: true,
      element: splashElement('dark'),
    },
    square(`${PUBLIC}/apple-touch-icon.png`, TOUCH_ICON_SIDE, false, iconElement(TOUCH_ICON_SIDE)),
    square(`${PUBLIC}/icon-192.png`, small, true, tileIconElement(small)),
    square(`${PUBLIC}/icon-512.png`, large, true, tileIconElement(large)),
    square(`${PUBLIC}/icon-maskable-512.png`, large, false, iconElement(large)),
  ];
}
