import { CardCanvas, canvasColorsFrom } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { memo, useMemo } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useNow } from '@/lib/now';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { OfficeCard } from '@/ui/components/office-card';
import { Skeleton } from '@/ui/components/skeleton';
import { useFontsReady } from '@/ui/fonts';
import { presentOfficeCard } from '@/ui/present';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, issue } from '@/ui/tokens';

import { useOfficeCanvas } from './use-office-canvas';

export type HomeOfficeCardProps = {
  entry: OfficeEntry;
  /** Whose offices the list holds: those of the viewer's districts, or the whole country's. */
  scope: 'mine' | 'nation';
  viewerIssueIds: readonly string[];
  onOpenSources: (office: OfficeSummary) => void;
};

const CARD_NAMESPACES = ['feed', 'office', 'cards', 'common'] as const;

/** The id of each card, and of its action row, whose parts are the row's follow and bookmark. */
const CARD_TEST_ID = 'feed.office-card';
const ACTIONS_TEST_ID = 'feed.item';

function noEffortSheet(): void {
  // No office of the list is scored yet, so no card draws a meter to press.
}

/**
 * An office of Home's list: the card shell around the office's run-against canvas. Its header says
 * why the office is here and which of the viewer's issues it decides, never the office's name,
 * which the canvas sets. The action row keeps Follow and Bookmark, and the source row opens the
 * sources.
 */
function HomeOfficeCardView({
  entry,
  scope,
  viewerIssueIds,
  onOpenSources,
}: HomeOfficeCardProps): JSX.Element {
  const { t, i18n } = useTranslation(CARD_NAMESPACES);
  const theme = useTheme();
  const { canvasWidth } = useBreakpoint();
  const fontsReady = useFontsReady();
  const now = useNow();
  const page = useOfficeCanvas(entry.office);
  const locale = i18n.language;

  // One drawing for each page, theme and width (D-178).
  const element = useMemo(
    () =>
      fontsReady ? (
        <CardCanvas
          page={page}
          // A poster's white tiles take the light theme's text in both themes.
          colors={canvasColorsFrom(theme.name, theme.color, issue, color.light)}
          width={canvasWidth}
        />
      ) : (
        // A canvas is never drawn in a fallback face: its lines were placed for the app's faces.
        <Skeleton shape="canvas" />
      ),
    [fontsReady, page, theme, canvasWidth],
  );

  const reason = ((): string => {
    switch (scope) {
      case 'mine':
        return t('feed:offices.reasonMine');
      case 'nation':
        return t('feed:offices.reasonNation');
      default:
        return assertNever(scope);
    }
  })();

  const props = useMemo(() => {
    const { office } = entry;
    const presented = presentOfficeCard(
      entry,
      { element, altText: page.alt },
      // The typed t accepts catalog keys only; the presenter passes each key as a plain string.
      t as unknown as TFunction,
      { locale, now },
      {
        reason,
        viewerIssueIds,
        onOpenSources: () => {
          onOpenSources(office);
        },
        onOpenEffort: noEffortSheet,
        testID: CARD_TEST_ID,
      },
    );
    return { ...presented, actions: { ...presented.actions, testID: ACTIONS_TEST_ID } };
  }, [entry, element, page.alt, t, locale, now, reason, viewerIssueIds, onOpenSources]);

  return <OfficeCard {...props} />;
}

/** Drawn again when its office, its list or the theme changes, and not when the screen alone does. */
export const HomeOfficeCard = memo(HomeOfficeCardView);
