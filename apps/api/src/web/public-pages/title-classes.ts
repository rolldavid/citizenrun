// How the title of a page's hero is fitted in each window, as classes the page's stylesheet knows: a
// stylesheet cannot fit words, so the server does it with the app's own measure (E-WEB-05).
import {
  PAGE_FIT_FROM,
  pageContent,
  pageFitClass,
  pagePlate,
  PHONES_FROM,
  wordsFrom,
} from '@citizenrun/shared';
import { fitTitle } from '@citizenrun/shared/pages/title-fit';

/**
 * The classes that fit a title beside its plate, or under it, in each window. `lines` is what the title
 * takes beside its plate before the plate gives way to it, as in the app. With `drawn` the plate holds
 * a drawing: it keeps its side on every phone, and goes above the title only in a window that large
 * text narrows further.
 */
export function titleClasses(
  title: string,
  { lines, drawn = false }: { lines: number; drawn?: boolean },
): string {
  const at = (from: number): ReturnType<typeof fitTitle> => {
    const { sides, gap } = pagePlate(from);
    return fitTitle(
      title,
      { content: pageContent(from), gap, sides: drawn ? sides.slice(0, 1) : sides, role: 'title' },
      { lines, scale: 1, stacked: false },
    );
  };
  const classes = PAGE_FIT_FROM.filter((from) => !drawn || from < wordsFrom.wholeLabels).flatMap(
    (from) => {
      const fit = at(from);
      const less = from < PHONES_FROM && fit.role === 'heading' ? [pageFitClass('less', from)] : [];
      if (fit.stacked) return [pageFitClass('up', from), ...less];
      return fit.side === pagePlate(from).sides[0] ? [] : [pageFitClass('small', from)];
    },
  );
  // A word too wide for a phone steps the title down in every window up to a tablet's.
  const whole = drawn || at(PHONES_FROM).role === 'title';
  return ['os-page__title', ...(whole ? [] : ['os-page__title--less']), ...classes].join(' ');
}
