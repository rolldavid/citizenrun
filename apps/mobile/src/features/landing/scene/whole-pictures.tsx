import { landingScene } from '@citizenrun/shared/landing';
// The pictures of the still page for a reader whose text is larger: every word stands in the flow, on
// as many lines as it needs, and a panel is as high as its words make it.
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Avatar } from '@/ui/components/avatar';
import { GradientSurface } from '@/ui/components/gradient-surface';
import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { LandingOpen } from '../view-models/landing.types';

import { CENTER, Disc, Fact, GROW, OfficeDrawing, PersonRow, Pictured, ROW } from './objects';

const { card, page, row } = landingScene;

const HERO_CORNERS: ViewStyle = {
  overflow: 'hidden',
  borderTopLeftRadius: radius.card,
  borderTopRightRadius: radius.card,
};
/** The gradient's own lower corners stay out of sight. */
const PAST_CORNERS: ViewStyle = { marginBottom: -radius.card };
const HERO: ViewStyle = {
  gap: space.x3,
  paddingTop: 2 * space.x3 + size.target,
  paddingHorizontal: space.cardPadding,
  paddingBottom: space.x3 + page.over + radius.card,
};
const UNDER: ViewStyle = {
  gap: page.gap,
  marginTop: -page.over,
  padding: space.x4,
  paddingTop: 0,
};
const BUTTONS: ViewStyle = { flexDirection: 'row', gap: space.x2 };

/** A page of the app: its hero, as high as the words on it, and what lies over the hero's end. */
function Page({ hero, children }: { hero: ReactNode; children: ReactNode }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        elevationStyle(theme.name, 'overlay'),
        { borderRadius: radius.card, backgroundColor: theme.color.bg },
        theme.name === 'dark'
          ? { borderWidth: rule.hairline, borderColor: theme.color.ruleSoft }
          : null,
      ]}
    >
      <View style={HERO_CORNERS}>
        <View style={PAST_CORNERS}>
          <GradientSurface gradient="featured" glows={['coral']} radius="card" drift={false}>
            <View style={HERO}>{hero}</View>
          </GradientSurface>
        </View>
      </View>
      <Disc icon="back" at="left" />
      <Disc icon="share" at="right" />
      <View style={UNDER}>{children}</View>
    </View>
  );
}

/** The office's page: who holds it, who is running, and Run on a line of its own. */
export function WholeOfficePage({ open }: { open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  return (
    <Page
      hero={
        <View style={[ROW, { gap: space.x3 }]}>
          <View style={GROW}>
            <Text role="heading" tone="onHero">
              {t('example.office')}
            </Text>
            <Text role="body" tone="onHeroSecondary">
              {t('example.place')}
            </Text>
          </View>
          <View
            style={[
              CENTER,
              {
                width: page.plate,
                height: page.plate,
                borderRadius: radius.row,
                backgroundColor: theme.color.surface,
              },
            ]}
          >
            <OfficeDrawing side={page.art} />
          </View>
        </View>
      }
    >
      <PersonRow name={t('example.holder')} line={t('example.holderLine')} whole />
      <Text role="eyebrow" tone="brand">
        {t('example.running')}
      </Text>
      <PersonRow name={t('example.candidate')} line={t('example.candidateLine')} whole />
      <Fact
        label={t('example.payLabel')}
        value={t('example.pay')}
        line={t('example.payPer')}
        whole
      />
      <Fact
        label={t('example.voteLabel')}
        value={t('example.voteDate')}
        line={t('example.voteKind')}
        whole
      />
      <View style={BUTTONS}>
        <Pictured kind="run" label={t('example.run')} grow={1} whole />
      </View>
      <View style={BUTTONS}>
        <Pictured kind="quiet" label={t('example.follow')} grow={1} whole />
        {open.rooms ? <Pictured kind="quiet" label={t('example.discuss')} grow={1} whole /> : null}
      </View>
    </Page>
  );
}

/** The person's page. */
export function WholePersonPage({ open }: { open: LandingOpen }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const links = [
    t('example.offices'),
    t('example.votes'),
    t('example.money'),
    t('example.filings'),
  ];
  return (
    <Page
      hero={
        <View style={[ROW, { gap: space.x3 }]}>
          <Avatar
            size="lg"
            image={null}
            name={t('example.holder')}
            handle={null}
            decorative
            ground="surface"
          />
          <View style={GROW}>
            <Text role="title" tone="onHero">
              {t('example.holder')}
            </Text>
            <Text role="bodyStrong" tone="onHero">
              {t('example.office')}
            </Text>
          </View>
        </View>
      }
    >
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
          <View key={link} style={[ROW, { minHeight: size.listRowMin, gap: space.x2 }]}>
            <View style={GROW}>
              <Text role="label">{link}</Text>
            </View>
            <Icon name="chevronRight" size="medium" tone="secondary" />
          </View>
        ))}
      </View>
      <View style={BUTTONS}>
        <Pictured kind="quiet" label={t('example.follow')} grow={1} whole />
        {open.rooms ? <Pictured kind="quiet" label={t('example.discuss')} grow={1} whole /> : null}
      </View>
    </Page>
  );
}

/** Where the drawing stands in the picture of the office's card. */
export const CARD_ART: ViewStyle = {
  position: 'absolute',
  left: 0,
  right: 0,
  top: 0,
  height: card.art,
  alignItems: 'center',
  justifyContent: 'flex-end',
  paddingBottom: space.x1,
};
