import { assertNever, formatDate } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { clipText, fitTitle, layoutText, measureText } from '../layout-text.ts';
import { officePay, pictureFiling } from '../model/office-facts.ts';
import {
  altText,
  buildRunAgainstModel,
  deadlineAltSentence,
  payAltSentence,
} from '../model/run-against.ts';
import type { RunAgainstData, RunAgainstModel } from '../model/run-against.ts';
import { displayLink } from '../text/display-link.ts';
import type { BrandNames } from '../text/display-link.ts';
import { canDraw, foldForCanvas } from '../text/fold.ts';
import type { PreviewFrameInput } from './types.ts';

// CARD-preview-frame (D-274, PC7A-29): the content and the positions of the 1200 by 630 link
// preview, for an office, a candidate, a user, a post and the default. Pure: the day comes from
// `ctx.now`, the photo and the link from the input. Positions are in frame units.

/** Where the frame's parts stand. Type sizes are the canvas constants'. */
export const PREVIEW_LAYOUT = {
  // The right column: from x 560, 584 wide.
  x: 560,
  measure: 584,
  // The card at the left: 4:5, 36 from the frame's edges, its corners round.
  card: { x: 36, y: 36, width: 446, height: 558, radius: 36 },
  wordmarkTop: 56,
  // The title: cap top at 176, lines one size and 4 apart.
  titleCapTop: 176,
  titleLineGap: 4,
  // The second line: its first baseline under the title's last, its step, and the lines it may take.
  secondGap: 58,
  secondStep: 42,
  secondMaxLines: 2,
  // The third block: its first baseline under the second line's last, its step, and the last
  // baseline it may reach, so it stays clear of the link's pill.
  thirdGap: 72,
  thirdStep: 48,
  thirdMaxLines: 3,
  thirdLastBaseline: 500,
  // The link in its pill, as round as it is high: its foot is on the card's.
  pill: { y: 538, height: 56, padding: 28 },
  linkBaseline: 576,
  // The empty chair, centred in the card.
  chairX: 59,
  chairY: 115,
} as const;

/** The face of a title, and the face a handle and the third block take. */
const TITLE_FACE = 'title';
const STRONG_FACE = 'medium';

export type PreviewKind = 'office' | 'candidate' | 'user' | 'post' | 'default';
export type PreviewTextLine = { text: string; baseline: number };
export type PreviewLeft =
  | { kind: 'canvas'; canvas: RunAgainstModel }
  | { kind: 'chair' }
  | { kind: 'image'; href: string }
  | { kind: 'hero' };
export type PreviewFrameModel = {
  kind: PreviewKind;
  left: PreviewLeft;
  title: { size: number; lines: readonly PreviewTextLine[] };
  second: { face: 'regular' | 'medium'; size: number; lines: readonly PreviewTextLine[] } | null;
  third: readonly PreviewTextLine[];
  /** The link, and the width of the pill it stands in. */
  link: PreviewTextLine & { pillWidth: number };
  alt: string;
};

type PersonInput = Extract<PreviewFrameInput, { type: 'person' }>;

/** The office canvas of a preview, built as a shared image builds it: a status may show, and the photo is the one given. */
function canvasOf(
  data: RunAgainstData,
  photoDataUri: string | null,
  t: TFunction,
  ctx: CardContext,
): RunAgainstModel {
  return buildRunAgainstModel(data, t, ctx, {
    stickerAllowed: true,
    photoHrefFor: () => photoDataUri,
  });
}

/** The votes-to-win sentence, or null when the number is not known. */
function votesSentence(data: RunAgainstData, t: TFunction): string | null {
  const { votesToWin, votesEstimated } = data.office;
  if (votesToWin === null) {
    return null;
  }
  return votesEstimated === true
    ? t('cards:alt.votes_about', { count: votesToWin })
    : t('cards:alt.votes', { count: votesToWin });
}

/** The short sentence of the days filing opens and closes, or why none is to come; else null. */
function closesSentence(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  const filing = pictureFiling(office, ctx);
  switch (filing.kind) {
    case 'countable':
    case 'closes':
      return t('cards:alt.closesShort', { date: formatDate(filing.date, ctx.locale, 'short') });
    case 'opens':
      return t('cards:alt.opensAndCloses', {
        opens: formatDate(filing.opensOn, ctx.locale, 'short'),
        closes: formatDate(filing.date, ctx.locale, 'short'),
      });
    case 'filledAt':
    case 'retired':
      return deadlineAltSentence(office, t, ctx);
    case 'closed':
    case 'noElection':
    case 'unknown':
      return null;
    default:
      return assertNever(filing);
  }
}

/**
 * The pay and votes sentences of the card's alt text, each null when not known, and the short closing
 * sentence, or why none is to come: a party fills the seat itself, or the office is no longer listed.
 */
export function previewDealSentences(
  data: RunAgainstData,
  t: TFunction,
  ctx: CardContext,
): { pay: string | null; votes: string | null; closes: string | null } {
  const { office } = data;
  return {
    pay: officePay(office) === null ? null : payAltSentence(office, t, ctx),
    votes: votesSentence(data, t),
    // Only a deadline that is still ahead is said: today's counts, a closed filing does not.
    closes: closesSentence(office, t, ctx),
  };
}

