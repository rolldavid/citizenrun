import { OfficeArtSvg } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { goBack } from '@/lib/navigation';
import { Avatar } from '@/ui/components/avatar';
import { WordSpace } from '@/ui/components/fact-row';
import { FactTile, FactTiles } from '@/ui/components/fact-tile';
import { Hero } from '@/ui/components/hero';
import type { PersonRowProps } from '@/ui/components/person-row';
import { Pressable } from '@/ui/components/pressable';
import { SourceLink } from '@/ui/components/source-link';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { color, radius, size, space } from '@/ui/tokens';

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

// The holder's row card: the measures of a row card standing alone in a list (C-ListRow).
const HOLDER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
const HOLDER_LEADING: ViewStyle = { marginRight: space.x3 };
// The words, then the tag: beside them where both fit on one line, and under them where they do
// not, so the words have the whole measure to wrap in.
const HOLDER_PARTS: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x3,
  rowGap: space.x1,
};
const HOLDER_WORDS: ViewStyle = { flexGrow: 1, flexShrink: 1, minWidth: 0 };

type HolderCardProps = {
  /** A person's round avatar; null where the row names nobody (an open seat). */
  leading: ReactNode;
  title: string;
  /** After the title: a handle. */
  handle: string | null;
  line: string | null;
  tag: PersonRowProps['tag'];
  /** Null: not a link. */
  href: string | null;
  testID: string;
};

/**
 * The holder on the page's first screen, as a row card with the parts of C-PersonRow: the round
 * avatar, the name, one line and the party word. Nothing in it is cut: the name and the line wrap
 * and the card grows with them, and the tag goes under the words where the row is too narrow to
 * hold both. It says what it prints in the order it is drawn, and with `href` it is one link.
 */
function HolderCard({
  leading,
  title,
  handle,
  line,
  tag,
  href,
  testID,
}: HolderCardProps): JSX.Element {
  const theme = useTheme();
  const said = [title, handle, line, tag === null ? null : tag.label]
    .filter((part): part is string => part !== null && part !== '')
    .join('. ');
  const parts = (
    <>
      {leading === null ? null : <View style={HOLDER_LEADING}>{leading}</View>}
      <View style={HOLDER_PARTS}>
        <View style={HOLDER_WORDS}>
          <Text role="label">{title}</Text>
          {handle === null ? null : (
            <>
              <WordSpace />
              <Text role="meta" tone="secondary">
                {handle}
              </Text>
            </>
          )}
          {line === null ? null : (
            <>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {line}
              </Text>
            </>
          )}
        </View>
        {tag === null ? null : (
          <View>
            <WordSpace />
            <Tag label={tag.label} variant={tag.variant} />
          </View>
        )}
      </View>
    </>
  );
  const card = (fill: string): ViewStyle[] => [
    HOLDER,
    elevationStyle(theme.name, 'raised'),
    { backgroundColor: fill },
  ];
  if (href === null) {
    return (
      <View style={card(theme.color.surface)} testID={testID}>
        {parts}
      </View>
    );
  }
  return (
    <Pressable
      role="link"
      href={href}
      label={said}
      hover="none"
      feedback="move"
      radius={radius.row}
      testID={testID}
    >
      {({ hovered, pressed }) => (
        <View
          style={card(
            pressed ? theme.color.pressedBg : hovered ? theme.color.hoverBg : theme.color.surface,
          )}
        >
          {parts}
        </View>
      )}
    </Pressable>
  );
}

/** Back from the office page: where the person came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/**
 * Block 1: the page's hero (C-Hero, D-907). The bar, the lead issue, the office as the page's
 * heading, its place and election and its drawing on the gradient; over its lower edge the three
 * facts a person asks first; then the holder as a row card and the tiles' sources. Every word is
 * text, read in the order it is drawn, and none of it is cut at any text size.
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
                <HolderCard
                  leading={
                    // The name is printed beside it.
                    <Avatar
                      size="sm"
                      image={hero.holder.row.image}
                      name={hero.holder.row.name}
                      handle={hero.holder.row.handle}
                      decorative={true}
                    />
                  }
                  title={hero.holder.row.name ?? hero.holder.row.handle ?? ''}
                  handle={hero.holder.row.name === null ? null : hero.holder.row.handle}
                  line={hero.holder.row.line}
                  tag={hero.holder.row.tag}
                  href={hero.holder.row.href}
                  testID={hero.holder.row.testID}
                />
              ) : (
                <HolderCard
                  leading={null}
                  title={hero.holder.title}
                  handle={null}
                  line={hero.holder.line}
                  tag={null}
                  href={null}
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
