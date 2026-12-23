import {
  IssueIconSvg,
  OFFICE_ART_IDS,
  OFFICE_ART_META,
  OfficeArtSvg,
  OfficeGlyphSvg,
} from '@citizenrun/cards';
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

// Each module itself, not the design system's index: a module that two lazy routes share moves into
// the chunk every page loads, and the index carries every component (D-164).
import { Button } from '@/ui/components/button';
import { EmptyChair } from '@/ui/components/empty-chair';
import { GradientSurface } from '@/ui/components/gradient-surface';
import { IssueChip } from '@/ui/components/issue-chip';
import { IssueTile } from '@/ui/components/issue-tile';
import { Lockup } from '@/ui/components/lockup';
import type { LockupProps } from '@/ui/components/lockup';
import { Rule } from '@/ui/components/rule';
import { Text } from '@/ui/components/text';
import { Wordmark } from '@/ui/components/wordmark';
import type { WordmarkProps } from '@/ui/components/wordmark';
import { AppBarInset } from '@/ui/shells/app-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ThemeProvider, useTheme } from '@/ui/theme';
import type { ThemeChoice } from '@/ui/theme';
import { ISSUE_IDS, color, mapStyle, radius, rule, size, space } from '@/ui/tokens';
import type { IssueId } from '@/ui/tokens';

type TextScale = 1 | 1.3;

/** The short name a chip prints for each issue. Specimen text of this screen, not the catalog. */
const SHORT_NAMES: Readonly<Record<IssueId, string>> = {
  'rent-housing': 'Rent',
  'utility-bills': 'Utility bills',
  'data-centers-ai': 'Data centers',
  climate: 'Climate',
  'corporate-subsidies': 'Corporate subsidies',
  'property-taxes': 'Property taxes',
  'wages-workers': 'Wages',
  'policing-justice': 'Policing',
  healthcare: 'Healthcare',
  'medicare-for-all': 'Medicare for All',
  schools: 'Schools',
  'water-land': 'Water and land',
  transit: 'Transit',
  'voting-access': 'Voting access',
  'money-in-politics': 'Money in politics',
  nominations: 'Nominations',
  'public-money': 'Public money',
  'defund-israel': 'Defunding Israel',
  'foreign-wars': 'Foreign wars',
};

/** The three sizes an issue icon is drawn at by itself. */
const ICON_SIZES = ['small', 'medium', 'standard'] as const;

/** The name at its three cap heights. */
const MARKS: readonly (Pick<WordmarkProps, 'capHeight'> & { name: string })[] = [
  { name: 'wordmark-minimum', capHeight: size.wordmarkCap.minimum },
  { name: 'wordmark-app-bar', capHeight: size.wordmarkCap.appBar },
  { name: 'wordmark-rail', capHeight: size.wordmarkCap.rail },
];

/** The lockup as the frame draws it: in the phone's bar, in the rail, and its tile alone. */
const LOCKUPS: readonly (LockupProps & { name: string })[] = [
  { name: 'lockup-app-bar', form: 'full', capHeight: size.wordmarkCap.appBar },
  { name: 'lockup-rail', form: 'full', capHeight: size.wordmarkCap.rail },
  { name: 'lockup-tile', form: 'tile', capHeight: size.wordmarkCap.rail },
];

/**
 * The grid an office drawing is drawn on. A specimen is drawn one point to the unit, the size its
 * acceptance reads it at, so this is the drawing's own measure and not a size of the interface.
 */
const ART_GRID = 96;

/** The grounds a drawing is shown on in the theme: a card's surface and the page. */
const GROUNDS = ['surface', 'page'] as const;

/** One drawing that is a copy: its id and the drawing it copies until its own is drawn. */
type Copy = { id: string; relative: string };

/** The drawing a drawing copies, or null when it is its own. Typed wide: the set may hold no copy. */
function relativeOf(id: (typeof OFFICE_ART_IDS)[number]): string | null {
  return OFFICE_ART_META[id].placeholderOf;
}

/** The drawings of the set that are copies, in the set's order. */
function copies(): readonly Copy[] {
  return OFFICE_ART_IDS.flatMap((id) => {
    const relative = relativeOf(id);
    return relative === null ? [] : [{ id, relative }];
  });
}

