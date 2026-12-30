// What the parts of the wide scene hold. Each is drawn once at the size of `DRAWN`; the scene moves,
// scales and fades them.
import { IssueIconSvg, OfficeArtSvg, OfficeGlyphSvg } from '@citizenrun/cards';
import { typeRoles } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { ComponentType, JSX, ReactNode, RefObject } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Avatar } from '@/ui/components/avatar';
import { GradientSurface } from '@/ui/components/gradient-surface';
import { Icon } from '@/ui/components/icon';
import { OfficeTile } from '@/ui/components/office-tile';
import { Text } from '@/ui/components/text';
import { TextGrow } from '@/ui/components/text-grow';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { issue, radius, rule, size, space } from '@/ui/tokens';

import type { LandingOpen } from '../../view-models/landing.types';
import {
  Bubble,
  CENTER,
  Disc,
  Fact,
  GROW,
  NAMES,
  PICTURED_OFFICE,
  PersonRow,
  Pictured,
  ROW,
  RowWords,
} from '../objects';

import { DRAWN } from './frame';

/** Moves what it holds in its place, by the part of the scene of this name. */
export type Moving = ComponentType<{ id: string; children: ReactNode; style?: ViewStyle }>;

const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const ACTIONS: ViewStyle = {
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 0,
  flexDirection: 'row',
  gap: space.x2,
  padding: space.x4,
};
const ROW_GAP = 12;
const PAGE_GAP = 10;
const LINK = 52;
const ISSUES = ['schools', 'rent-housing', 'transit', 'water-land', 'climate'] as const;

/** The edge that shows where a picture has been chosen. */
function Chosen({ isWide = false }: { isWide?: boolean }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        FILL,
        {
          borderRadius: radius.row,
          borderWidth: rule.focus,
          borderColor: theme.color.brand,
          backgroundColor: isWide ? theme.color.tintBlue : undefined,
        },
      ]}
    />
  );
}

/** One issue: its mark, its name and its heart; chosen it is the brand's color. */
export function IssuePicture({
  index,
  isChosen = false,
  children,
}: {
  index: number;
  isChosen?: boolean;
  children?: ReactNode;
}): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const id = ISSUES[index] ?? 'schools';
  const names = {
    schools: t('example.issue'),
    'rent-housing': t('example.issues.rent'),
    transit: t('example.issues.transit'),
    'water-land': t('example.issues.land'),
    climate: t('example.issues.climate'),
  };
  return (
    <View
      style={[
        ROW,
        elevationStyle(theme.name, isChosen ? 'brand' : 'card'),
        {
          gap: space.x2,
          minHeight: size.target,
          paddingLeft: space.x2,
          paddingRight: space.x3,
          borderRadius: radius.control,
          backgroundColor: isChosen ? theme.color.brand : theme.color.surface,
        },
      ]}
    >
      {isChosen ? (
        <View style={[CENTER, { width: size.issueTile }]}>
          <Icon name="check" size="medium" tone="onBrand" />
        </View>
      ) : (
        <View
          style={[
            CENTER,
            {
              width: size.issueTile,
              height: size.issueTile,
              borderRadius: radius.small,
              backgroundColor: theme.color.well,
            },
          ]}
        >
          <IssueIconSvg id={id} size={size.icon.small} fill={issue[id][theme.name]} />
        </View>
      )}
      <Text role="label" tone={isChosen ? 'onBrand' : 'primary'}>
        {names[id]}
      </Text>
      <Icon
        name={isChosen ? 'heartFilled' : 'heart'}
        size="medium"
        tone={isChosen ? 'onBrand' : 'secondary'}
      />
      {children}
    </View>
  );
}

/** What the office's tile holds under its drawing and its name. */
export function TileWords(): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  return (
    <>
      <View
        style={{
          position: 'absolute',
          top: space.x3,
          right: space.x3,
          paddingVertical: space.x1,
          paddingHorizontal: space.x3,
          borderRadius: radius.full,
          backgroundColor: theme.color.surface,
        }}
      >
        <Text role="captionStrong">{t('example.votes2027')}</Text>
      </View>
      <View style={{ position: 'absolute', left: space.cardPadding, top: DRAWN.tile.name }}>
        <Text role="body" tone="secondary">
          {t('example.place')}
        </Text>
      </View>
      <View
        style={[
          ROW,
          {
            position: 'absolute',
            left: space.cardPadding,
            bottom: space.cardPadding,
            alignItems: 'baseline',
            gap: space.x2,
          },
        ]}
      >
        <Text role="title">{t('example.pay')}</Text>
        <Text role="label" tone="secondary">
          {t('example.payPer')}
        </Text>
      </View>
    </>
  );
}

