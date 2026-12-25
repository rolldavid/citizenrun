import { ThumbnailCanvas } from '@citizenrun/cards';
import type { CanvasColors, CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { SOON_TILES } from './landing-layout';
import type { LandingLayout } from './landing-layout';
import {
  LandingTile,
  MoreLink,
  TILE_RATIO,
  useCanvasColors,
  useLandingText,
} from './landing-parts';
import { presentOfficeTile } from './landing-present';

/** Under three tiles there is no row: the section is left out. */
export const SOON_MIN = SOON_TILES;

const HEADING: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'flex-end',
  justifyContent: 'space-between',
  gap: space.x4,
  marginBottom: space.x4,
};
const WORDS: ViewStyle = { flexShrink: 1 };
/** The words in the columns before the tiles: the title at the top, the way on at the foot. */
const BESIDE: ViewStyle = { flex: 1, justifyContent: 'space-between', gap: space.x4 };
const ROW: ViewStyle = { flexDirection: 'row' };
/** The room a tile's shadow and its focus ring take inside the area that scrolls. */
const ROOM = space.x6;

function OfficeTileLink({
  entry,
  width,
  t,
  ctx,
  colors,
}: {
  entry: OfficeEntry;
  width: number;
  t: TFunction;
  ctx: CardContext;
  colors: CanvasColors;
}): JSX.Element {
  const { office, href } = entry;
  const { model, alt } = useMemo(() => presentOfficeTile(office, t, ctx), [office, t, ctx]);
  return (
    <LandingTile
      width={width}
      href={href}
      alt={alt}
      needsFonts={true}
      testID={`landing.soon-${office.id}`}
    >
      <ThumbnailCanvas model={model} colors={colors} width={width} />
    </LandingTile>
  );
}

/** The offices whose filing closes soon, the nearest first, as one row of tiles. */
export function LandingSoon({
  entries,
  loading,
  layout,
}: {
  entries: readonly OfficeEntry[];
  loading: boolean;
  layout: LandingLayout;
}): JSX.Element {
  const { t, ctx } = useLandingText();
  const colors = useCanvasColors();
  const { columns, tile, tileGap, side, content } = layout;
  const beside = layout.form === 'expanded';
  const tiles = loading
    ? Array.from({ length: SOON_TILES }, (_, index) => (
        <View key={index} role="listitem" style={{ width: tile, height: tile / TILE_RATIO }}>
          <Skeleton shape="cell" width={tile} />
        </View>
      ))
    : entries.slice(0, SOON_TILES).map((entry) => (
        <View key={entry.itemKey} role="listitem">
          <OfficeTileLink entry={entry} width={tile} t={t} ctx={ctx} colors={colors} />
        </View>
      ));
  const head = (
    <View style={beside ? BESIDE : HEADING}>
      <View style={WORDS}>
        <Text role="heading" heading={2}>
          {t('feed:landing.soonTitle')}
        </Text>
        <Text role="caption" tone="secondary">
          {t('feed:landing.soonBody')}
        </Text>
      </View>
      {layout.form === 'compact' ? null : (
        <MoreLink
          label={t('feed:landing.exploreAll')}
          href="/explore"
          testID="landing.explore-all"
        />
      )}
    </View>
  );
  return (
    <View testID="landing.soon" style={beside ? [ROW, { gap: tileGap }] : null}>
      {head}
      {columns === null ? (
        // The row runs to the window's edges and starts where the words above it start.
        <ScrollView
          horizontal={true}
          showsHorizontalScrollIndicator={false}
          // Placeholders hold nothing a key can reach, so they do not scroll.
          scrollEnabled={!loading}
          style={{ width: content + 2 * side, marginHorizontal: -side, marginVertical: -ROOM }}
          testID="landing.soon-scroll"
        >
          <View
            role="list"
            style={[ROW, { gap: tileGap, paddingHorizontal: side, paddingVertical: ROOM }]}
          >
            {tiles}
          </View>
        </ScrollView>
      ) : (
        <View role="list" style={[ROW, { gap: tileGap }]}>
          {tiles}
        </View>
      )}
    </View>
  );
}