/** The two pins that carry a glyph, largest first. */
const PIN_SIZES = ['large', 'medium'] as const;

type ControlOption<T> = { value: T; label: string; testID: string };

const THEME_OPTIONS: readonly ControlOption<ThemeChoice>[] = [
  { value: 'system', label: 'System', testID: 'art.theme-system' },
  { value: 'light', label: 'Light', testID: 'art.theme-light' },
  { value: 'dark', label: 'Dark', testID: 'art.theme-dark' },
];

const TEXT_OPTIONS: readonly ControlOption<TextScale>[] = [
  { value: 1, label: '100%', testID: 'art.text-100' },
  { value: 1.3, label: '130%', testID: 'art.text-130' },
];

// The header is the gallery's: the same two controls, drawn the same way. They are written out
// here because a module that two routes share is loaded with every page of the app, and the
// gallery's module holds every specimen.
const CONTROLS: ViewStyle = { marginTop: space.x4, gap: space.x2 };
const CONTROL_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
// One column for the two labels, so the buttons line up.
const CONTROL_LABEL: ViewStyle = { minWidth: size.railIcon };
const CONTROL_BUTTONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  flexShrink: 1,
  gap: space.x2,
};
const HEADER_RULE: ViewStyle = { marginVertical: space.x6 };

const SECTION: ViewStyle = { marginBottom: space.x8 };
const SECTION_BODY: ViewStyle = { marginTop: space.x3 };
const ICON_ROW: ViewStyle = {
  paddingVertical: space.x3,
  borderBottomWidth: rule.hairline,
  gap: space.x3,
};
const ICON_ROW_ONE_LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
const DRAWN_ALONE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
// One column for the 19 ids, so the icons of every row stand in line.
const ID_COLUMN: ViewStyle = { width: size.rightColumn / 2 };
const CHIPS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  flexShrink: 1,
  gap: space.x2,
};
const HOVER_PANEL: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x4,
  padding: space.x4,
};
const TILE_WITH_ID: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
// A mark keeps its cap height clear on every side: the rail's 20 points fit in 24.
const MARKS_ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x6,
  padding: space.x6,
};

const OFFICE_LINES: ViewStyle = { gap: space.x1 };
// A drawing on a gradient stands on a white plate, with room round it on every side.
const PLATES: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x3,
  padding: space.x4,
};
const PLATE: ViewStyle = { padding: space.x2, borderRadius: radius.card };
const GRADIENT_PANEL: ViewStyle = { marginTop: space.x2 };
// Three specimens stand side by side on the narrowest phone.
const SPECIMEN_PANEL: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  padding: space.x3,
  marginTop: space.x2,
};
const SPECIMEN: ViewStyle = { width: ART_GRID, gap: space.x1 };
// A copy's label names two ids, so it stands beside the drawing and not under it.
const PLACEHOLDER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  width: size.filterPanel,
  maxWidth: '100%',
};
// The drawing keeps its size beside a label of any length.
const DRAWING: ViewStyle = { width: ART_GRID, height: ART_GRID, flexShrink: 0 };
const PLACEHOLDER_LABEL: ViewStyle = { flexShrink: 1 };
const GLYPH_ROWS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.x4 };
const GLYPH_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  width: size.rightColumn,
  maxWidth: '100%',
  paddingVertical: space.x2,
  borderBottomWidth: rule.hairline,
};
const GLYPH_ID: ViewStyle = { flexShrink: 1 };
const CENTERED: ViewStyle = { alignItems: 'center', justifyContent: 'center' };

/** One control of the header: its label and a small button for each value, the chosen one in ink. */
function ControlRow<T>({
  label,
  options,
  selected,
  onSelect,
}: {
  label: string;
  options: readonly ControlOption<T>[];
  selected: T;
  onSelect: (value: T) => void;
}): JSX.Element {
  return (
    <View style={CONTROL_ROW}>
      <View style={CONTROL_LABEL}>
        <Text role="eyebrow">{label}</Text>
      </View>
      <View style={CONTROL_BUTTONS}>
        {options.map((option) => (
          <Button
            key={option.testID}
            variant={option.value === selected ? 'primary' : 'secondary'}
            size="sm"
            label={option.label}
            testID={option.testID}
            onPress={() => {
              onSelect(option.value);
            }}
          />
        ))}
      </View>
    </View>
  );
}

