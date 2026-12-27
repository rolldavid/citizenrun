import { OfficeArtSvg } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { WordSpace } from '@/ui/components/fact-row';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { Hero } from '@/ui/components/hero';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, radius, size, space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentHero } from './present-office';
import type { HeroProps } from './present-office';

export type OfficeHeroProps = {
  data: OfficeReadyData;
  t: TFunction;
  ctx: CardContext;
  /** The bar's way back: the page's own. */
  onBack: () => void;
};

/**
 * The lines the title may take with its drawing beside it: a phone leaves it half the measure, where
 * a common title ("Durham County Board of Commissioners") needs three.
 */
const TITLE_LINES = { compact: 5, wide: 3 } as const;

// The first facts, one under another as close as two tiles stand: the tiles, the seat, the source.
const FIRST: ViewStyle = { gap: space.x2 + space.pip, marginTop: -size.heroOverlap };

/** A drawing on the plate keeps its light colors in both themes: the plate is white in both. */
const PLATE_ROLES = {
  ink: color.light.artStart,
  paper: color.light.surface,
  tone: color.light.artTint,
  spot: color.light.accent,
  body: [color.light.artStart, color.light.artEnd],
} as const;

// The row card of an open seat: the measures of a row card standing alone in a list (C-ListRow).
const SEAT: ViewStyle = {
  minHeight: size.listRowMin,
  justifyContent: 'center',
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};

/**
 * Who holds the seat where "Who holds it" does not name them: that it is open and why, as a row card
 * under the tiles. It opens nothing. Nothing in it is cut.
 */
function SeatCard({ title, line, testID }: NonNullable<HeroProps['holder']>): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[SEAT, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
      testID={testID}
    >
      <Text role="label">{title}</Text>
      {line === null ? null : (
        <>
          <WordSpace />
          <Text role="caption" tone="secondary">
            {line}
          </Text>
        </>
      )}
    </View>
  );
}

/**
 * Block 1: the page's hero (C-Hero, D-907). The bar with the way back and the share action, the
 * lead issue, the office as the page's heading, its place and election and its drawing on the
 * gradient. The first facts ride over its edge (`OfficeFirstFacts`).
 */
export function OfficeHero({ data, t, ctx, onBack }: OfficeHeroProps): JSX.Element {
  const page = useOfficeSheets();
  const layout = useBreakpoint();
  const hero = presentHero(data, t, ctx, page);
  return (
    <Hero
      appBar={{
        variant: 'screen',
        title: hero.title,
        onBack,
        // On the hero the bar draws its action as a glass disc (C-AppBar).
        action:
          data.share === null
            ? null
            : {
                icon: 'share',
                label: t('common:device.share.share'),
                onPress: data.share,
                testID: OFFICE_TEST_IDS.share,
              },
      }}
      form={layout.breakpoint === 'compact' ? 'bleed' : 'block'}
      pill={hero.pill}
      title={hero.title}
      titleRole="title"
      titleLines={layout.breakpoint === 'compact' ? TITLE_LINES.compact : TITLE_LINES.wide}
      lines={hero.lines}
      drawing={
        <OfficeArtSvg
          id={hero.illustrationId}
          size={layout.showsRightColumn ? size.heroPlate.wide : size.heroPlate.base}
          roles={PLATE_ROLES}
        />
      }
      testID={OFFICE_TEST_IDS.heroSurface}
    />
  );
}

/**
 * The first facts of the page, over the hero's edge: its two strongest facts, the filing deadline
 * where no action card says it, an open seat, and the one row for the facts' sources. Each fact is
 * said here once for the page and opens what explains it: the pay its source, the votes what winning
 * takes, the deadline the filing section. A fact nobody knows is not drawn. Every word is text, and
 * none of it is cut at any text size.
 */
export function OfficeFirstFacts({
  data,
  t,
  ctx,
  onOpenVotes,
}: OfficeBlockProps & {
  /** Opens what explains the votes it takes; null on a page that has nothing on it. */
  onOpenVotes: (() => void) | null;
}): JSX.Element | null {
  const page = useOfficeSheets();
  const layout = useBreakpoint();
  const { leads, deadline, holder, source } = presentHero(data, t, ctx, page, onOpenVotes);
  // Beside the page the action card says when filing closes.
  const tiles = deadline === null || layout.showsRightColumn ? leads : [...leads, deadline];
  if (tiles.length === 0 && holder === null && source === null) {
    return null;
  }
  return (
    <View style={FIRST} testID={OFFICE_TEST_IDS.firstFacts}>
      {tiles.length === 0 ? null : (
        <FactTiles>
          {tiles.map(({ key, ...tile }) => (
            <FactTile key={key} {...tile} />
          ))}
        </FactTiles>
      )}
      {holder === null ? null : <SeatCard {...holder} />}
      {source === null ? null : <SourceLink {...source} />}
    </View>
  );
}
