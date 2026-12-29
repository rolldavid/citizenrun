import { OfficeArtSvg } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { Hero } from '@/ui/components/hero';
import { presentOfficeToggles } from '@/ui/present';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { color, size } from '@/ui/tokens';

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

/** A drawing on the plate keeps its light colors in both themes: the plate is white in both. */
const PLATE_ROLES = {
  ink: color.light.artStart,
  paper: color.light.surface,
  tone: color.light.artTint,
  spot: color.light.accent,
  body: [color.light.artStart, color.light.artEnd],
} as const;

/**
 * Block 1: the page's hero (C-Hero, D-907). The bar with the way back, Save and Share, the lead
 * issue, the office as the page's heading, its place and its drawing on the gradient. Who holds the
 * office and its next date ride over its edge (`OfficeNow`).
 */
export function OfficeHero({ data, t, ctx, onBack }: OfficeHeroProps): JSX.Element {
  const layout = useBreakpoint();
  const { office, actions } = data;
  const hero = presentHero(office, t, ctx);
  const { bookmarked, onToggleBookmark } = presentOfficeToggles(office, actions);
  return (
    <Hero
      appBar={{
        variant: 'screen',
        title: hero.title,
        onBack,
        // On the hero the bar draws its actions as glass discs (C-AppBar).
        lead:
          onToggleBookmark === null
            ? null
            : {
                icon: bookmarked ? 'bookmarkFilled' : 'bookmark',
                label: bookmarked
                  ? t('common:ui.actions.bookmarked')
                  : t('common:ui.actions.bookmark'),
                selected: bookmarked,
                onPress: onToggleBookmark,
                testID: OFFICE_TEST_IDS.bookmarkButton,
              },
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