/**
 * The deal: the sentences that are known. For an office whose government ended, that it ended
 * (D-1111).
 */
function dealSentences(data: RunAgainstData, t: TFunction, ctx: CardContext): readonly string[] {
  if (data.office.endedOn !== null) {
    return [
      t('cards:preview.governmentEnded', {
        date: formatDate(data.office.endedOn, ctx.locale, 'medium'),
      }),
    ];
  }
  const { pay, votes, closes } = previewDealSentences(data, t, ctx);
  return [pay, votes, closes].filter((sentence) => sentence !== null);
}

/**
 * A person's line by the status of the newest candidacy, around the office as given; null where
 * nothing is on file that they stand for or hold.
 */
function statusLine(
  status: PersonInput['status'],
  office: string | null,
  t: TFunction,
): string | null {
  if (office === null) {
    return null;
  }
  switch (status) {
    case 'committee':
      return t('cards:preview.committee', { office });
    case 'filed':
      return t('cards:preview.filedFor', { office });
    case 'won':
      return t('cards:preview.won', { office });
    case 'holds':
      return t('cards:preview.holds', { office });
    case 'term_ended':
      return t('cards:preview.held', { office });
    // Nobody is said to hold an office past the last day of their term.
    case 'term_ran':
    case 'none':
      return null;
    default:
      return assertNever(status);
  }
}

/** The office of a person's line as the frame draws it: the canvas's own title, else the title given when the face has it. */
function drawnOffice(input: PersonInput, canvas: RunAgainstModel | null): string | null {
  if (canvas !== null) {
    return canvas.top.title;
  }
  return input.officeTitle !== null && canDraw(input.officeTitle, 'regular')
    ? input.officeTitle
    : null;
}

/** A user's name as a title: the name when the face draws all of it, else the handle (D-271). */
function userTitle(name: string | null, handle: string): string {
  return name !== null && name.trim() !== '' && canDraw(name, TITLE_FACE) ? name : `@${handle}`;
}

/** A user's name as the alt text says it: as written, or the handle with no name. */
function userAltName(name: string | null, handle: string): string {
  return name ?? `@${handle}`;
}

type Parts = {
  kind: PreviewKind;
  left: PreviewLeft;
  title: string;
  second: { text: string; face: 'regular' | 'medium' } | null;
  /** The third block's sentences, each drawn whole or left out; one that stands alone may be cut. */
  third: readonly string[];
  alt: string;
};

/** What each kind of preview says, before any of it is placed. */
function partsOf(
  input: PreviewFrameInput,
  t: TFunction,
  ctx: CardContext,
  brand: BrandNames,
): Parts {
  switch (input.type) {
    case 'office': {
      const canvas = canvasOf(input.data, input.photoDataUri, t, ctx);
      return {
        kind: 'office',
        left: { kind: 'canvas', canvas },
        title: canvas.top.title,
        second: { text: canvas.top.place, face: 'regular' },
        third: dealSentences(input.data, t, ctx),
        alt: altText(input.data, t, ctx),
      };
    }
    case 'person': {
      // That the term ended comes first, and the office held after it.
      const ended = input.status === 'term_ended' && input.officeTitle !== null;
      const canvas =
        input.officeCard === null ? null : canvasOf(input.officeCard, input.photoDataUri, t, ctx);
      const line = statusLine(input.status, drawnOffice(input, canvas), t);
      const said = statusLine(input.status, input.officeTitle, t);
      const ending = ended ? t('cards:preview.ended') : null;
      const second = ending ?? line;
      return {
        kind: 'candidate',
        left: canvas === null ? { kind: 'chair' } : { kind: 'canvas', canvas },
        title: foldForCanvas(input.name, TITLE_FACE),
        second: second === null ? null : { text: second, face: 'regular' },
        third: [
          ...(ended && line !== null ? [`${line}.`] : []),
          // The office's deal belongs under a line that says what the person has to do with it.
          ...(input.officeCard === null || second === null
            ? []
            : dealSentences(input.officeCard, t, ctx)),
        ],
        // The name and the office as written, never folded (D-271).
        alt:
          said === null
            ? input.name
            : t('cards:alt.previewPerson', {
                name: input.name,
                line: ending === null ? said : `${said}. ${ending}`,
              }),
      };
    }
    case 'user':
      return {
        kind: 'user',
        left: { kind: 'chair' },
        title: userTitle(input.name, input.handle),
        second: { text: `@${input.handle}`, face: 'medium' },
        third: [],
        alt: t('cards:alt.previewUser', {
          name: userAltName(input.name, input.handle),
          appName: brand.displayName,
        }),
      };
    case 'post':
      return {
        kind: 'post',
        left:
          input.imageDataUri === null
            ? { kind: 'chair' }
            : { kind: 'image', href: input.imageDataUri },
        title: userTitle(input.name, input.handle),
        second: { text: `@${input.handle}`, face: 'medium' },
        third: input.caption === null ? [] : [foldForCanvas(input.caption, STRONG_FACE)],
        alt: t('cards:alt.previewPost', {
          name: userAltName(input.name, input.handle),
          appName: brand.displayName,
        }),
      };
    case 'default': {
      const title = t('cards:preview.defaultTitle');
      return {
        kind: 'default',
        left: { kind: 'hero' },
        title,
        second: null,
        third: [],
        alt: title,
      };
    }
    default:
      return assertNever(input);
  }
}

