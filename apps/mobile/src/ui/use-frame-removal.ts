import { FONT_CSS } from '@citizenrun/shared';

import type { PartsLoad } from '@/lib/on-demand';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';

import { FONT_FACES } from './fonts';
import { useFacesSettled } from './use-faces-settled';

/** The faces of the frame and of what stands in its place: neither has a word in ExtraBold. */
const FRAME_FACES = FONT_FACES.filter(({ weight }) => weight !== FONT_CSS.extrabold.weight);

/**
 * Takes the frame the server wrote for a page that is one list off, once what draws that page is here
 * and its words stand in the app's own faces: the loading blocks then stand where the frame's did. It
 * goes too where the code did not come, for the page says so. `list` is the test id of the page's list.
 */
export function useFrameRemoval({ parts, failed }: PartsLoad<unknown>, list: string): void {
  const settled = useFacesSettled(parts !== null);
  usePublicHeroRemoval({
    tookPageData: true,
    chromeShown: false,
    list,
    ready: failed || settled,
    readyWith: parts === null ? null : FRAME_FACES,
  });
}
