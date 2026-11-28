import { buildRunAgainstModel, runAgainstAltText } from '@citizenrun/cards';
import type { CanvasPage, FeedCanvasOptions, RunAgainstData } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useNow } from '@/lib/now';

// An office in a list draws no sticker and no photo: the drawing stands in the photo's place.
const LIST_CANVAS: FeedCanvasOptions = { stickerAllowed: false, photoHrefFor: () => null };

/**
 * The run-against canvas of an office in a list, ready to draw, with its alt text. It is built once
 * for an office, a language and a day (D-178), so a cell that is drawn again lays no text out
 * again; the theme enters where the canvas is drawn.
 */
export function useOfficeCanvas(office: OfficeSummary): CanvasPage {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const locale = i18n.language;
  return useMemo<CanvasPage>(() => {
    // The typed t accepts catalog keys only; the builders pass each key as a plain string.
    const translate = t as unknown as TFunction;
    const ctx = { locale, now };
    // An office that comes from a list has no stage result with it.
    const data: RunAgainstData = {
      office,
      featuredPerson: office.featuredOfficeholder,
      lastResult: null,
    };
    return {
      key: office.id,
      officeId: office.id,
      template: 'run_against',
      model: buildRunAgainstModel(data, translate, ctx, LIST_CANVAS),
      alt: runAgainstAltText(data, translate, ctx),
    };
  }, [office, t, locale, now]);
}
