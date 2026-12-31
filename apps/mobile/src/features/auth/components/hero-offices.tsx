import {
  OfficeArtSvg,
  ThumbnailCanvas,
  buildOfficeThumb,
  canvasColorsFrom,
  clipText,
  fitTitle,
  illustrationFor,
  measureText,
  runAgainstAltText,
} from '@citizenrun/cards';
import type { RunAgainstData, ThumbModel } from '@citizenrun/cards';
import { typeRoles } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useOfficeNow } from '@/lib/filing-clock';
import { useFontsReady } from '@/ui/fonts';
import { MeasureRuns } from '@/ui/components/measure-runs';
import { Text } from '@/ui/components/text';
import { motion, useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import {
  OFFICE_FAMILY_TINT,
  OFFICE_ILLUSTRATION_FAMILY,
  color,
  issue,
  radius,
  space,
} from '@/ui/tokens';

import {
  HERO_PICTURES,
  PICTURE_GAP,
  PLATE_GAP,
  PLATE_INSET,
  PLATE_LINE,
  PLATE_PICTURE_MIN,
  plateWords,
} from './auth-layout';
import type { BandTile, PlateSays } from './auth-layout';
import { AUTH_NAMESPACES } from './auth-translation';

const NO_OFFICES: readonly OfficeSummary[] = [];
const ROW: ViewStyle = { flexDirection: 'row' };
/** The fade of the offices begins a frame after they come. */
const COVERED_MS = 2 * motion.duration.fade;
const OVER: ViewStyle = { position: 'absolute', top: 0, left: 0 };
const TILE: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };
/** The drawings that fill the row where fewer offices close soon, each over the kind of office it is of. */
const DRAWINGS = ['school-board', 'city-council', 'sheriff'] as const;
/** A drawing's side as a share of its plate's width. */
const DRAWING_SHARE = 0.6;
const PLATE_DRAWING_SHARE = 0.72;
/** A tile a third of a phone wide has the smaller corners of a row. */
const SMALL_PLATE: ViewStyle = {
  borderRadius: radius.row,
  overflow: 'hidden',
  backgroundColor: color.light.surface,
};
const PLATE_PICTURE: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
const PLATE_TEXT: ViewStyle = { padding: PLATE_INSET };
/** Titles stand level across the row, and so do figures; a row of names alone has them in the middle. */
const APART: ViewStyle = { justifyContent: 'space-between' };
const MIDDLE: ViewStyle = { justifyContent: 'center' };
const LINES: ViewStyle = { gap: PLATE_LINE };
/** The title in the face it is drawn in, at its one size, on two lines at most. */
const TITLE = { face: 'medium', size: typeRoles.meta.size } as const;
const TITLE_STEPS = [[TITLE.size, 2]] as const;
const PLACE = { face: 'regular', size: typeRoles.caption.size } as const;
const PLATE: ViewStyle = {
  ...TILE,
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x3,
  padding: space.x3,
  backgroundColor: color.light.surface,
};
// A drawing on a gradient stands on a white plate, in its light colors in both themes.
const PLATE_ROLES = {
  ink: color.light.artStart,
  paper: color.light.surface,
  tone: color.light.artTint,
  spot: color.light.accent,
  body: [color.light.artStart, color.light.artEnd],
} as const;

function dataOf(office: OfficeSummary): RunAgainstData {
  // An office that comes from a list has no stage result with it.
  return { office, featuredPerson: office.featuredOfficeholder, lastResult: null };
}

type Figure = Extract<ThumbModel, { kind: 'office' }>['figure'];

/** The place, and its state by name and by code. */
type Place = { text: string; state: string; code: string };

/**
 * The place on one line: whole, else its state alone, since the title over it says the rest, else
 * the state's code. No word is cut.
 */
function placeLine({ text, state, code }: Place, measure: number): string {
  return [text, state].find((line) => measureText(line, PLACE) <= measure) ?? code;
}

/**
 * The title, broken into its lines here, so that none is left to break in the middle of a word. A
 * title too long for them ends after a whole word, and a word too long for a line ends that line.
 */
function titleLines(title: string, measure: number): string {
  const { lines } = fitTitle(title, TITLE_STEPS, measure, TITLE.face);
  const text = lines.join(' ').replace(/…$/u, '');
  // Where only a word is too long, nothing is left out after the last line.
  const kept = text === title ? [...lines.slice(0, -1), lines.at(-1)?.replace(/…$/u, '')] : lines;
  return kept.map((line) => clipText(line ?? '', TITLE, measure)).join('\n');
}

type PlateWords = {
  title: string;
  /** Null for a kind of office, which is in no place. */
  place: Place | null;
  figure: Figure;
};

