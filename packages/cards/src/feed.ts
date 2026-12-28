import type { FeedItem, OfficeSummary, PersonSummary, TFunction } from '@citizenrun/shared';
import { CANVAS } from './canvas.ts';
import {
  buildConfirmDistrictsModel,
  altText as confirmDistrictsAltText,
} from './model/confirm-districts.ts';
import { buildDeadlineModel, altText as deadlineAltText } from './model/deadline.ts';
import type { DeadlineModel } from './model/deadline.ts';
import type { HeadlineModel } from './model/headline-parts.ts';
import {
  buildSpotlightTitleModel,
  altText as issueSpotlightAltText,
} from './model/issue-spotlight.ts';
import { buildStoryModel, altText as nationwideStoryAltText } from './model/nationwide-story.ts';
import { buildNewFilingModel, altText as newFilingAltText } from './model/new-filing.ts';
import { buildPaidTitleModel, altText as paidOfficesAltText } from './model/paid-offices.ts';
import { isEligiblePhoto } from './model/photo.ts';
import type { PosterModel } from './model/poster-parts.ts';
import { buildResultsModel, altText as resultsAltText } from './model/results.ts';
import { buildRunAgainstModel, altText as runAgainstAltText } from './model/run-against.ts';
import type { RunAgainstData, RunAgainstModel } from './model/run-against.ts';
import { buildSetLocationModel, altText as setLocationAltText } from './model/set-location.ts';
import { buildSleeperModel, altText as sleeperWinAltText } from './model/sleeper-win.ts';
import { stickerPlacement } from './regions/sticker.tsx';

// CARD-feed-canvases: the one call the feed makes per item. Nothing here reads the clock or a theme.

/** What every model builder and alt-text function takes besides its data and t. */
export type CardContext = {
  /** 'en' at launch; passed to the shared formatters. */
  locale: string;
  /** For day counts through daysUntil; never read from the clock here. */
  now: Date;
};

/** What the caller decides for one item before its canvases are built. */
export type FeedCanvasOptions = {
  /** Whether this item may draw a sticker. */
  stickerAllowed: boolean;
  /** The photo a canvas draws for a person, or null for the illustration: a URL in the app, a data URI on the server. */
  photoHrefFor: (person: PersonSummary) => string | null;
};

/** One canvas of an item, ready to draw. */
export type CanvasPage = {
  /** Unique in the item: 'title', or the office id. */
  key: string;
  /** The office the page is about; null on a title page and a prompt. */
  officeId: string | null;
  template: 'run_against' | 'poster' | 'deadline' | 'headline';
  model: RunAgainstModel | PosterModel | DeadlineModel | HeadlineModel;
  /** The alt text of this page. */
  alt: string;
};

/** The key of a title page and of a prompt, which are about no one office. */
const TITLE_KEY = 'title';
/** A sticker is allowed only this many items after the last one: one in any three consecutive items. */
const STICKER_GAP = 3;

/**
 * The photo the app draws for a person, or null for the illustration: the stored photo's URL while
 * the photo slot is on and the photo may fill it.
 */
export function eligiblePhotoUrl(person: PersonSummary): string | null {
  // Read when called, as a boolean, so both of the switch's branches stay in the code.
  const slot: { photoSlotEnabled: boolean } = CANVAS;
  const { photo } = person;
  return slot.photoSlotEnabled && photo !== null && isEligiblePhoto(photo) ? photo.url : null;
}

/** The run-against page of an office. */
function officePage(
  data: RunAgainstData,
  t: TFunction,
  ctx: CardContext,
  options: FeedCanvasOptions,
): CanvasPage {
  return {
    key: data.office.id,
    officeId: data.office.id,
    template: 'run_against',
    model: buildRunAgainstModel(data, t, ctx, options),
    alt: runAgainstAltText(data, t, ctx),
  };
}

/** An office as a page with no feed item of its own shows it: its featured holder, no last result. */
function bareOffice(office: OfficeSummary): RunAgainstData {
  return { office, featuredPerson: office.featuredOfficeholder, lastResult: null };
}

/** The office pages of a carousel, in order. A carousel page never draws a sticker (PC7A-17). */
function carouselPages(
  offices: readonly OfficeSummary[],
  t: TFunction,
  ctx: CardContext,
  options: FeedCanvasOptions,
): CanvasPage[] {
  const plain = { stickerAllowed: false, photoHrefFor: options.photoHrefFor };
  return offices.map((office) => officePage(bareOffice(office), t, ctx, plain));
}

/** A headline page about no one office: a title page or a prompt. */
function titlePage(model: HeadlineModel, alt: string): CanvasPage {
  return { key: TITLE_KEY, officeId: null, template: 'headline', model, alt };
}