/** One section of the sheet: its heading, a line about what it holds, and the drawings. */
function Section({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <View style={SECTION}>
      <Text role="heading" heading={2}>
        {title}
      </Text>
      <Text role="caption" tone="secondary">
        {note}
      </Text>
      <View style={SECTION_BODY}>{children}</View>
    </View>
  );
}

/** One issue: its id, its icon alone at the three sizes, its tile, and its chip at both sizes. */
function IssueRow({ id }: { id: IssueId }): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  // At compact the chips go under the icons; from medium up the row is one line.
  const oneLine = layout.breakpoint !== 'compact';
  return (
    <View
      style={[
        ICON_ROW,
        oneLine ? ICON_ROW_ONE_LINE : null,
        { borderBottomColor: theme.color.ruleSoft },
      ]}
      testID={`art.issue-${id}`}
    >
      <View style={DRAWN_ALONE}>
        <View style={ID_COLUMN}>
          <Text role="meta">{id}</Text>
        </View>
        {ICON_SIZES.map((name) => (
          <View key={name} testID={`art.icon-${id}-${name}`}>
            <IssueIconSvg id={id} size={size.icon[name]} fill={theme.color.text} />
          </View>
        ))}
        <View testID={`art.tile-${id}`}>
          <IssueTile issueId={id} />
        </View>
      </View>
      <View style={CHIPS}>
        <IssueChip issueId={id} name={SHORT_NAMES[id]} size="sm" testID={`art.chip-sm-${id}`} />
        <IssueChip issueId={id} name={SHORT_NAMES[id]} size="md" testID={`art.chip-md-${id}`} />
      </View>
    </View>
  );
}

/** The roles a drawing takes on a ground: no issue color enters a drawing. */
function rolesOn(
  colors: (typeof color)['light' | 'dark'],
  paper: string,
): {
  ink: string;
  paper: string;
  tone: string;
  spot: string;
  body: readonly [string, string];
} {
  return {
    ink: colors.artStart,
    paper,
    tone: colors.artTint,
    spot: colors.accent,
    body: [colors.artStart, colors.artEnd],
  };
}

/** Every drawing of the set, whole, on one ground of the theme. */
function OfficeSpecimens({ ground }: { ground: (typeof GROUNDS)[number] }): JSX.Element {
  const colors = useTheme().color;
  const paper = ground === 'surface' ? colors.surface : colors.bg;
  const roles = rolesOn(colors, paper);
  return (
    <View style={[SPECIMEN_PANEL, { backgroundColor: paper }]} testID={`art.ground-${ground}`}>
      {OFFICE_ART_IDS.map((id) => (
        <View key={id} style={SPECIMEN} testID={`art.office-${id}-${ground}`}>
          <OfficeArtSvg id={id} size={ART_GRID} roles={roles} />
          <Text role="caption">{id}</Text>
        </View>
      ))}
    </View>
  );
}

/** Every drawing on a gradient: each on a white plate with its light-theme roles, in both themes. */
function OfficePlates(): JSX.Element {
  const light = color.light;
  const roles = rolesOn(light, light.surface);
  return (
    <View style={GRADIENT_PANEL}>
      <GradientSurface
        gradient="featured"
        glows={[]}
        radius="card"
        drift={false}
        testID="art.ground-gradient"
      >
        <View style={PLATES}>
          {OFFICE_ART_IDS.map((id) => (
            <View
              key={id}
              style={[PLATE, { backgroundColor: light.surface }]}
              testID={`art.office-${id}-plate`}
            >
              <OfficeArtSvg id={id} size={ART_GRID} roles={roles} />
            </View>
          ))}
        </View>
      </GradientSurface>
    </View>
  );
}