/** The office's page: who holds it, who is running, and Run. */
export function WideOfficePage({
  open,
  moving: Part,
}: {
  open: LandingOpen;
  moving: Moving;
}): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  return (
    <>
      <Disc icon="back" at="left" />
      <Disc icon="share" at="right" />
      <View style={{ position: 'absolute', left: space.x6, top: DRAWN.page.place }}>
        <Text role="body" tone="onHeroSecondary">
          {t('example.place')}
        </Text>
      </View>
      <View
        style={[
          elevationStyle(theme.name, 'card'),
          {
            position: 'absolute',
            right: space.x6,
            top: DRAWN.page.plateTop,
            width: DRAWN.page.plate,
            height: DRAWN.page.plate,
            borderRadius: radius.card,
            backgroundColor: theme.color.surface,
          },
        ]}
      />
      <View
        style={{
          position: 'absolute',
          left: space.x4,
          right: space.x4,
          top: DRAWN.page.under,
          gap: PAGE_GAP,
        }}
      >
        <Part id="holder">
          <PersonRow name={t('example.holder')} line={t('example.holderLine')} />
        </Part>
        <View style={{ paddingTop: space.x2, paddingLeft: space.x1 }}>
          <Text role="eyebrow" tone="brand">
            {t('example.running')}
          </Text>
        </View>
        <PersonRow name={t('example.candidate')} line={t('example.candidateLine')} />
        <View style={{ flexDirection: 'row', gap: PAGE_GAP }}>
          <Fact label={t('example.payLabel')} value={t('example.pay')} line={t('example.payPer')} />
          <Fact
            label={t('example.voteLabel')}
            value={t('example.voteDate')}
            line={t('example.voteKind')}
          />
        </View>
        <View
          style={{ position: 'absolute', left: 0, right: 0, top: 0, height: DRAWN.page.person }}
        >
          <Part id="chosenRow" style={FILL}>
            <Chosen />
          </Part>
        </View>
      </View>
      <View style={ACTIONS}>
        <Pictured kind="run" label={t('example.run')} grow={1.7} />
        <Part id="follow" style={{ flexGrow: 1, flexBasis: 0 }}>
          <Pictured kind="quiet" label={t('example.follow')} grow={1} />
          <Part id="following" style={FILL}>
            <Pictured kind="brand" label={t('example.following')} grow={1} />
          </Part>
        </Part>
        {open.rooms ? <Pictured kind="quiet" label={t('example.discuss')} grow={1} /> : null}
      </View>
    </>
  );
}

