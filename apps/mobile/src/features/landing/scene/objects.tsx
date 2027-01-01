import { landingScene } from '@citizenrun/shared/landing';
// What each place of the story shows. The moving scene draws the name and the drawing over these, and
// the still page draws them in their place, so both are one set of pictures.
import { OfficeArtSvg } from '@citizenrun/cards';
import type { ComponentType, JSX, ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Avatar } from '@/ui/components/avatar';
import { GradientSurface } from '@/ui/components/gradient-surface';
import { Icon } from '@/ui/components/icon';
import { OfficeTile } from '@/ui/components/office-tile';
import { Tag } from '@/ui/components/tag';
import { Text, TextScaleLimit } from '@/ui/components/text';
import { TextGrow } from '@/ui/components/text-grow';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { LandingOpen } from '../view-models/landing.types';

import type { Shape } from './layout';
import type { PlaceId } from './story';

export const PICTURED_OFFICE = 'school-board';
const { card, page, room, row } = landingScene;

/** A last touch of a step, which comes once: a stamp, or something that rises into its place. */
export type Touch = ComponentType<{ how: 'stamp' | 'rise'; children: ReactNode }>;

/** Drawn as it stands after its touch. */
export function StillTouch({ children }: { children: ReactNode }): JSX.Element {
  return <View>{children}</View>;
}

export const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
export const GROW: ViewStyle = { flex: 1, minWidth: 0 };
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
export const CENTER: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
const NAME_LINE: ViewStyle = { height: row.name };

/** A picture of a fixed height keeps each text on one line; one that is `whole` grows with its words. */
type Grows = { whole?: boolean };
const linesOf = (whole: boolean): { numberOfLines?: number } => (whole ? {} : { numberOfLines: 1 });

/** The words of a row: the kind over the name, and the line under it. The name's own line may stay empty. */
export function RowWords({
  kind,
  name,
  line,
  whole = false,
}: Grows & {
  kind: string;
  name: string | null;
  line: string;
}): JSX.Element {
  return (
    <View style={GROW}>
      <Text role="eyebrow" tone="secondary" {...linesOf(whole)}>
        {kind}
      </Text>
      <View style={whole ? null : NAME_LINE}>
        {name === null ? null : (
          <Text role="bodyStrong" {...linesOf(whole)}>
            {name}
          </Text>
        )}
      </View>
      <Text role="caption" tone="secondary" {...linesOf(whole)}>
        {line}
      </Text>
    </View>
  );
}

/** A picture of a button: it takes no press and no focus. */
export function Pictured({
  label,
  kind,
  grow,
  whole = false,
}: Grows & {
  label: string;
  kind: 'quiet' | 'brand' | 'run';
  grow: number;
}): JSX.Element {
  const theme = useTheme();
  const ground = {
    quiet: theme.color.tintBlue,
    brand: theme.color.brand,
    run: theme.color.accent,
  }[kind];
  return (
    <View
      style={[
        CENTER,
        {
          flexGrow: grow,
          flexBasis: 0,
          minHeight: row.button,
          paddingHorizontal: space.x1,
          borderRadius: radius.control,
          backgroundColor: ground,
        },
        whole ? { paddingVertical: space.x2 } : null,
      ]}
    >
      <Text
        role="label"
        tone={{ quiet: 'brand', brand: 'onBrand', run: 'onAccent' }[kind] as 'brand'}
        {...(whole ? { align: 'center' } : { numberOfLines: 1 })}
      >
        {label}
      </Text>
    </View>
  );
}

function Surface({ children, tall = false }: { children: ReactNode; tall?: boolean }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        ROW,
        elevationStyle(theme.name, 'raised'),
        {
          gap: row.gap,
          paddingHorizontal: row.padding,
          minHeight: page.person,
          borderRadius: radius.row,
          backgroundColor: theme.color.surface,
        },
        tall ? { paddingVertical: row.padding } : null,
      ]}
    >
      {children}
    </View>
  );
}

export function PersonRow({
  name,
  line,
  whole = false,
}: Grows & { name: string; line: string }): JSX.Element {
  return (
    <Surface tall={whole}>
      <Avatar size="sm" image={null} name={name} handle={null} decorative />
      <View style={GROW}>
        <Text role="bodyStrong">{name}</Text>
        <Text role="caption" tone="secondary">
          {line}
        </Text>
      </View>
      <Icon name="chevronRight" size="medium" tone="secondary" />
    </Surface>
  );
}

