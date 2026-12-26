import type { CardTheme } from '../colors.ts';
import type { RunAgainstData } from '../model/run-against.ts';

// CARD-preview-element: what a server hands the preview function for one page.

/** The site host of the environment, and the page's path. */
export type PreviewLink = { host: string; path: string };

export type PreviewInput =
  | {
      type: 'office';
      format: 'share' | 'preview';
      theme: CardTheme;
      data: RunAgainstData;
      photoDataUri: string | null;
      link: PreviewLink;
    }
  | {
      type: 'person';
      format: 'preview';
      name: string;
      status: 'committee' | 'filed' | 'won' | 'holds' | 'term_ran' | 'term_ended' | 'none';
      officeTitle: string | null;
      officeCard: RunAgainstData | null;
      photoDataUri: string | null;
      link: PreviewLink;
    }
  | { type: 'user'; format: 'preview'; handle: string; name: string | null; link: PreviewLink }
  | {
      type: 'post';
      format: 'preview';
      handle: string;
      name: string | null;
      imageDataUri: string | null;
      caption: string | null;
      link: PreviewLink;
    }
  | { type: 'default'; format: 'preview'; link: PreviewLink };

/** Every input the preview frame draws: an office with format 'preview', and the four other types. */
export type PreviewFrameInput =
  | (Extract<PreviewInput, { type: 'office' }> & { format: 'preview' })
  | Exclude<PreviewInput, { type: 'office' }>;
