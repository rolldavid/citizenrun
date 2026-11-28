import { OfficeArtSvg } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { goBack } from '@/lib/navigation';
import { FactTile, FactTiles } from '@/ui/components/fact-tile';
import { Hero } from '@/ui/components/hero';
import { ListRow } from '@/ui/components/list-row';
import { PersonRow } from '@/ui/components/person-row';
import { SourceLink } from '@/ui/components/source-link';
import { color, size, space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentHero } from './present-office';

export type OfficeHeroProps = { data: OfficeReadyData; t: TFunction; ctx: CardContext };

/** The drawing's side on the hero's plate. */
const DRAWING = size.avatar.xl;

// Under the tiles: the holder's row, then the tiles' sources.
const UNDER_TILES: ViewStyle = { marginTop: space.x3 };
const SOURCES: ViewStyle = { marginTop: space.x1 };

/** A drawing on the plate keeps its light colors in both themes: the plate is white in both. */
const PLATE_ROLES = {
  ink: color.light.artStart,
  paper: color.light.surface,
  tone: color.light.artTint,
  spot: color.light.accent,
  body: [color.light.artStart, color.light.artEnd],
} as const;

/** Back from the office page: where the person came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/**
 * Block 1: the page's hero (C-Hero, D-907). The bar, the lead issue, the office as the page's
 * heading, its place and election and its drawing on the gradient; over its lower edge the three
 * facts a person asks first; then the holder as a row card and the tiles' sources. Every word is
 * text, read in the order it is drawn.
 */
export function OfficeHero({ data, t, ctx }: OfficeHeroProps): JSX.Element {
  const page = useOfficeSheets();
  const hero = presentHero(data, t, ctx, page);
  return (
    <Hero
      appBar={{ variant: 'screen', title: hero.title, onBack: leave }}
      pill={hero.pill}
      title={hero.title}
      titleRole="title"
      lines={hero.lines}
      drawing={<OfficeArtSvg id={hero.illustrationId} size={DRAWING} roles={PLATE_ROLES} />}
      overlap={
        <>
          <FactTiles>
            {hero.tiles.map(({ key, ...tile }) => (
              <FactTile key={key} {...tile} />
            ))}
          </FactTiles>
          {hero.holder === null ? null : (
            <View style={UNDER_TILES}>
              {hero.holder.kind === 'person' ? (
                <PersonRow {...hero.holder.row} />
              ) : (
                <ListRow
                  form="floating"
                  title={hero.holder.title}
                  {...(hero.holder.line === null ? {} : { subtitle: hero.holder.line })}
                  testID={hero.holder.testID}
                />
              )}
            </View>
          )}
          {hero.sources.length === 0 ? null : (
            <View style={SOURCES}>
              {hero.sources.map((source) => (
                <SourceLink key={source.testID} {...source} />
              ))}
            </View>
          )}
        </>
      }
      testID={OFFICE_TEST_IDS.hero}
    />
  );
}