/** 1: the office's card, over its pin. */
export function OfficeCard({
  touch: Touched,
  whole = false,
}: Grows & { touch: Touch }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  return (
    <View style={{ paddingBottom: card.below }}>
      <View style={{ height: card.art, marginBottom: card.gap, padding: space.x2 }}>
        <View
          style={[
            ROW,
            {
              alignSelf: 'flex-start',
              gap: space.x2,
              paddingVertical: space.x2,
              paddingHorizontal: space.x2,
              borderRadius: radius.swatch,
              backgroundColor: theme.color.brand,
            },
          ]}
        >
          <Icon name="check" size="small" tone="onBrand" />
          <Text role="captionStrong" tone="onBrand">
            {t('example.issue')}
          </Text>
          <View>
            <Icon name="heart" size="small" tone="onBrand" />
            <View style={FILL}>
              <Touched how="stamp">
                <Icon name="heartFilled" size="small" tone="onBrand" />
              </Touched>
            </View>
          </View>
        </View>
      </View>
      <View style={{ paddingHorizontal: space.x4 }}>
        {whole ? <OfficeName onHero={false} whole /> : <View style={{ height: card.name }} />}
        <Text role="caption" tone="secondary">
          {t('example.place')}
        </Text>
        <View style={[ROW, { alignItems: 'baseline', gap: space.x1, paddingTop: space.x2 }]}>
          <Text role="heading">{t('example.pay')}</Text>
          <Text role="label" tone="secondary">
            {t('example.payPer')}
          </Text>
        </View>
      </View>
    </View>
  );
}

export function Disc({ icon, at }: { icon: 'back' | 'share'; at: 'left' | 'right' }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        CENTER,
        {
          position: 'absolute',
          top: space.x3,
          [at]: space.x3,
          width: size.target,
          height: size.target,
          borderRadius: radius.full,
          backgroundColor: theme.color.heroGlass,
        },
      ]}
    >
      <Icon name={icon} size="medium" tone="onHero" />
    </View>
  );
}

/** So much larger, half of a narrow page still holds a day whole. */
const FACT_MOST = 1.05;

export function Fact({
  label,
  value,
  line,
  whole = false,
}: Grows & {
  label: string;
  value: string;
  line: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        elevationStyle(theme.name, 'raised'),
        {
          justifyContent: 'center',
          paddingHorizontal: row.padding,
          borderRadius: radius.row,
          backgroundColor: theme.color.surface,
        },
        whole ? { paddingVertical: row.padding } : { flex: 1, height: page.facts },
      ]}
    >
      <Text role="eyebrow" tone="secondary">
        {label}
      </Text>
      {whole ? (
        <Text role="heading">{value}</Text>
      ) : (
        <TextScaleLimit max={FACT_MOST}>
          <Text role="heading" numberOfLines={1}>
            {value}
          </Text>
        </TextScaleLimit>
      )}
      <Text role="caption" tone="secondary" {...linesOf(whole)}>
        {line}
      </Text>
    </View>
  );
}

const UNDER: ViewStyle = {
  position: 'absolute',
  left: 0,
  right: 0,
  paddingHorizontal: space.x4,
  gap: page.gap,
};
const ACTIONS: ViewStyle = {
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 0,
  flexDirection: 'row',
  gap: space.x2,
  padding: space.x4,
};