/** A title page, then its offices; nothing when the title page cannot be built. */
function carousel(
  model: HeadlineModel | null,
  alt: string,
  offices: readonly OfficeSummary[],
  t: TFunction,
  ctx: CardContext,
  options: FeedCanvasOptions,
): CanvasPage[] {
  return model === null ? [] : [titlePage(model, alt), ...carouselPages(offices, t, ctx, options)];
}

/**
 * The canvases of a feed item, in page order. [] for a post, a repost, a shared record, the suggested
 * follows, an office share whose office is gone, an item whose builder has no canvas for its data, and any type
 * this build does not know.
 */
export function feedCardCanvases(
  item: FeedItem,
  t: TFunction,
  ctx: CardContext,
  options: FeedCanvasOptions,
): CanvasPage[] {
  switch (item.type) {
    case 'run_against':
      return [officePage(item, t, ctx, options)];
    case 'sleeper_win':
      return [
        {
          key: item.office.id,
          officeId: item.office.id,
          template: 'poster',
          model: buildSleeperModel(item, t, ctx),
          alt: sleeperWinAltText(item, t, ctx),
        },
      ];
    case 'results':
      return [
        {
          key: item.office.id,
          officeId: item.office.id,
          template: 'poster',
          model: buildResultsModel(item, t, ctx),
          alt: resultsAltText(item, t, ctx),
        },
      ];
    case 'deadline': {
      const model = buildDeadlineModel(item, t, ctx);
      // A deadline that can no longer be counted shows the office itself (PC7A-24).
      return model === null
        ? [
            officePage(bareOffice(item.office), t, ctx, {
              stickerAllowed: false,
              photoHrefFor: options.photoHrefFor,
            }),
          ]
        : [
            {
              key: item.office.id,
              officeId: item.office.id,
              template: 'deadline',
              model,
              alt: deadlineAltText(item, t, ctx),
            },
          ];
    }
    case 'new_filing': {
      const model = buildNewFilingModel(item, t, ctx);
      return model === null
        ? []
        : [
            {
              key: item.office.id,
              officeId: item.office.id,
              template: 'headline',
              model,
              alt: newFilingAltText(item, t, ctx),
            },
          ];
    }
    case 'issue_spotlight':
      return carousel(
        buildSpotlightTitleModel(item, t, ctx),
        issueSpotlightAltText(item, t, ctx),
        item.offices,
        t,
        ctx,
        options,
      );
    case 'paid_offices':
      return carousel(
        buildPaidTitleModel(item, t, ctx),
        paidOfficesAltText(item, t, ctx),
        item.offices,
        t,
        ctx,
        options,
      );
    case 'nationwide_story':
      return carousel(
        buildStoryModel(item, t, ctx),
        nationwideStoryAltText(item, t, ctx),
        item.offices,
        t,
        ctx,
        options,
      );
    case 'set_location':
      return [titlePage(buildSetLocationModel(t), setLocationAltText(null, t, ctx))];
    case 'confirm_districts':
      return [titlePage(buildConfirmDistrictsModel(t), confirmDistrictsAltText(null, t, ctx))];
    case 'office_share': {
      const office = item.post.sharedOffice;
      return office === null ? [] : [officePage(bareOffice(office), t, ctx, options)];
    }
    // A shared record has its own card (`shared-thing`).
    case 'share':
    case 'post':
    case 'repost':
    case 'suggested_follows':
      return [];
    default:
      // A type a newer server sends: no canvas, never a crash.
      return [];
  }
}

/** The office canvas an item may put a sticker on, or null: an office card, or a share of an office that still exists. */
function stickerData(item: FeedItem): RunAgainstData | null {
  if (item.type === 'run_against') {
    return item;
  }
  if (item.type === 'office_share' && item.post.sharedOffice !== null) {
    return bareOffice(item.post.sharedOffice);
  }
  return null;
}

/**
 * The ids of the items that may draw a sticker, so no three consecutive feed items hold more than
 * one. An item is a candidate when its canvas, allowed a sticker, would draw one; a candidate is
 * allowed when neither of the two items before it was. A page of a carousel is never a candidate.
 */
export function planStickers(
  items: readonly FeedItem[],
  t: TFunction,
  ctx: CardContext,
  photoHrefFor: FeedCanvasOptions['photoHrefFor'],
): ReadonlySet<string> {
  const allowed = new Set<string>();
  let last = -STICKER_GAP;
  items.forEach((item, index) => {
    const data = stickerData(item);
    if (data === null || index - last < STICKER_GAP) {
      return;
    }
    const model = buildRunAgainstModel(data, t, ctx, { stickerAllowed: true, photoHrefFor });
    if (stickerPlacement(model) !== null) {
      allowed.add(item.id);
      last = index;
    }
  });
  return allowed;
}