/**
 * An office on a phone, where a tile is a third of the band: its drawing over its title, its place
 * and its strongest figure, in the app's own text, because a canvas this narrow sets its words too
 * small.
 */
function OfficePlate({
  id,
  words: { title, place, figure },
  says,
  tile,
  scale,
}: {
  id: string;
  words: PlateWords;
  /** The same for the three, so their lines stand level. */
  says: PlateSays;
  tile: BandTile;
  /** How many times as large its words are drawn. */
  scale: number;
}): JSX.Element {
  const high = plateWords(says, scale);
  const measure = (tile.width - 2 * PLATE_INSET) / scale;
  return (
    <View style={[SMALL_PLATE, { width: tile.width, height: tile.height }]}>
      <PlatePicture id={id} width={tile.width} height={tile.height - high} />
      <View style={[PLATE_TEXT, { height: high }, says === 'name' ? MIDDLE : APART]}>
        <View style={LINES}>
          <Text role="meta" tone="heroInk" numberOfLines={2}>
            {titleLines(title, measure)}
          </Text>
          {place === null ? null : (
            <Text role="caption" tone="heroInk" numberOfLines={1}>
              {placeLine(place, measure)}
            </Text>
          )}
        </View>
        {figure === null || says !== 'pay' ? null : (
          <View>
            <Text role="bodyStrong" tone="heroInk" numberOfLines={1}>
              {figure.before === null ? figure.value : `${figure.before} ${figure.value}`}
            </Text>
            {figure.after === null ? null : (
              <Text role="meta" tone="heroInk" numberOfLines={1}>
                {figure.after}
              </Text>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

/** The drawing on the light tint of its family. */
function PlatePicture({
  id,
  width,
  height,
}: {
  id: string;
  width: number;
  height: number;
}): JSX.Element {
  const family = OFFICE_ILLUSTRATION_FAMILY[id];
  const ground = color.light[family === undefined ? 'tintBlue' : OFFICE_FAMILY_TINT[family]];
  const side = Math.round(Math.min(height - 2 * space.x2, width * PLATE_DRAWING_SHARE));
  return (
    <View style={[PLATE_PICTURE, { width, height, backgroundColor: ground }]}>
      <OfficeArtSvg id={id} size={side} roles={{ ...PLATE_ROLES, paper: ground }} />
    </View>
  );
}

/** A kind of office as its drawing: a picture that says nothing a reader needs. */
function DrawnOffice({
  id,
  says,
  tile,
  scale,
}: {
  id: (typeof DRAWINGS)[number];
  says: PlateSays;
  tile: BandTile;
  scale: number;
}): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const names = {
    'school-board': t('auth:hero.offices.schoolBoard'),
    'city-council': t('auth:hero.offices.cityCouncil'),
    sheriff: t('auth:hero.offices.sheriff'),
  };
  const { width, height } = tile;
  if (tile.kind !== 'canvas') {
    return (
      <View
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {tile.kind === 'plate' ? (
          <OfficePlate
            id={id}
            words={{ title: names[id], place: null, figure: null }}
            says={says}
            tile={tile}
            scale={scale}
          />
        ) : (
          <View style={SMALL_PLATE}>
            <PlatePicture id={id} width={width} height={height} />
          </View>
        )}
      </View>
    );
  }
  return (
    <View
      style={[PLATE, { width, height }]}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <OfficeArtSvg id={id} size={Math.round(width * DRAWING_SHARE)} roles={PLATE_ROLES} />
      <Text role="label" tone="heroInk" align="center">
        {names[id]}
      </Text>
    </View>
  );
}

/** One row of the offices, with a drawing in each place no office came for. It fades in. */
function OfficeRow({
  offices,
  tile: box,
  scale,
}: {
  offices: readonly OfficeSummary[];
  /** The size of each, and how it is drawn. */
  tile: BandTile;
  scale: number;
}): JSX.Element {
  const { t, i18n } = useTranslation(['cards', 'common']);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  const words = t as unknown as TFunction;
  const theme = useTheme();
  const now = useOfficeNow(offices);
  // The words of a tile are measured with the app's own fonts.
  const ready = useFontsReady();
  // Drawn clear first, so the fade has somewhere to come from.
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (!ready) return undefined;
    const frame = requestAnimationFrame(() => {
      setArrived(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [ready]);
  const fade = useFade(arrived);
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  // No kind of office is there twice: a drawing of one that a real tile shows gives its place up.
  const drawings = useMemo(() => {
    const shown = new Set(offices.map((office) => illustrationFor(office.officeTypeId)));
    return DRAWINGS.filter((id) => !shown.has(id)).slice(
      0,
      Math.max(0, HERO_PICTURES - offices.length),
    );
  }, [offices]);
  const locale = i18n.language;
  const tiles = useMemo(
    () =>
      ready
        ? offices.map((office) => {
            const ctx = { locale, now };
            return {
              id: office.id,
              drawing: illustrationFor(office.officeTypeId),
              state: words(`common:state.${office.state.toLowerCase()}`, {
                defaultValue: office.state,
              }),
              code: office.state,
              model: buildOfficeThumb(dataOf(office), words, ctx),
              alt: runAgainstAltText(dataOf(office), words, ctx),
            };
          })
        : [],
    [ready, offices, words, locale, now],
  );
  // The place comes before the pay: a pay with no place says little.
  const says: PlateSays =
    tiles.length === 0
      ? 'name'
      : tiles.some((tile) => tile.model.figure !== null) &&
          box.height >= PLATE_PICTURE_MIN + plateWords('pay', scale)
        ? 'pay'
        : 'place';
  return (
    <Animated.View style={[ROW, { gap: box.kind === 'canvas' ? PICTURE_GAP : PLATE_GAP }, fade]}>
      {tiles.map((tile) => (
        <View
          key={tile.id}
          style={box.kind === 'canvas' ? TILE : null}
          accessible={true}
          role="img"
          aria-label={tile.alt}
        >
          <View
            aria-hidden={true}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
          >
            {box.kind === 'canvas' ? (
              <ThumbnailCanvas model={tile.model} colors={colors} width={box.width} />
            ) : (
              <OfficePlate
                id={tile.drawing}
                words={{
                  title: tile.model.title,
                  place: { text: tile.model.place, state: tile.state, code: tile.code },
                  figure: tile.model.figure,
                }}
                says={says}
                tile={box}
                scale={scale}
              />
            )}
          </View>
        </View>
      ))}
      {ready
        ? drawings.map((id) => (
            <DrawnOffice key={id} id={id} says={says} tile={box} scale={scale} />
          ))
        : null}
    </Animated.View>
  );
}

/** Letters drawn this much larger than the app asks for are the browser's doing, not a rounding. */
const LARGER_FROM = 1.05;
/** A line of figures, long enough for its width to tell the size. Nobody sees or hears it. */
const MEASURED = '0'.repeat(20);

/**
 * How many times as large the words here are drawn: the text size the app is told, or a larger one that
 * only the browser gives its letters, which nothing tells the app and a line of words shows. `onScale`
 * hears it each time the line is measured.
 */
function useDrawnScale(
  hasWords: boolean,
  onScale: ((scale: number) => void) | undefined,
): {
  scale: number;
  line: JSX.Element | null;
} {
  const told = Math.max(useBreakpoint().fontScale, useTheme().textScale);
  const ready = useFontsReady();
  const [scale, setScale] = useState(told);
  const measured = (width: number): void => {
    const drawn = width / measureText(MEASURED, TITLE);
    const next = drawn > told * LARGER_FROM ? drawn : told;
    setScale(next);
    onScale?.(next);
  };
  return {
    scale: Math.max(told, scale),
    // Out of sight, in the role of a plate's title.
    line:
      ready && hasWords ? (
        <MeasureRuns
          role="meta"
          runs={[MEASURED]}
          onRun={(_, width) => {
            measured(width);
          }}
        />
      ) : null,
  };
}

/**
 * The three offices of the sign-in hero, beside the step or over it: the real ones whose filing closes soon, as the
 * grid draws them, and a drawing in each place no office came for, so the row is never thin. While
 * they are on their way drawings stand in all three places, and the offices fade in over them. They are
 * pictures and not links: a person who is signing up is not led away from it, and the first Tab
 * reaches the step.
 */
export function HeroOffices({
  offices,
  tile,
  onScale,
}: {
  /** Null while they are on their way. */
  offices: readonly OfficeSummary[] | null;
  tile: BandTile;
  /** How many times as large the words are drawn, for whoever chooses the tile. */
  onScale?: (scale: number) => void;
}): JSX.Element {
  const { scale, line } = useDrawnScale(tile.kind === 'plate', onScale);
  // The drawings that stood in the offices' places go once the offices have faded in over them.
  const [standing, setStanding] = useState(offices === null);
  const arrived = offices === null || (standing && offices.length === 0) ? null : offices;
  const isCovered = standing && arrived !== null;
  useEffect(() => {
    if (!isCovered) return undefined;
    const timer = setTimeout(() => {
      setStanding(false);
    }, COVERED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isCovered]);
  return (
    <View>
      {line}
      {standing ? <OfficeRow offices={NO_OFFICES} tile={tile} scale={scale} /> : null}
      {arrived === null ? null : (
        <View style={standing ? OVER : null}>
          <OfficeRow offices={arrived.slice(0, HERO_PICTURES)} tile={tile} scale={scale} />
        </View>
      )}
    </View>
  );
}