/** 2: the office's page: who holds it, who is running, and Run. */
export function OfficePage({ shape, open }: { shape: Shape; open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  return (
    <View style={GROW}>
      <Disc icon="back" at="left" />
      <Disc icon="share" at="right" />
      <View style={{ position: 'absolute', left: space.cardPadding, top: shape.band - 74 }}>
        <Text role="body" tone="onHeroSecondary">
          {t('example.place')}
        </Text>
      </View>
      <View
        style={{
          position: 'absolute',
          right: space.x4,
          top: shape.band - 120,
          width: page.plate,
          height: page.plate,
          borderRadius: radius.row,
          backgroundColor: theme.color.surface,
        }}
      />
      <View style={[UNDER, { top: shape.band - page.over }]}>
        <PersonRow name={t('example.holder')} line={t('example.holderLine')} />
        {shape.hides.section ? null : (
          <View style={{ height: page.section, justifyContent: 'flex-end' }}>
            <Text role="eyebrow" tone="brand">
              {t('example.running')}
            </Text>
          </View>
        )}
        {shape.hides.second ? null : (
          <PersonRow name={t('example.candidate')} line={t('example.candidateLine')} />
        )}
        {shape.hides.facts ? null : (
          <View style={{ flexDirection: 'row', gap: page.gap }}>
            <Fact
              label={t('example.payLabel')}
              value={t('example.pay')}
              line={t('example.payPer')}
            />
            <Fact
              label={t('example.voteLabel')}
              value={t('example.voteDate')}
              line={t('example.voteKind')}
            />
          </View>
        )}
      </View>
      <View style={ACTIONS}>
        <Pictured kind="run" label={t('example.run')} grow={open.rooms ? 2.2 : 1.7} />
        <Pictured kind="quiet" label={t('example.follow')} grow={1} />
        {open.rooms ? <Pictured kind="quiet" label={t('example.discuss')} grow={1} /> : null}
      </View>
    </View>
  );
}

/** Where the words beside the person's avatar start. */
const BESIDE_AVATAR = page.nameLeft;

/** 3: the person's page over the office's. */
export function PersonPage({ shape, open }: { shape: Shape; open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const links: string[] = [t('example.offices'), t('example.votes'), t('example.money')];
  if (!shape.hides.lastLink) links.push(t('example.filings'));
  return (
    <View style={GROW}>
      <Disc icon="back" at="left" />
      <Disc icon="share" at="right" />
      <View style={{ position: 'absolute', left: space.cardPadding, top: shape.band - 116 }}>
        <Avatar
          size="lg"
          image={null}
          name={t('example.holder')}
          handle={null}
          decorative
          ground="surface"
        />
      </View>
      <View style={{ position: 'absolute', left: BESIDE_AVATAR, top: shape.band - 116 }}>
        <Text role="title" tone="onHero">
          {t('example.holder')}
        </Text>
      </View>
      <View style={[UNDER, { top: shape.band - page.over }]}>
        <View
          style={[
            elevationStyle(theme.name, 'raised'),
            {
              paddingHorizontal: space.x4,
              paddingVertical: row.gap / 2,
              borderRadius: radius.row,
              backgroundColor: theme.color.surface,
            },
          ]}
        >
          {links.map((link) => (
            <View key={link} style={[ROW, { height: shape.link, justifyContent: 'space-between' }]}>
              <Text role="label">{link}</Text>
              <Icon name="chevronRight" size="medium" tone="secondary" />
            </View>
          ))}
        </View>
      </View>
      <View style={ACTIONS}>
        <Pictured kind="quiet" label={t('example.follow')} grow={1} />
        {open.rooms ? <Pictured kind="quiet" label={t('example.discuss')} grow={1} /> : null}
      </View>
    </View>
  );
}

function RowButtons({
  open,
  shape: { stacked, whole },
}: {
  open: LandingOpen;
  shape: Shape;
}): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <View style={{ flexDirection: 'row', gap: row.gap, width: stacked ? '100%' : BESIDE }}>
      <Pictured kind="quiet" label={t('example.view')} grow={1} whole={whole} />
      {open.rooms ? (
        <Pictured kind="brand" label={t('example.discuss')} grow={1} whole={whole} />
      ) : null}
    </View>
  );
}
const BESIDE = 4 * row.tile;

/** 4: the office in Campaigns. */
export function CampaignOffice({ shape, open }: { shape: Shape; open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <View
      style={{
        padding: row.padding,
        gap: row.gap,
        flexDirection: shape.stacked ? 'column' : 'row',
      }}
    >
      <View style={[ROW, { gap: row.gap }, shape.stacked ? null : GROW]}>
        {shape.whole ? <OfficeMark /> : <View style={{ width: row.tile, height: row.tile }} />}
        <RowWords
          kind={t('example.kindOffice')}
          name={shape.whole ? t('example.office') : null}
          line={t('example.current')}
          whole={shape.whole}
        />
      </View>
      <RowButtons open={open} shape={shape} />
    </View>
  );
}

