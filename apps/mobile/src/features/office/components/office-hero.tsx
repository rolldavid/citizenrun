import { OfficeArtSvg } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { Avatar, avatarInitials } from '@/ui/components/avatar';
import { WordSpace } from '@/ui/components/fact-row';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { Hero } from '@/ui/components/hero';
import { OverTarget, TouchTold, UNTOUCHED } from '@/ui/components/list-row';
import type { PersonRowProps, PersonRowTag } from '@/ui/components/person-row';
import { Pressable } from '@/ui/components/pressable';
import { SourceLink } from '@/ui/components/source-link';
import { Tag } from '@/ui/components/tag';
import { Text, TextScaleLimit } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { usePressMotion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, radius, size, space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentHero } from './present-office';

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

// The first facts, one under another as close as two tiles stand: the tiles, the holder, the source.
const FIRST: ViewStyle = { gap: space.x2 + space.pip, marginTop: -size.heroOverlap };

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
// The room of the holder's avatar, which the link keeps while the avatar lies over it.
const HOLDER_AVATAR_ROOM: ViewStyle = { width: size.avatar.sm, height: size.avatar.sm };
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
// Several tags stand in a row that wraps; one wider than the card ends at the card's measure.
const HOLDER_TAGS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
  maxWidth: '100%',
};
const HOLDER_TAG: ViewStyle = { flexShrink: 0, maxWidth: '100%', overflow: 'hidden' };
/**
 * The characters of a tag that the narrowest phone's card holds on one line at the size the role
 * is drawn at, as C-PersonRow counts them: a longer tag grows less with larger text.
 */
const TAG_MEASURE = 28;

type HolderCardProps = {
  /** The person whose round avatar leads the row; null where the row names nobody (an open seat). */
  person: Pick<PersonRowProps, 'image' | 'name' | 'handle'> | null;
  title: string;
  /** After the title: a handle. */
  handle: string | null;
  line: string | null;
  /** The party as words in neutral tags, in order (D-944); none where nothing is said of it. */
  tags: readonly PersonRowTag[];
  /** One more caption line: that the sources differ on the party, or how a date was worked out. */
  note: string | null;
  /** Null: not a link. */
  href: string | null;
  testID: string;
};

/**
 * The holder on the page's first screen, as a row card with the parts of C-PersonRow: the round
 * avatar, the name, one line, a note where there is one, and the party as a word in a neutral tag,
 * one tag for each party where the sources differ. Nothing in it is cut: the name and the line wrap
 * and the card grows with them, and the tags go under the words where the row is too narrow to
 * hold both. It says what it prints in the order it is drawn, and with `href` it is one link. An
 * avatar's initials are drawn over that link and never in it, so its name holds every word in it.
 */
function HolderCard({
  person,
  title,
  handle,
  line,
  tags,
  note,
  href,
  testID,
}: HolderCardProps): JSX.Element {
  const theme = useTheme();
  // A card that draws an avatar over its link moves as one with it when pressed.
  const [touch, tell] = useState(UNTOUCHED);
  const press = usePressMotion('control', touch.pressed);
  const said = [title, handle, line, note, ...tags.map((tag) => tag.text)]
    .filter((part): part is string => part !== null && part !== '')
    .join('. ');
  // The name is printed beside the avatar, so no screen reader meets it.
  const avatar =
    person === null ? null : (
      <Avatar
        size="sm"
        image={person.image}
        name={person.name}
        handle={person.handle}
        decorative={true}
      />
    );
  // With no photo the avatar prints initials: it lies over the link, which keeps its room.
  const lettered =
    person !== null && person.image === null && avatarInitials(person.name, person.handle) !== '';
  /** The row's parts, with `leading` at their start. */
  const parts = (leading: ReactNode): ReactNode => (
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
          {note === null ? null : (
            <>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {note}
              </Text>
            </>
          )}
        </View>
        {tags.length === 0 ? null : (
          <View style={HOLDER_TAGS}>
            {tags.map((tag, index) => (
              <View key={`${String(index)}:${tag.text}`} style={HOLDER_TAG}>
                <WordSpace />
                <TextScaleLimit max={TAG_MEASURE / tag.text.length}>
                  <Tag
                    label={tag.text}
                    variant={tag.variant === 'neutral' ? 'outline' : tag.variant}
                  />
                </TextScaleLimit>
              </View>
            ))}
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
        {parts(avatar)}
      </View>
    );
  }
  const link = (
    <Pressable
      role="link"
      href={href}
      label={said}
      hover="none"
      // With an avatar over it, the card is moved from outside its link, so the two move as one.
      feedback={lettered ? 'none' : 'move'}
      radius={radius.row}
      testID={testID}
    >
      {({ hovered, pressed }) => (
        <>
          {lettered ? <TouchTold hovered={hovered} pressed={pressed} tell={tell} /> : null}
          <View
            style={card(
              pressed ? theme.color.pressedBg : hovered ? theme.color.hoverBg : theme.color.surface,
            )}
          >
            {parts(lettered ? <View style={HOLDER_AVATAR_ROOM} /> : avatar)}
          </View>
        </>
      )}
    </Pressable>
  );
  if (!lettered) {
    return link;
  }
  return (
    <Animated.View style={press.style}>
      {link}
      <OverTarget left={space.rowPadding}>{avatar}</OverTarget>
    </Animated.View>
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
 * where no action card says it, the holder as a row card, and the one row for their sources. A fact
 * nobody knows is not drawn. Every word is text, and none of it is cut at any text size.
 */
export function OfficeFirstFacts({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const layout = useBreakpoint();
  const hero = presentHero(data, t, ctx, page);
  const { leads, holder, source } = hero;
  // Beside the page the action card says when filing closes.
  const deadline = layout.showsRightColumn ? null : hero.deadline;
  if (leads.length === 0 && deadline === null && holder === null && source === null) {
    return null;
  }
  return (
    <View style={FIRST} testID={OFFICE_TEST_IDS.firstFacts}>
      {leads.length === 0 && deadline === null ? null : (
        <FactTiles>
          {[...leads, ...(deadline === null ? [] : [deadline])].map(({ key, ...tile }) => (
            <FactTile key={key} {...tile} />
          ))}
        </FactTiles>
      )}
      {holder === null ? null : holder.kind === 'person' ? (
        <HolderCard
          person={holder.row}
          title={holder.row.name ?? holder.row.handle ?? ''}
          handle={holder.row.name === null ? null : holder.row.handle}
          line={holder.row.line}
          tags={holder.row.tags ?? []}
          note={holder.row.note ?? null}
          href={holder.row.href}
          testID={holder.row.testID}
        />
      ) : (
        <HolderCard
          person={null}
          title={holder.title}
          handle={null}
          line={holder.line}
          tags={[]}
          note={null}
          href={null}
          testID={holder.testID}
        />
      )}
      {source === null ? null : <SourceLink {...source} />}
    </View>
  );
}