/** The page of the person in office. */
export function WidePersonPage({ open }: { open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const links = [
    t('example.offices'),
    t('example.votes'),
    t('example.money'),
    t('example.filings'),
  ];
  return (
    <View style={{ height: DRAWN.person.height, borderRadius: radius.card, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
        <Sky width={DRAWN.person.width} height={DRAWN.person.band} />
      </View>
      <Disc icon="back" at="left" />
      <Disc icon="share" at="right" />
      <View style={{ position: 'absolute', left: space.x6, top: DRAWN.person.avatar }}>
        <Avatar
          size="xl"
          image={null}
          name={t('example.holder')}
          handle={null}
          decorative
          ground="surface"
        />
      </View>
      <View style={{ position: 'absolute', left: space.x6, top: DRAWN.person.name }}>
        <Text role="title" tone="onHero">
          {t('example.holder')}
        </Text>
        <Text role="body" tone="onHeroSecondary">
          {t('example.office')}
        </Text>
      </View>
      <View
        style={[
          elevationStyle(theme.name, 'raised'),
          {
            position: 'absolute',
            left: space.x4,
            right: space.x4,
            top: DRAWN.person.band - 40,
            paddingHorizontal: space.x4,
            borderRadius: radius.row,
            backgroundColor: theme.color.surface,
          },
        ]}
      >
        {links.map((link) => (
          <View key={link} style={[ROW, { height: LINK, justifyContent: 'space-between' }]}>
            <Text role="label">{link}</Text>
            <Icon name="chevronRight" size="medium" tone="secondary" />
          </View>
        ))}
      </View>
      <View style={ACTIONS}>
        <Pictured kind="quiet" label={t('example.follow')} grow={1} />
        {open.rooms ? <Pictured kind="quiet" label={t('example.discuss')} grow={1} /> : null}
      </View>
    </View>
  );
}

/** The ground at the head of a page. */
export function Sky({ width, height }: { width: number; height: number }): JSX.Element {
  return (
    <View
      style={{
        width,
        height,
        overflow: 'hidden',
        borderTopLeftRadius: radius.card,
        borderTopRightRadius: radius.card,
      }}
    >
      <GradientSurface gradient="featured" glows={['coral']} radius="card" drift={false}>
        <View style={{ height: height + radius.card }} />
      </GradientSurface>
    </View>
  );
}

/** The ground of one shape of the object. */
export function WidePlate({
  kind,
}: {
  kind: 'tile' | 'page' | 'row' | 'room' | 'person';
}): JSX.Element {
  const theme = useTheme();
  const { width, height } = DRAWN[kind];
  const isPage = kind !== 'tile' && kind !== 'row';
  return (
    <View
      style={[
        elevationStyle(theme.name, kind === 'row' ? 'card' : 'overlay'),
        {
          width,
          height,
          borderRadius: kind === 'row' ? radius.row : radius.card,
          backgroundColor: isPage ? theme.color.bg : theme.color.surface,
        },
        // A shadow says little on a dark ground: there the edge is drawn.
        theme.name === 'dark'
          ? { borderWidth: rule.hairline, borderColor: theme.color.ruleSoft }
          : null,
      ]}
    />
  );
}

/** The tinted ground of the drawing in the tile. */
export function TileTop(): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={{
        width: DRAWN.tile.width,
        height: DRAWN.tile.art,
        borderTopLeftRadius: radius.card,
        borderTopRightRadius: radius.card,
        backgroundColor: theme.color.tintBlue,
      }}
    />
  );
}

function RowButtons({ open, discuss }: { open: LandingOpen; discuss?: Moving }): JSX.Element {
  const { t } = useTranslation('landing');
  const button = <Pictured kind="brand" label={t('example.discuss')} grow={1} />;
  const Part = discuss;
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: ROW_GAP,
        width: open.rooms ? DRAWN.row.buttons : DRAWN.row.button,
      }}
    >
      <Pictured kind="quiet" label={t('example.view')} grow={1} />
      {!open.rooms ? null : Part === undefined ? (
        button
      ) : (
        <Part id="discuss" style={{ flexGrow: 1, flexBasis: 0 }}>
          {button}
        </Part>
      )}
    </View>
  );
}
/** The tinted tile under the office's mark, which is drawn over it. */
function MarkGround({ side }: { side: number }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={{
        width: side,
        height: side,
        borderRadius: radius.tile,
        backgroundColor: theme.color.tintBlue,
      }}
    />
  );
}

const LINE: ViewStyle = {
  ...ROW,
  width: DRAWN.row.width,
  height: DRAWN.row.height,
  gap: ROW_GAP,
  paddingHorizontal: ROW_GAP,
};

/** The office as a row; its mark and its name are drawn over it. */
export function WideOfficeRow({
  open,
  moving: Part,
}: {
  open: LandingOpen;
  moving: Moving;
}): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <View style={LINE}>
      <Part id="chosenNews" style={FILL}>
        <Chosen isWide />
      </Part>
      <MarkGround side={size.officeTile.lg} />
      <RowWords kind={t('example.kindOffice')} name={null} line={t('example.current')} />
      <RowButtons open={open} discuss={Part} />
    </View>
  );
}

/** A person under it in Campaigns. */
export function WidePersonRow({
  who,
  open,
}: {
  who: 'holder' | 'candidate';
  open: LandingOpen;
}): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const isHolder = who === 'holder';
  const name = isHolder ? t('example.holder') : t('example.candidate');
  return (
    <View
      style={[
        LINE,
        elevationStyle(theme.name, 'card'),
        { borderRadius: radius.row, backgroundColor: theme.color.surface },
      ]}
    >
      <Avatar size="md" image={null} name={name} handle={null} decorative />
      <RowWords
        kind={isHolder ? t('example.kindHolder') : t('example.kindCandidate')}
        name={name}
        line={isHolder ? t('example.office') : t('example.candidateFor')}
      />
      <RowButtons open={open} />
    </View>
  );
}