/** Under it: the person in Campaigns. */
export function CampaignPerson({ shape, open }: { shape: Shape; open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  return (
    <View
      style={[
        elevationStyle(theme.name, 'card'),
        {
          padding: row.padding,
          gap: row.gap,
          flexDirection: shape.stacked ? 'column' : 'row',
          borderRadius: radius.row,
          backgroundColor: theme.color.surface,
        },
      ]}
    >
      <View style={[ROW, { gap: row.gap }, shape.stacked ? null : GROW]}>
        <Avatar size="md" image={null} name={t('example.holder')} handle={null} decorative />
        <RowWords
          kind={t('example.kindHolder')}
          name={t('example.holder')}
          line={t('example.office')}
          whole={shape.whole}
        />
      </View>
      <RowButtons open={open} shape={shape} />
    </View>
  );
}

export function Bubble({
  by,
  own = false,
  children,
}: {
  by?: string;
  own?: boolean;
  children: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View style={{ alignItems: own ? 'flex-end' : 'flex-start', gap: space.x1 }}>
      {by === undefined ? null : (
        <View style={{ paddingLeft: space.x3 }}>
          <Text role="meta" tone="brand">
            {by}
          </Text>
        </View>
      )}
      <View
        style={{
          maxWidth: '82%',
          paddingVertical: space.x2,
          paddingHorizontal: row.padding,
          borderRadius: radius.row,
          backgroundColor: own ? theme.color.brand : theme.color.surface,
        }}
      >
        <TextGrow even>
          <Text role="body" tone={own ? 'onBrand' : 'primary'}>
            {children}
          </Text>
        </TextGrow>
      </View>
    </View>
  );
}

/** 5: the office's discussion, or a direct message with the office in it while discussions are closed. */
export function Conversation({
  shape,
  open,
  touch: Touched,
}: {
  shape: Shape;
  open: LandingOpen;
  touch: Touch;
}): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const { whole } = shape;
  const head = whole ? { minHeight: room.head, paddingVertical: space.x3 } : { height: room.head };
  return (
    <View style={whole ? null : GROW}>
      <View style={[ROW, head, { gap: row.gap, paddingHorizontal: space.x4 }]}>
        <Icon name="back" size="medium" />
        {whole ? (
          <OfficeTile illustration={PICTURED_OFFICE} size="md" />
        ) : (
          <View style={{ width: room.tile, height: room.tile }} />
        )}
        <View style={GROW}>
          {whole ? (
            <Text role="bodyStrong">{t('example.office')}</Text>
          ) : (
            <View style={NAME_LINE} />
          )}
          <Text role="caption" tone="secondary" {...linesOf(whole)}>
            {open.rooms ? t('example.discussion') : t('example.direct')}
          </Text>
        </View>
        {shape.hides.more ? null : <Icon name="more" size="medium" tone="secondary" />}
      </View>
      {shape.hides.rule || !open.rooms ? null : (
        <View
          style={{
            paddingHorizontal: space.x4,
            paddingBottom: space.x3,
            borderBottomWidth: rule.hairline,
            borderBottomColor: theme.color.ruleSoft,
          }}
        >
          <Tag variant="outline" label={t('example.public')} />
        </View>
      )}
      <View
        style={[
          whole ? null : GROW,
          { justifyContent: 'flex-end', overflow: 'hidden', gap: space.x2, padding: space.x4 },
        ]}
      >
        <Text role="meta" tone="secondary" align="center">
          {t('example.day')}
        </Text>
        <Bubble by={t('example.neighbor')}>{t('example.ask')}</Bubble>
        <Bubble own>{t('example.bring')}</Bubble>
        <Touched how="rise">
          <Bubble by={t('example.neighbor')}>{t('example.agenda')}</Bubble>
        </Touched>
      </View>
      <View
        style={[
          ROW,
          {
            gap: space.x3,
            paddingVertical: space.x3,
            paddingHorizontal: space.x4,
            borderTopWidth: rule.hairline,
            borderTopColor: theme.color.ruleSoft,
          },
        ]}
      >
        <Icon name="plus" size="medium" tone="brand" />
        <Icon name="smile" tone="secondary" />
        <View
          style={[
            ROW,
            GROW,
            {
              justifyContent: 'space-between',
              [whole ? 'minHeight' : 'height']: size.target,
              paddingLeft: space.x4,
              paddingRight: space.x1,
              borderRadius: radius.full,
              borderWidth: rule.control,
              borderColor: theme.color.rule,
              backgroundColor: theme.color.surface,
            },
          ]}
        >
          <Touched how="rise">
            <Text role="body">{t('example.up')}</Text>
          </Touched>
          <Touched how="stamp">
            <View
              style={[
                CENTER,
                {
                  width: room.tile,
                  height: room.tile,
                  borderRadius: radius.full,
                  backgroundColor: theme.color.brand,
                },
              ]}
            >
              <Icon name="send" size="small" tone="onBrand" />
            </View>
          </Touched>
        </View>
      </View>
    </View>
  );
}