/** Every copy once: each draws its relative's drawing, in the same roles. With no copy, one line. */
function Placeholders(): JSX.Element {
  const colors = useTheme().color;
  const roles = rolesOn(colors, colors.surface);
  const list = copies();
  if (list.length === 0) {
    return (
      <View testID="art.placeholders-none">
        <Text role="meta">none</Text>
      </View>
    );
  }
  return (
    <View style={[SPECIMEN_PANEL, { backgroundColor: colors.surface }]}>
      {list.map(({ id, relative }) => (
        <View key={id} style={PLACEHOLDER} testID={`art.placeholder-${id}`}>
          <View style={DRAWING}>
            <OfficeArtSvg id={id} size={ART_GRID} roles={roles} />
          </View>
          <View style={PLACEHOLDER_LABEL}>
            <Text role="caption">{`${id} · copy of ${relative}`}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/** One glyph as C-OfficeTile draws it at its row size, and as the two pins that carry a glyph. */
function GlyphRow({ id }: { id: string }): JSX.Element {
  const colors = useTheme().color;
  return (
    <View
      style={[GLYPH_ROW, { borderBottomColor: colors.ruleSoft }]}
      testID={`art.glyph-row-${id}`}
    >
      <View
        style={[
          CENTERED,
          {
            width: size.officeTile.md,
            height: size.officeTile.md,
            borderRadius: radius.control,
            backgroundColor: colors.inverseBg,
          },
        ]}
        testID={`art.glyph-tile-${id}`}
      >
        <OfficeGlyphSvg id={id} size={size.officeGlyph.md} fill={colors.inverseText} />
      </View>
      {PIN_SIZES.map((name) => {
        // The keyline runs round the outside of the disc.
        const outer = size.pin[name] + 2 * mapStyle.pinKeyline;
        return (
          <View
            key={name}
            style={[
              CENTERED,
              {
                width: outer,
                height: outer,
                borderRadius: radius.full,
                borderWidth: mapStyle.pinKeyline,
                borderColor: colors.pinKeyline,
                backgroundColor: colors.pinBg,
              },
            ]}
            testID={`art.pin-${name}-${id}`}
          >
            <OfficeGlyphSvg
              id={id}
              size={Math.round(size.pin[name] * size.pinGlyphShare)}
              fill={colors.pinGlyph}
            />
          </View>
        );
      })}
      <View style={GLYPH_ID}>
        <Text role="meta">{id}</Text>
      </View>
    </View>
  );
}

/** The name at its cap heights in one tone, on the ground that tone is made for. */
function Marks({ tone }: { tone: NonNullable<WordmarkProps['tone']> }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[MARKS_ROW, tone === 'inverse' ? { backgroundColor: theme.color.inverseBg } : null]}
    >
      {MARKS.map((mark) => (
        <View key={mark.name} testID={`art.${mark.name}-${tone}`}>
          <Wordmark capHeight={mark.capHeight} tone={tone} />
        </View>
      ))}
    </View>
  );
}

/** The lockups on the page, then on a gradient, where the mark stands with no tile. */
function Lockups(): JSX.Element {
  return (
    <>
      <View style={MARKS_ROW}>
        {LOCKUPS.map((lockup) => (
          <View key={lockup.name} testID={`art.${lockup.name}`}>
            <Lockup form={lockup.form} capHeight={lockup.capHeight} />
          </View>
        ))}
      </View>
      <GradientSurface
        gradient="hero"
        glows={[]}
        radius="card"
        drift={false}
        testID="art.lockup-ground-gradient"
      >
        <View style={MARKS_ROW}>
          {LOCKUPS.filter((lockup) => lockup.form === 'full').map((lockup) => (
            <View key={lockup.name} testID={`art.${lockup.name}-on-gradient`}>
              <Lockup form={lockup.form} capHeight={lockup.capHeight} />
            </View>
          ))}
        </View>
      </GradientSurface>
    </>
  );
}

type ArtPageProps = {
  theme: ThemeChoice;
  textScale: TextScale;
  onTheme: (value: ThemeChoice) => void;
  onTextScale: (value: TextScale) => void;
};

/** The header with its two controls, then the drawings. Drawn inside the sheet's own theme. */
function ArtPage({ theme, textScale, onTheme, onTextScale }: ArtPageProps): JSX.Element {
  const colors = useTheme().color;
  const layout = useBreakpoint();
  return (
    <>
      {/* The sheet draws no bar: the top inset keeps its heading clear of the status bar. */}
      <AppBarInset />
      <ScrollView
        testID="art.scroll"
        contentContainerStyle={{
          alignSelf: 'center',
          width: '100%',
          maxWidth: size.landingMax.wide,
          paddingHorizontal: layout.gutter,
          paddingTop: space.x6,
          paddingBottom: space.x12,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View role="main">
          <Text role="title" heading={1}>
            Art
          </Text>
          <View style={CONTROLS}>
            <ControlRow label="Theme" options={THEME_OPTIONS} selected={theme} onSelect={onTheme} />
            <ControlRow
              label="Text"
              options={TEXT_OPTIONS}
              selected={textScale}
              onSelect={onTextScale}
            />
          </View>
          <View style={HEADER_RULE}>
            <Rule variant="strong" />
          </View>
          <Section
            title="Issue icons"
            note="Each of the 19 issues: its icon alone at 16, 20 and 24 points, its tile, and its chip at both sizes."
          >
            {ISSUE_IDS.map((id) => (
              <IssueRow key={id} id={id} />
            ))}
          </Section>
          <Section
            title="Tiles on a hovered ground"
            note="On the hover fill every tile carries its keyline."
          >
            <View style={[HOVER_PANEL, { backgroundColor: colors.hoverBg }]}>
              {ISSUE_IDS.map((id) => (
                <View key={id} style={TILE_WITH_ID} testID={`art.keyline-tile-${id}`}>
                  <IssueTile issueId={id} keyline={true} />
                  <Text role="meta">{id}</Text>
                </View>
              ))}
            </View>
          </Section>
          <Section title="Empty chair" note="The one drawing of an empty state, at its own size.">
            <View testID="art.empty-chair">
              <EmptyChair />
            </View>
          </Section>
          <Section
            title="Wordmark"
            note="The name at cap heights 14, 17 and 20, on the page and on ink."
          >
            <Marks tone="primary" />
            <Marks tone="inverse" />
          </Section>
          <Section
            title="Lockup"
            note="The mark on its tile beside the name, at the cap heights of the phone's bar and of the rail, and the tile alone; then on a gradient, where the mark is white with no tile."
          >
            <Lockups />
          </Section>
          <Section
            title="Office illustrations"
            note={`Each of the ${String(OFFICE_ART_IDS.length)} office drawings at 96 points, whole: on the surface and on the page ground in this theme, then on a gradient, where each stands on a white plate with its light-theme roles.`}
          >
            <View style={OFFICE_LINES}>
              {OFFICE_ART_IDS.map((id) => {
                const [width, height] = OFFICE_ART_META[id].spot;
                return (
                  <View key={id} testID={`art.drawn-${id}`}>
                    <Text role="meta">{`${id} · spot ${String(width)} by ${String(height)}`}</Text>
                  </View>
                );
              })}
            </View>
            {GROUNDS.map((ground) => (
              <OfficeSpecimens key={ground} ground={ground} />
            ))}
            <OfficePlates />
          </Section>
          <Section
            title="Placeholders"
            note="The offices with no drawing of their own yet. Each draws its relative's drawing in the same roles."
          >
            <Placeholders />
          </Section>
          <Section
            title="Office glyphs"
            note={`Each of the ${String(OFFICE_ART_IDS.length)} glyphs as a 36 point tile and on the 36 and 28 pixel pins.`}
          >
            <View style={GLYPH_ROWS}>
              {OFFICE_ART_IDS.map((id) => (
                <GlyphRow key={id} id={id} />
              ))}
            </View>
          </Section>
        </View>
      </ScrollView>
    </>
  );
}

/**
 * The art contact sheet: every drawing the app holds so far, laid out for review in the active
 * theme. It fetches nothing and never ships to users, so its own labels are English.
 */
export function ArtScreen(): JSX.Element {
  const [theme, setTheme] = useState<ThemeChoice>('system');
  const [textScale, setTextScale] = useState<TextScale>(1);
  return (
    <ThemeProvider choice={theme} textScale={textScale}>
      <ArtPage theme={theme} textScale={textScale} onTheme={setTheme} onTextScale={setTextScale} />
    </ThemeProvider>
  );
}