export function ListTitle(): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <View style={{ gap: space.x1 }}>
      <Text role="display">{t('example.campaigns')}</Text>
      <Text role="leadCompact" tone="secondary">
        {t('example.campaignsLine')}
      </Text>
    </View>
  );
}

/** Tells the message how many of its letters are typed; the scene calls it, the message sets it. */
export type Typing = RefObject<(letters: number) => void>;

function TypedMessage({ typingRef }: { typingRef: Typing }): JSX.Element {
  const { t } = useTranslation('landing');
  const [letters, setLetters] = useState(0);
  useEffect(() => {
    typingRef.current = setLetters;
    return () => {
      typingRef.current = () => undefined;
    };
  }, [typingRef]);
  return letters === 0 ? (
    <Text role="body" tone="secondary">
      {t('example.message')}
    </Text>
  ) : (
    <Text role="body">{Array.from(t('example.up')).slice(0, letters).join('')}</Text>
  );
}

/** The office's discussion, or a direct message with the office in it while discussions are closed. */
export function WideRoom({
  open,
  moving: Part,
  typingRef,
}: {
  open: LandingOpen;
  moving: Moving;
  typingRef: Typing;
}): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const line = { borderColor: theme.color.ruleSoft };
  return (
    <View style={{ height: DRAWN.room.height }}>
      <View style={[ROW, { height: DRAWN.room.head, gap: ROW_GAP, paddingHorizontal: space.x4 }]}>
        <Icon name="back" size="medium" />
        <MarkGround side={size.officeTile.md} />
        <RowWords
          kind=""
          name={null}
          line={open.rooms ? t('example.discussion') : t('example.direct')}
        />
        <Icon name="more" size="medium" tone="secondary" />
      </View>
      {open.rooms ? (
        <View
          style={[
            ROW,
            line,
            {
              gap: space.x4,
              paddingHorizontal: space.x4,
              paddingBottom: space.x3,
              borderBottomWidth: rule.hairline,
            },
          ]}
        >
          <View style={GROW}>
            <Text role="caption" tone="secondary">
              {t('example.joinRule')}
            </Text>
          </View>
          <Text role="captionStrong" tone="brand">
            {t('example.viewRecord')}
          </Text>
        </View>
      ) : null}
      <View style={[GROW, { justifyContent: 'flex-end', gap: space.x2, padding: space.x4 }]}>
        <Text role="meta" tone="secondary" align="center">
          {t('example.day')}
        </Text>
        <Bubble by={t('example.neighbor')}>{t('example.ask')}</Bubble>
        <Bubble own>{t('example.bring')}</Bubble>
        <Part id="said">
          <Bubble by={t('example.neighbor')}>{t('example.agenda')}</Bubble>
        </Part>
      </View>
      <View
        style={[
          ROW,
          line,
          {
            gap: space.x3,
            paddingVertical: space.x3,
            paddingHorizontal: space.x4,
            borderTopWidth: rule.hairline,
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
              height: size.target,
              paddingLeft: space.x4,
              paddingRight: space.x1,
              borderRadius: radius.full,
              borderWidth: rule.control,
              borderColor: theme.color.rule,
              backgroundColor: theme.color.surface,
            },
          ]}
        >
          <TypedMessage typingRef={typingRef} />
          <Part id="send">
            <View
              style={[
                CENTER,
                {
                  width: DRAWN.room.send,
                  height: DRAWN.room.send,
                  borderRadius: radius.full,
                  backgroundColor: theme.color.brand,
                },
              ]}
            >
              <Icon name="send" size="small" tone="onBrand" />
            </View>
          </Part>
        </View>
      </View>
    </View>
  );
}

function ChatLine({
  picture,
  kind,
  at,
  name,
  line,
  isChosen = false,
}: {
  picture: JSX.Element;
  kind: string;
  at: string;
  name: string;
  line: string;
  isChosen?: boolean;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        ROW,
        isChosen ? null : elevationStyle(theme.name, 'raised'),
        {
          gap: ROW_GAP,
          minHeight: DRAWN.list.line,
          paddingHorizontal: ROW_GAP,
          borderRadius: radius.row,
          backgroundColor: isChosen ? theme.color.tintBlue : theme.color.surface,
        },
      ]}
    >
      {picture}
      <View style={GROW}>
        <View style={[ROW, { justifyContent: 'space-between', gap: space.x2 }]}>
          <View style={GROW}>
            <Text role="caption" tone="secondary" numberOfLines={1}>
              {kind}
            </Text>
          </View>
          <Text role="caption" tone="secondary">
            {at}
          </Text>
        </View>
        <Text role="label" tone={isChosen ? 'brand' : 'primary'} numberOfLines={1}>
          {name}
        </Text>
        <Text role="caption" tone="secondary" numberOfLines={1}>
          {line}
        </Text>
      </View>
    </View>
  );
}

