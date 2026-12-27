import {
  OfficeArtSvg,
  ThumbnailCanvas,
  buildOfficeThumb,
  canvasColorsFrom,
  clipText,
  illustrationFor,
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

import { useNow } from '@/lib/now';
import { useFontsReady } from '@/ui/fonts';
import { Text } from '@/ui/components/text';
import { useFade } from '@/ui/motion';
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
  PLATE_PICTURE_MIN,
  plateWords,
} from './auth-layout';
import type { BandTile } from './auth-layout';
import { AUTH_NAMESPACES } from './auth-translation';

const ROW: ViewStyle = { flexDirection: 'row' };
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
const PLATE_PICTURE: ViewStyle = { flex: 1, alignItems: 'center', justifyContent: 'center' };
const PLATE_TEXT: ViewStyle = { padding: PLATE_INSET };
/** Titles stand on one line across the row, and so do figures; a row of names alone has them in the middle. */
const APART: ViewStyle = { justifyContent: 'space-between' };
const MIDDLE: ViewStyle = { justifyContent: 'center' };
const TITLE = { face: 'label', size: typeRoles.meta.size } as const;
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

/**
 * An office on a phone, where a tile is a third of the band: its drawing over its title and its
 * strongest figure, in the app's own text, because a canvas this narrow sets its words too small.
 */
function OfficePlate({
  id,
  title,
  figure,
  inFigures,
  tile,
}: {
  id: string;
  title: string;
  figure: Figure;
  /** Whether any of the three has a figure: their words are then all as high. */
  inFigures: boolean;
  tile: BandTile;
}): JSX.Element {
  const family = OFFICE_ILLUSTRATION_FAMILY[id];
  const ground = color.light[family === undefined ? 'tintBlue' : OFFICE_FAMILY_TINT[family]];
  const scale = Math.max(useBreakpoint().fontScale, useTheme().textScale);
  const words = plateWords(inFigures, scale);
  const picture = Math.max(PLATE_PICTURE_MIN, tile.height - words);
  const side = Math.round(Math.min(picture - 2 * space.x2, tile.width * PLATE_DRAWING_SHARE));
  // A word longer than its line is cut with a mark, and never broken in two.
  const measure = (tile.width - 2 * PLATE_INSET) / scale;
  const whole = title
    .split(' ')
    .map((word) => clipText(word, TITLE, measure))
    .join(' ');
  return (
    <View style={[SMALL_PLATE, { width: tile.width, height: tile.height }]}>
      <View style={[PLATE_PICTURE, { backgroundColor: ground }]}>
        <OfficeArtSvg id={id} size={side} roles={{ ...PLATE_ROLES, paper: ground }} />
      </View>
      <View style={[PLATE_TEXT, { height: words }, inFigures ? APART : MIDDLE]}>
        <Text role="meta" tone="heroInk" numberOfLines={2}>
          {whole}
        </Text>
        {figure === null ? null : (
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

/** A kind of office as its drawing: a picture that says nothing a reader needs. */
function DrawnOffice({
  id,
  inFigures,
  tile,
}: {
  id: (typeof DRAWINGS)[number];
  inFigures: boolean;
  tile: BandTile;
}): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const names = {
    'school-board': t('auth:hero.offices.schoolBoard'),
    'city-council': t('auth:hero.offices.cityCouncil'),
    sheriff: t('auth:hero.offices.sheriff'),
  };
  const { width, height } = tile;
  if (tile.kind === 'plate') {
    return (
      <View
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        <OfficePlate id={id} title={names[id]} figure={null} inFigures={inFigures} tile={tile} />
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

/**
 * The three offices of the sign-in hero, beside the step or over it: the real ones whose filing closes soon, as the
 * grid draws them, and a drawing in each place no office came for, so the row is never thin. They are
 * pictures and not links: a person who is signing up is not led away from it, and the first Tab
 * reaches the step.
 */
export function HeroOffices({
  offices,
  tile: box,
}: {
  offices: readonly OfficeSummary[];
  /** The size of each, and how it is drawn. */
  tile: BandTile;
}): JSX.Element {
  const { t, i18n } = useTranslation(['cards', 'common']);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  const words = t as unknown as TFunction;
  const theme = useTheme();
  const now = useNow();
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
              model: buildOfficeThumb(dataOf(office), words, ctx),
              alt: runAgainstAltText(dataOf(office), words, ctx),
            };
          })
        : [],
    [ready, offices, words, locale, now],
  );
  const inFigures = tiles.some((tile) => tile.model.figure !== null);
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
                title={tile.model.title}
                figure={tile.model.figure}
                inFigures={inFigures}
                tile={box}
              />
            )}
          </View>
        </View>
      ))}
      {ready
        ? drawings.map((id) => <DrawnOffice key={id} id={id} inFigures={inFigures} tile={box} />)
        : null}
    </Animated.View>
  );
}
