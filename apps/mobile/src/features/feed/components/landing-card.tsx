import { CardCanvas, canvasColorsFrom } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { OfficeCard } from '@/ui/components/office-card';
import { Skeleton } from '@/ui/components/skeleton';
import { useFontsReady } from '@/ui/fonts';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, issue } from '@/ui/tokens';

import { presentLandingCard } from './landing-present';

const CARD_NAMESPACES = ['feed', 'cards', 'common', 'office'] as const;

/**
 * One office of the landing sample, drawn as the feed draws an office card. Its three actions lead
 * a visitor to sign-in; its box, its source row and its meters open the office's public page.
 */
export function LandingCard({ entry }: { entry: OfficeEntry }): JSX.Element {
  const { t: typed, i18n } = useTranslation(CARD_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  const t = typed as unknown as TFunction;
  const locale = i18n.language;
  const now = useNow();
  const theme = useTheme();
  const fontsReady = useFontsReady();
  const { canvasWidth } = useBreakpoint();
  const { href } = entry;
  const { page, card } = useMemo(
    () =>
      presentLandingCard(entry, t, { locale, now }, () => {
        navigateTo(href);
      }),
    [entry, href, t, locale, now],
  );
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  // The canvas is drawn once the fonts are ready, and again only for another office, theme or width.
  const canvas = useMemo(
    () =>
      fontsReady ? (
        <CardCanvas page={page} colors={colors} width={canvasWidth} />
      ) : (
        <Skeleton shape="canvas" />
      ),
    [fontsReady, page, colors, canvasWidth],
  );
  return <OfficeCard {...card} canvas={canvas} />;
}