/** The list of chats behind the conversation: only what is open. */
export function ChatsList({ open }: { open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const office = <OfficeTile illustration={PICTURED_OFFICE} size="lg" />;
  return (
    <View
      style={[
        elevationStyle(theme.name, 'overlay'),
        {
          width: DRAWN.list.width,
          height: DRAWN.list.height,
          gap: PAGE_GAP,
          paddingTop: space.x6,
          paddingLeft: space.x3,
          paddingRight: DRAWN.list.hidden,
          borderRadius: radius.card,
          borderWidth: theme.name === 'dark' ? rule.hairline : 0,
          borderColor: theme.color.ruleSoft,
          backgroundColor: theme.color.bg,
        },
      ]}
    >
      <View style={{ paddingLeft: space.x2, paddingBottom: space.x2 }}>
        <Text role="title">{t('example.chats')}</Text>
      </View>
      {open.rooms ? (
        <>
          <ChatLine
            isChosen
            picture={office}
            kind={t('example.discussion')}
            at={t('example.lastAt')}
            name={t('example.office')}
            line={t('example.lastLine')}
          />
          <ChatLine
            picture={<OfficeTile illustration={null} icon="people" size="lg" />}
            kind={t('example.groupKind')}
            at={t('example.groupAt')}
            name={t('example.group')}
            line={t('example.groupLine')}
          />
        </>
      ) : (
        <ChatLine
          isChosen
          picture={office}
          kind={t('example.direct')}
          at={t('example.lastAt')}
          name={t('example.neighbor')}
          line={t('example.agenda')}
        />
      )}
      {open.dms ? (
        <ChatLine
          picture={
            <Avatar size="md" image={null} name={t('example.friend')} handle={null} decorative />
          }
          kind={t('example.direct')}
          at={t('example.friendAt')}
          name={t('example.friend')}
          line={t('example.friendLine')}
        />
      ) : null}
    </View>
  );
}

/** What Activity says: of the office, and of a new chat. */
export function NewsLine({ of }: { of: 'office' | 'chat' }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const isOffice = of === 'office';
  return (
    <View
      style={[
        LINE,
        elevationStyle(theme.name, 'overlay'),
        { borderRadius: radius.row, backgroundColor: theme.color.surface },
      ]}
    >
      {isOffice ? (
        <OfficeTile illustration={PICTURED_OFFICE} size="lg" />
      ) : (
        <Avatar size="md" image={null} name={t('example.friend')} handle={null} decorative />
      )}
      <View style={GROW}>
        <Text role="body" numberOfLines={1}>
          {isOffice ? (
            <Trans t={t} i18nKey="example.filedWhole" components={NAMES} />
          ) : (
            <Trans t={t} i18nKey="example.newChat" components={NAMES} />
          )}
        </Text>
        <Text role="caption" tone="secondary">
          {isOffice ? t('example.now') : t('example.before')}
        </Text>
      </View>
      {isOffice ? (
        <View
          style={{
            width: space.x2,
            height: space.x2,
            borderRadius: radius.full,
            backgroundColor: theme.color.brand,
          }}
        />
      ) : null}
    </View>
  );
}

/** The office's name at the size it is drawn at once. */
export function WideName({ onHero }: { onHero: boolean }): JSX.Element {
  const { t } = useTranslation('landing');
  return (
    <TextGrow by={DRAWN.name / typeRoles.title.size}>
      <Text role="title" tone={onHero ? 'onHero' : 'primary'} numberOfLines={1}>
        {t('example.office')}
      </Text>
    </TextGrow>
  );
}

export function WideArt(): JSX.Element {
  const ink = useTheme().color;
  return (
    <OfficeArtSvg
      id={PICTURED_OFFICE}
      size={DRAWN.art}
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

export function WideMark(): JSX.Element {
  return (
    <OfficeGlyphSvg id={PICTURED_OFFICE} size={DRAWN.mark} fill={useTheme().color.onTintBlue} />
  );
}