/** The title's size and lines, and the baseline the blocks under it are placed from. */
function placeTitle(text: string): {
  title: PreviewFrameModel['title'];
  lastBaseline: number;
} {
  const { titleCapTop, titleLineGap, measure } = PREVIEW_LAYOUT;
  const [[firstSize]] = CANVAS.type.preview.title;
  if (text === '') {
    // No title is drawn; the blocks under it stand where a one-line title would put them.
    return {
      title: { size: firstSize, lines: [] },
      lastBaseline: round1(titleCapTop + CAP_HEIGHT * firstSize),
    };
  }
  const fit = fitTitle(text, CANVAS.type.preview.title, measure);
  const lines = fit.lines.map((line, index) => ({
    text: line,
    baseline: round1(titleCapTop + CAP_HEIGHT * fit.size + index * (fit.size + titleLineGap)),
  }));
  return {
    title: { size: fit.size, lines },
    lastBaseline: lines.at(-1)?.baseline ?? round1(titleCapTop + CAP_HEIGHT * fit.size),
  };
}

/** The second line, on two lines when it needs them, and the last baseline it takes. */
function placeSecond(
  second: Parts['second'],
  titleBaseline: number,
): { second: PreviewFrameModel['second']; lastBaseline: number } {
  const { secondGap, secondStep, secondMaxLines, measure } = PREVIEW_LAYOUT;
  const first = round1(titleBaseline + secondGap);
  if (second === null) {
    return { second: null, lastBaseline: titleBaseline };
  }
  const { face, text } = second;
  const size = CANVAS.type.preview[face === 'medium' ? 'handle' : 'place'];
  const lines = layoutText(text, { face, size }, measure, secondMaxLines).lines.map(
    (line, index) => ({ text: line, baseline: round1(first + secondStep * index) }),
  );
  return lines.length === 0
    ? { second: null, lastBaseline: first }
    : { second: { face, size, lines }, lastBaseline: lines.at(-1)?.baseline ?? first };
}

/**
 * The third block: the sentences that fit whole on the lines there is room for, in their order.
 * A first sentence that does not fit is drawn all the same and ends in an ellipsis.
 */
function placeThird(sentences: readonly string[], lastBaseline: number): PreviewTextLine[] {
  const { thirdGap, thirdStep, thirdMaxLines, thirdLastBaseline, measure } = PREVIEW_LAYOUT;
  const first = round1(lastBaseline + thirdGap);
  const maxLines = Math.min(thirdMaxLines, Math.floor((thirdLastBaseline - first) / thirdStep) + 1);
  if (maxLines < 1) {
    return [];
  }
  const style = { face: STRONG_FACE, size: CANVAS.type.preview.deal } as const;
  let kept = layoutText(sentences[0] ?? '', style, measure, maxLines);
  let text = sentences[0] ?? '';
  for (const sentence of kept.cut ? [] : sentences.slice(1)) {
    const longer = layoutText(`${text} ${sentence}`, style, measure, maxLines);
    if (!longer.cut) {
      kept = longer;
      text = `${text} ${sentence}`;
    }
  }
  return kept.lines.map((line, index) => ({
    text: line,
    baseline: round1(first + thirdStep * index),
  }));
}

/** The link in its pill: whole, or the site's own address alone when the pill has no room for it. */
function placeLink(link: PreviewFrameInput['link'], brand: BrandNames): PreviewFrameModel['link'] {
  const { pill, measure, linkBaseline } = PREVIEW_LAYOUT;
  const style = { face: STRONG_FACE, size: CANVAS.type.preview.link } as const;
  const room = measure - 2 * pill.padding;
  const whole = displayLink(link.host, link.path, brand);
  const text =
    measureText(whole, style) <= room
      ? whole
      : clipText(displayLink(link.host, '/', brand), style, room);
  return {
    text,
    baseline: linkBaseline,
    pillWidth: round1(measureText(text, style) + 2 * pill.padding),
  };
}

/** The preview frame's content and positions for one input. Pure; never reads the clock. */
export function buildPreviewFrameModel(
  input: PreviewFrameInput,
  t: TFunction,
  ctx: CardContext,
  brand: { displayName: string; slug: string },
): PreviewFrameModel {
  const parts = partsOf(input, t, ctx, brand);
  const { title, lastBaseline } = placeTitle(parts.title);
  const under = placeSecond(parts.second, lastBaseline);

  return {
    kind: parts.kind,
    left: parts.left,
    title,
    second: under.second,
    third: placeThird(parts.third, under.lastBaseline),
    link: placeLink(input.link, brand),
    alt: parts.alt,
  };
}
