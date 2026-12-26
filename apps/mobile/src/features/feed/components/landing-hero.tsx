import { sentenceRuns } from '@citizenrun/shared';
import type { SentenceRun } from '@citizenrun/shared';
import { useLayoutEffect, useMemo } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GradientSurface } from '@/ui/components/gradient-surface';
import { Link } from '@/ui/components/link';
import { OnGradientSurface } from '@/ui/components/pressable';
import { useHeroTop } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { ZipField } from '@/ui/components/zip-field';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { LandingViewModel, LandingZip } from '../view-models/landing.types';

import { LandingCard, LandingCardSkeleton } from './landing-card';
import { LandingHeader } from './landing-header';
import type { LandingLayout } from './landing-layout';
import { useLandingText } from './landing-parts';
import { presentPromise } from './landing-present';

// A row, so the surface in it is as tall as the room it is given.
const GROUND: ViewStyle = { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row' };
const COLUMN: ViewStyle = { width: '100%', alignSelf: 'center' };
const FIELD: ViewStyle = { width: '100%', maxWidth: size.landing.field };

const TITLE_ROLE = {
  compact: 'display',
  medium: 'displayHeroMedium',
  expanded: 'displayHero',
} as const;

/** The sentence with its figures in bold. */
function Sentence({
  runs,
  compact,
}: {
  runs: readonly SentenceRun[];
  compact: boolean;
}): JSX.Element {
  const plain = compact ? 'leadCompact' : 'lead';
  const strong = compact ? 'leadCompactStrong' : 'leadStrong';
  return (
    <Text role={plain} tone="onHero">
      {runs.map((run, index) =>
        run.tag === null ? (
          run.text
        ) : (
          // The runs of a sentence never reorder, so a run's place is its key.
          <Text key={index} role={strong} tone="onHero">
            {run.text}
          </Text>
        ),
      )}
    </Text>
  );
}

function ZipForm({ zip }: { zip: LandingZip }): JSX.Element {
  const { t } = useTranslation(['common', 'feed']);
  const error =
    zip.status === 'invalid'
      ? t('common:ui.zip.invalid')
      : zip.status === 'failed'
        ? t('common:ui.zip.failed')
        : null;
  return (
    <View style={[FIELD, { gap: space.x3 }]}>
      <ZipField
        label={t('common:ui.zip.label')}
        value={zip.value}
        onChangeText={zip.onChange}
        submitLabel={t('feed:landing.exploreOffices')}
        onSubmit={zip.onSubmit}
        busy={zip.status === 'looking'}
        error={error}
        ground="hero"
        testID="landing.zip"
      />
      <Text role="label" tone="onHeroSecondary">
        {sentenceRuns(t('feed:landing.noAccount')).map((run, index) =>
          run.tag === null ? (
            run.text
          ) : (
            <Link
              key={index}
              href="/explore"
              tone="inverse"
              onPress={zip.onWholeCountry}
              testID="landing.whole-country"
            >
              {run.text}
            </Link>
          ),
        )}
      </Text>
    </View>
  );
}

/**
 * The hero of the landing: the gradient the width of the window, and on it the header, what the
 * product is, what one office pays and asks, and the ZIP field. That office's card stands at the
 * right and hangs below the hero's edge; on a phone it stands under the words.
 */
export function LandingHero({
  vm,
  layout,
}: {
  vm: LandingViewModel;
  layout: LandingLayout;
}): JSX.Element {
  const { width } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const screen = useHeroTop();
  const claim = screen?.claim;
  const measured = screen?.measured;
  // The screen leaves the top inset to its hero, and the status bar stands on it.
  useLayoutEffect(() => claim?.(), [claim]);
  const top = screen !== null && !screen.reaches ? 0 : insets.top;
  const { t, ctx } = useLandingText();
  const { featured, sample } = vm;
  const office = featured?.office ?? null;
  const promise = useMemo(() => presentPromise(office, t, ctx.locale), [office, t, ctx.locale]);
  const compact = layout.form === 'compact';
  const hasCard = sample !== 'none';
  const ride = hasCard ? layout.ride : 0;
  const beside = hasCard && !layout.stacked;

  const words = (
    <View
      style={[
        { width: '100%', maxWidth: beside ? layout.words : size.landing.text },
        { gap: layout.stacked ? space.x3 : space.x4 },
        // Beside the card the words stand in the middle of the part of it that is on the hero.
        beside ? { paddingTop: space.x6, paddingBottom: ride + space.x6 } : null,
      ]}
    >
      <Text role={TITLE_ROLE[layout.stacked ? 'compact' : layout.form]} tone="onHero" heading={1}>
        {t('feed:landing.title')}
      </Text>
      <View style={{ gap: space.x2 }}>
        <Sentence runs={promise.sentence} compact={compact} />
        {promise.source === null ? null : (
          <Text role="label" tone="onHeroSecondary">
            {promise.source.map((run, index) =>
              run.tag === null || promise.sourcesPath === null ? (
                run.text
              ) : (
                <Link
                  key={index}
                  href={promise.sourcesPath}
                  tone="inverse"
                  testID="landing.office-sources"
                >
                  {run.text}
                </Link>
              ),
            )}
          </Text>
        )}
      </View>
      <View style={{ paddingTop: space.x2 }}>
        <ZipForm zip={vm.zip} />
      </View>
    </View>
  );
  const card = !hasCard ? null : featured === null ? (
    <LandingCardSkeleton width={layout.card} />
  ) : (
    <LandingCard entry={featured} width={layout.card} />
  );
  return (
    <View
      testID="landing.hero"
      onLayout={(event) => {
        measured?.(event.nativeEvent.layout.height - ride);
      }}
    >
      <View style={[GROUND, { bottom: ride }]}>
        <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero">
          <View style={{ width }} />
        </GradientSurface>
      </View>
      <View style={[COLUMN, { paddingTop: top, maxWidth: layout.content + 2 * layout.side }]}>
        <OnGradientSurface>
          <View
            style={
              compact
                ? { paddingLeft: space.x4, paddingRight: space.x2 }
                : { paddingHorizontal: layout.side }
            }
          >
            <LandingHeader
              logInHref={vm.logInHref}
              signUpHref={vm.signUpHref}
              accountHref={vm.accountHref}
              layout={layout}
            />
          </View>
        </OnGradientSurface>
        {/* The same views at every width: a window that is turned keeps the ZIP code being typed. */}
        <View
          style={
            beside
              ? {
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: layout.gap,
                  paddingTop: space.x3,
                  paddingHorizontal: layout.side,
                }
              : { paddingTop: space.x2 }
          }
        >
          <View
            style={
              beside
                ? { flex: 1 }
                : {
                    paddingHorizontal: layout.side,
                    paddingBottom: hasCard ? space.x6 : space.x12,
                    // With no card the words stand in the middle of the hero.
                    alignItems: hasCard || layout.form === 'compact' ? 'flex-start' : 'center',
                    paddingTop: hasCard ? 0 : space.x8,
                  }
            }
          >
            <OnGradientSurface>{words}</OnGradientSurface>
          </View>
          {card === null ? null : (
            <View style={beside ? null : { alignItems: 'center' }}>{card}</View>
          )}
        </View>
      </View>
    </View>
  );
}