function Strong({ children }: { children?: ReactNode }): JSX.Element {
  return <Text role="bodyStrong">{children}</Text>;
}
export const NAMES = { name: <Strong /> };

/** 6: what Activity says of it. */
export function NewsOfOffice({ whole = false }: Grows): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  return (
    <View style={[ROW, { padding: row.padding, gap: row.gap }]}>
      {whole ? <OfficeMark /> : <View style={{ width: row.tile, height: row.tile }} />}
      <View style={GROW}>
        <Text role="body" {...linesOf(whole)}>
          {whole ? (
            <Trans t={t} i18nKey="example.filedWhole" components={NAMES} />
          ) : (
            <Trans t={t} i18nKey="example.filed" components={NAMES} />
          )}
        </Text>
        {whole ? null : <View style={NAME_LINE} />}
        <Text role="caption" tone="secondary">
          {t('example.now')}
        </Text>
      </View>
      <View
        style={{
          width: space.x2,
          height: space.x2,
          borderRadius: radius.full,
          backgroundColor: theme.color.brand,
        }}
      />
    </View>
  );
}

/** Beside it in the still page: a new chat. */
export function NewsOfChat(): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <Surface tall>
      <Avatar size="md" image={null} name={t('example.friend')} handle={null} decorative />
      <View style={GROW}>
        <Text role="body">
          <Trans t={t} i18nKey="example.newChat" components={NAMES} />
        </Text>
        <Text role="caption" tone="secondary">
          {t('example.before')}
        </Text>
      </View>
    </Surface>
  );
}

/** Beside the discussion in the still page: a group. */
export function GroupRow({ whole = false }: Grows): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <Surface tall>
      <OfficeTile illustration={null} icon="people" size="lg" />
      <RowWords
        kind={t('example.groupKind')}
        name={t('example.group')}
        line={t('example.groupLine')}
        whole={whole}
      />
    </Surface>
  );
}

/** The ground of a place: its fill, its corners, its shadow, and the hero of the two pages. */
export function Plate({ place, shape }: { place: PlaceId; shape: Shape }): JSX.Element {
  const theme = useTheme();
  const isPage = place === 2 || place === 3 || place === 5;
  const corner = place === 1 || !isPage ? radius.row : radius.card;
  const top: ViewStyle = {
    overflow: 'hidden',
    borderTopLeftRadius: corner,
    borderTopRightRadius: corner,
  };
  return (
    <View
      style={[
        FILL,
        elevationStyle(theme.name, isPage || place === 1 ? 'overlay' : 'card'),
        {
          borderRadius: corner,
          backgroundColor: isPage ? theme.color.bg : theme.color.surface,
        },
        // A shadow says little on a dark ground: there the edge of a page is drawn.
        theme.name === 'dark'
          ? { borderWidth: rule.hairline, borderColor: theme.color.ruleSoft }
          : null,
      ]}
    >
      {place === 1 ? (
        <View style={[top, { height: card.art, backgroundColor: theme.color.tintBlue }]} />
      ) : null}
      {place === 2 || place === 3 ? (
        <View style={[top, { height: shape.band }]}>
          <GradientSurface gradient="featured" glows={['coral']} radius="card" drift={false}>
            <View style={{ height: shape.band + radius.card }} />
          </GradientSurface>
        </View>
      ) : null}
    </View>
  );
}

/** The office's name, at the size every place scales: on one line, unless its picture grows with it. */
export function OfficeName({ onHero, whole = false }: Grows & { onHero: boolean }): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <Text role="heading" tone={onHero ? 'onHero' : 'primary'} {...linesOf(whole)}>
      {t('example.office')}
    </Text>
  );
}

/** The office's drawing, at the size it is drawn once where nothing else is asked. */
export function OfficeDrawing({ side = card.artSide }: { side?: number }): JSX.Element {
  const ink = useTheme().color;
  return (
    <OfficeArtSvg
      id={PICTURED_OFFICE}
      size={side}
      roles={{
        ink: ink.artStart,
        paper: ink.surface,
        tone: ink.artTint,
        spot: ink.accent,
        body: [ink.artStart, ink.artEnd],
      }}
    />
  );
}

/** The small drawing of the rows. */
export function OfficeMark(): JSX.Element {
  return <OfficeTile illustration={PICTURED_OFFICE} size="lg" />;
}
