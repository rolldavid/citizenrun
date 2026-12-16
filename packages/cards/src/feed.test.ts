import { CARD_TYPES, ITEM_KEY_PATTERN } from '@citizenrun/shared';
import type { FeedItem, OfficeSummary, PersonSummary, ResultView } from '@citizenrun/shared';
import { createElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FEED_ITEM_FIXTURES } from './__fixtures__/feed-items.fixtures.ts';
import { FIXTURE_CTX, FIXTURE_RESULT } from './__fixtures__/office.fixtures.ts';
import { CANVAS } from './canvas.ts';
import type * as CanvasModule from './canvas.ts';
import { eligiblePhotoUrl, feedCardCanvases, planStickers } from './feed.ts';
import type { CanvasPage, FeedCanvasOptions } from './feed.ts';
import { setStrictGlyphs } from './layout-text.ts';
import { altText as deadlineAltText } from './model/deadline.ts';
import { buildSetLocationModel } from './model/set-location.ts';
import { altText as newFilingAltText } from './model/new-filing.ts';
import {
  isDeadlineModel,
  isHeadlineModel,
  isPosterModel,
  isRunAgainstModel,
} from './model/page-model.ts';
import type { PageModel } from './model/page-model.ts';
import { altText as resultsAltText } from './model/results.ts';
import { altText as runAgainstAltText, buildRunAgainstModel } from './model/run-against.ts';
import type { RunAgainstModel } from './model/run-against.ts';
import { altText as sleeperWinAltText } from './model/sleeper-win.ts';
import { stickerPlacement } from './regions/sticker.tsx';
import { COLORS, t } from './regions/testing/support.ts';
import { draw } from './regions/testing/tree.ts';
import { CardCanvas } from './templates/card-canvas.tsx';

// CARD-feed-canvases: the pages of every kind of feed item, the spacing of stickers, and the photo
// the app may draw. No case depends on the photo slot's shipped value.

beforeAll(() => {
  setStrictGlyphs(true);
});

const F = FEED_ITEM_FIXTURES;
const ctx = FIXTURE_CTX;
const noPhoto: FeedCanvasOptions['photoHrefFor'] = () => null;
/** A sticker allowed and no photo: what the feed passes for an item `planStickers` let through. */
const ALLOWED: FeedCanvasOptions = { stickerAllowed: true, photoHrefFor: noPhoto };

function pagesOf(item: FeedItem, options: FeedCanvasOptions = ALLOWED): CanvasPage[] {
  return feedCardCanvases(item, t, ctx, options);
}

/** A fixture item, narrowed to the card type it is of. */
function itemOf<T extends FeedItem['type']>(
  name: keyof typeof FEED_ITEM_FIXTURES,
  type: T,
): Extract<FeedItem, { type: T }> {
  const item = F[name];
  if (item.type !== type) {
    throw new Error(`${name} is not a ${type} item`);
  }
  return item as Extract<FeedItem, { type: T }>;
}

/** The model of a page that must be a run-against page. */
function officeModel(page: CanvasPage | undefined): RunAgainstModel {
  if (page === undefined || page.template !== 'run_against' || !isRunAgainstModel(page.model)) {
    throw new Error('Expected a run-against page.');
  }
  return page.model;
}

const GUARDS: Readonly<Record<CanvasPage['template'], (model: PageModel) => boolean>> = {
  run_against: isRunAgainstModel,
  poster: isPosterModel,
  deadline: isDeadlineModel,
  headline: isHeadlineModel,
};

/** What a canvas root holds besides its ground. */
function drawnOver(page: CanvasPage): number {
  const [root] = draw(createElement(CardCanvas, { page, colors: COLORS, width: 540 }));
  if (root === undefined) {
    throw new Error('The canvas drew nothing.');
  }
  return root.children.length - 1;
}

/** Offices that each have a status to show: the seat is vacant. */
function vacant(offices: readonly OfficeSummary[]): OfficeSummary[] {
  return offices.map((office) => ({ ...office, openSeat: 'vacant' as const }));
}

describe('the fixture items', () => {
  it('hold one item per card type, each under a well-formed key and id', () => {
    for (const type of CARD_TYPES) {
      expect(F[type].type, type).toBe(type);
    }
    const items = Object.values(F);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    for (const item of items) {
      expect(item.key, item.id).toMatch(ITEM_KEY_PATTERN);
      expect(item.id).toBe(`${item.snapshotId}:${String(item.position)}`);
      // The label key is one of the feed catalog's, so it translates to something else than itself.
      const params = Object.fromEntries(
        Object.entries(item.reason.params).flatMap(([name, value]) =>
          value === null ? [] : [[name, value]],
        ),
      );
      expect(t(item.reason.labelKey, params)).not.toBe(item.reason.labelKey);
    }
  });
});

describe('feedCardCanvases', () => {
  it('an office card has one run-against page', () => {
    const item = itemOf('run_against', 'run_against');
    const pages = pagesOf(item);
    expect(pages).toHaveLength(1);
    const [page] = pages;
    expect(page).toMatchObject({
      key: item.office.id,
      officeId: item.office.id,
      template: 'run_against',
    });
    const data = {
      office: item.office,
      featuredPerson: item.featuredPerson,
      lastResult: item.lastResult,
    };
    expect(page?.alt).toBe(runAgainstAltText(data, t, ctx));
    expect(page?.alt).toContain('Nobody ran in 2023.');
    expect(page?.model).toEqual(buildRunAgainstModel(data, t, ctx, ALLOWED));
    // The item's own result gives the card its status, and the caller's word lets it show.
    expect(officeModel(page).top.sticker).toBe('Nobody ran in 2023');
    expect(
      officeModel(pagesOf(item, { stickerAllowed: false, photoHrefFor: noPhoto })[0]).top.sticker,
    ).toBeNull();
  });

  it('posters and deadlines', () => {
    const sleeper = itemOf('sleeper_win', 'sleeper_win');
    const results = itemOf('results', 'results');
    for (const [item, alt] of [
      [sleeper, sleeperWinAltText(sleeper, t, ctx)],
      [results, resultsAltText(results, t, ctx)],
    ] as const) {
      const pages = pagesOf(item);
      expect(pages, item.type).toHaveLength(1);
      expect(pages[0], item.type).toMatchObject({
        key: item.office.id,
        officeId: item.office.id,
        template: 'poster',
        alt,
      });
      expect(isPosterModel(pages[0]?.model ?? buildSetLocationModel(t)), item.type).toBe(true);
    }

    const deadline = itemOf('deadline', 'deadline');
    const [counted, ...rest] = pagesOf(deadline);
    expect(rest).toEqual([]);
    expect(counted).toMatchObject({
      key: deadline.office.id,
      officeId: deadline.office.id,
      template: 'deadline',
      alt: deadlineAltText(deadline, t, ctx),
    });
    expect(counted?.model).toMatchObject({ days: 12 });

    // A deadline that passed yesterday cannot be counted: the item shows the office itself, with no
    // sticker even where the office has a status and the caller allows one.
    const past = itemOf('deadlinePast', 'deadline');
    const open: FeedItem = { ...past, office: { ...past.office, openSeat: 'vacant' } };
    const pastPages = pagesOf(open);
    expect(pastPages).toHaveLength(1);
    expect(pastPages[0]).toMatchObject({
      key: past.office.id,
      officeId: past.office.id,
      template: 'run_against',
    });
    const model = officeModel(pastPages[0]);
    expect(model.top.sticker).toBeNull();
    expect(model.top.holder?.line1).toBe('Open seat');
    expect(pastPages[0]?.alt).toContain('Filing is closed.');
  });

  it('a carousel is a title page then its offices', () => {
    const photoHrefFor = (person: PersonSummary): string =>
      `https://media.fixture.test/${person.id}.jpg`;
    const carousels = [
      itemOf('issue_spotlight', 'issue_spotlight'),
      itemOf('paid_offices', 'paid_offices'),
      itemOf('nationwide_story', 'nationwide_story'),
    ];
    expect(carousels.map((item) => item.offices.length)).toEqual([5, 4, 3]);
    for (const item of carousels) {
      // Every office has a status, and the caller allows a sticker: a carousel page still has none.
      const withStatus: FeedItem = { ...item, offices: vacant(item.offices) };
      const pages = pagesOf(withStatus, { stickerAllowed: true, photoHrefFor });
      expect(pages, item.type).toHaveLength(item.offices.length + 1);
      const [title, ...offices] = pages;
      expect(title, item.type).toMatchObject({
        key: 'title',
        officeId: null,
        template: 'headline',
      });
      expect(isHeadlineModel(title?.model ?? buildRunAgainstModel(F_DATA, t, ctx, ALLOWED))).toBe(
        true,
      );
      expect(offices.map((page) => page.officeId)).toEqual(item.offices.map((office) => office.id));
      expect(offices.map((page) => page.key)).toEqual(item.offices.map((office) => office.id));
      offices.forEach((page, index) => {
        const office = item.offices[index];
        const model = officeModel(page);
        expect(model.top.sticker, item.type).toBeNull();
        // The page is the office with its featured holder and no last result, and takes the caller's photo.
        expect(model.top.holder?.line1, item.type).toBe('Open seat');
        expect(model.top.photoHref, item.type).toBe(
          office?.featuredOfficeholder == null
            ? null
            : `https://media.fixture.test/${office.featuredOfficeholder.id}.jpg`,
        );
      });
    }
    const spotlight = pagesOf(carousels[0] ?? F.issue_spotlight);
    expect(spotlight).toHaveLength(6);
    expect(spotlight[0]?.alt).toBe(
      '5 offices that can move Data centers. They are in your districts.',
    );
    expect(spotlight[1]?.alt.startsWith('County Commissioner, District 2, ')).toBe(true);
    expect(pagesOf(F.nationwide_story)[0]?.model).toMatchObject({
      top: { kind: 'statement', steps: 'headlineStory' },
      bottom: { kind: 'facts' },
    });
  });

  it('prompts and new filings', () => {
    for (const [name, alt] of [
      ['set_location', 'Set your location to see the offices on your own ballot.'],
      ['confirm_districts', 'District lines changed near you. Confirm your location.'],
    ] as const) {
      const pages = pagesOf(F[name]);
      expect(pages, name).toHaveLength(1);
      expect(pages[0], name).toMatchObject({
        key: 'title',
        officeId: null,
        template: 'headline',
        alt,
      });
      expect(pages[0]?.model, name).toMatchObject({ middle: { kind: 'location' } });
    }

    const filing = itemOf('new_filing', 'new_filing');
    const pages = pagesOf(filing);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({
      key: filing.office.id,
      officeId: filing.office.id,
      template: 'headline',
      alt: newFilingAltText(filing, t, ctx),
    });
    expect(pages[0]?.model).toMatchObject({ middle: { kind: 'person', tag: 'Filed' } });
    // A candidacy that is no filing has no canvas.
    expect(pagesOf({ ...filing, candidacy: { ...filing.candidacy, status: 'withdrawn' } })).toEqual(
      [],
    );
  });

  it('office shares', () => {
    const share = itemOf('office_share', 'office_share');
    const office = share.post.sharedOffice;
    if (office === null) {
      throw new Error('The fixture share has its office.');
    }
    const pages = pagesOf(share);
    expect(pages).toHaveLength(1);
    const data = { office, featuredPerson: office.featuredOfficeholder, lastResult: null };
    expect(pages[0]).toEqual({
      key: office.id,
      officeId: office.id,
      template: 'run_against',
      model: buildRunAgainstModel(data, t, ctx, ALLOWED),
      alt: runAgainstAltText(data, t, ctx),
    });
    // A share may draw a sticker: the caller's word reaches its canvas.
    const open = {
      ...share,
      post: { ...share.post, sharedOffice: { ...office, openSeat: 'vacant' as const } },
    };
    expect(officeModel(pagesOf(open)[0]).top.sticker).toBe('Open seat');
    expect(pagesOf(F.officeShareGone)).toEqual([]);
  });

  it('no canvas', () => {
    for (const name of [
      'post',
      'repost',
      'suggested_follows',
      'unknownType',
      'spotlightUnknownIssue',
    ] as const) {
      expect(pagesOf(F[name]), name).toEqual([]);
    }
    // A story for an office type this build does not know has no page either.
    const story = itemOf('nationwide_story', 'nationwide_story');
    expect(
      pagesOf({ ...story, officeType: { ...story.officeType, id: 'fixture-office-type' } }),
    ).toEqual([]);
  });

  it('every card type has a page or a reason', () => {
    const none: readonly FeedItem['type'][] = ['post', 'repost', 'suggested_follows'];
    for (const type of CARD_TYPES) {
      const pages = pagesOf(F[type]);
      if (none.includes(type)) {
        expect(pages, type).toEqual([]);
      } else {
        expect(pages.length, type).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('every page draws', () => {
    let drawn = 0;
    for (const [name, item] of Object.entries(F)) {
      const pages = pagesOf(item);
      expect(new Set(pages.map((page) => page.key)).size, name).toBe(pages.length);
      for (const page of pages) {
        expect(GUARDS[page.template](page.model), `${name} ${page.key}`).toBe(true);
        expect(drawnOver(page), `${name} ${page.key}`).toBeGreaterThan(0);
        expect(page.alt.trim(), `${name} ${page.key}`).not.toBe('');
        drawn += 1;
      }
    }
    // 1 + 1 + 1 + 6 + 1 + 1 + 5 + 1 + 4 + 1 + 1 for the fourteen types, and 1 for the past deadline.
    expect(drawn).toBe(24);
    // A page whose model is not its template's draws the paper alone.
    const [prompt] = pagesOf(F.set_location);
    if (prompt === undefined) {
      throw new Error('The prompt has a page.');
    }
    for (const template of ['run_against', 'poster', 'deadline'] as const) {
      expect(drawnOver({ ...prompt, template }), template).toBe(0);
    }
    const [officePage] = pagesOf(F.run_against);
    if (officePage === undefined) {
      throw new Error('The office card has a page.');
    }
    expect(drawnOver({ ...officePage, template: 'headline' })).toBe(0);
  });
});

/** The data of the fixture office card. */
const F_DATA = (() => {
  const item = itemOf('run_against', 'run_against');
  return { office: item.office, featuredPerson: item.featuredPerson, lastResult: item.lastResult };
})();

describe('eligiblePhotoUrl', () => {
  const holder = F_DATA.office.featuredOfficeholder;
  if (holder === null) {
    throw new Error('The fixture office has a holder.');
  }
  const photoOf = (width: number | null, height: number | null): PersonSummary['photo'] => ({
    kind: 'image',
    key: 'people/fixture-person-1.jpg',
    url: 'https://media.fixture.test/people/fixture-person-1.jpg',
    width,
    height,
    blurhash: null,
    thumb: null,
    poster: null,
    durationMs: null,
  });
  const eligible: PersonSummary = { ...holder, photo: photoOf(320, 400) };

  it('eligiblePhotoUrl follows the slot', async () => {
    const withSlot = async (value: boolean): Promise<typeof eligiblePhotoUrl> => {
      vi.resetModules();
      vi.doMock('./canvas.ts', async (importOriginal) => {
        const original = await importOriginal<typeof CanvasModule>();
        return { ...original, CANVAS: { ...original.CANVAS, photoSlotEnabled: value } };
      });
      const mocked = await import('./feed.ts');
      vi.doUnmock('./canvas.ts');
      return mocked.eligiblePhotoUrl;
    };

    const off = await withSlot(false);
    expect(off(eligible)).toBeNull();

    const on = await withSlot(true);
    expect(on(eligible)).toBe('https://media.fixture.test/people/fixture-person-1.jpg');
    // Too narrow, square, of no known size, and no photo at all.
    expect(on({ ...holder, photo: photoOf(300, 375) })).toBeNull();
    expect(on({ ...holder, photo: photoOf(400, 400) })).toBeNull();
    expect(on({ ...holder, photo: photoOf(null, null) })).toBeNull();
    expect(on({ ...holder, photo: null })).toBeNull();
    vi.resetModules();

    // The shipped function follows the shipped switch, whichever way it is set.
    const slot: { photoSlotEnabled: boolean } = CANVAS;
    expect(eligiblePhotoUrl(eligible)).toBe(
      slot.photoSlotEnabled ? 'https://media.fixture.test/people/fixture-person-1.jpg' : null,
    );
    expect(eligiblePhotoUrl({ ...holder, photo: null })).toBeNull();
  });
});

describe('planStickers', () => {
  const base = itemOf('run_against', 'run_against');
  /** An office card at a position of the list, with a status its canvas can draw. */
  const withStatus = (position: number, lastResult: ResultView = FIXTURE_RESULT): FeedItem => ({
    ...base,
    id: `${base.snapshotId}:${String(position)}`,
    position,
    lastResult,
  });
  const idsOf = (items: readonly FeedItem[]): string[] => [...planStickers(items, t, ctx, noPhoto)];

  it('planStickers spaces stickers', () => {
    const six = [0, 1, 2, 3, 4, 5].map((position) => withStatus(position));
    for (const item of six) {
      // Each of the six is a candidate on its own.
      expect(idsOf([item])).toEqual([item.id]);
    }
    expect(idsOf(six)).toEqual([six[0]?.id, six[3]?.id]);
    // No three consecutive items hold more than one allowed sticker.
    const allowed = planStickers(six, t, ctx, noPhoto);
    for (let start = 0; start + 3 <= six.length; start += 1) {
      const held = six.slice(start, start + 3).filter((item) => allowed.has(item.id));
      expect(held.length, String(start)).toBeLessThanOrEqual(1);
    }

    // A carousel between them is never a candidate, and still counts as an item of the list.
    const carousel: FeedItem = {
      ...itemOf('issue_spotlight', 'issue_spotlight'),
      offices: vacant(itemOf('issue_spotlight', 'issue_spotlight').offices),
    };
    const mixed = [withStatus(0), carousel, withStatus(2), withStatus(3)];
    expect(idsOf(mixed)).toEqual([mixed[0]?.id, mixed[3]?.id]);
    expect(idsOf([carousel])).toEqual([]);

    // A status too long for a sticker is no candidate, so the item after it may be allowed.
    const tooLong = withStatus(0, {
      ...FIXTURE_RESULT,
      id: 'fixture-result-9',
      totalVotes: 400000,
      winnerVotes: 206172,
      marginVotes: 12345,
      contested: true,
    });
    const tooLongModel = officeModel(pagesOf(tooLong)[0]);
    expect(tooLongModel.top.sticker).toBe('Won by 12,345 votes');
    expect(stickerPlacement(tooLongModel)).toBeNull();
    expect(idsOf([tooLong])).toEqual([]);
    expect(idsOf([tooLong, withStatus(1)])).toEqual([`${base.snapshotId}:1`]);
  });

  it('an office share with a status is a candidate, and one whose office is gone is not', () => {
    const share = itemOf('office_share', 'office_share');
    const office = share.post.sharedOffice;
    if (office === null) {
      throw new Error('The fixture share has its office.');
    }
    // The shared fixture office has a holder and no open seat: no status, so no candidate.
    expect(idsOf([share])).toEqual([]);
    const open: FeedItem = {
      ...share,
      post: {
        ...share.post,
        sharedOffice: {
          ...office,
          openSeat: 'vacant',
          filingDeadline: { date: '2026-12-15', time: null, timezone: 'America/Los_Angeles' },
        },
      },
    };
    expect(idsOf([open])).toEqual([open.id]);
    expect(idsOf([F.officeShareGone])).toEqual([]);
    // Posts, prompts and posters are never candidates.
    expect(idsOf([F.post, F.set_location, F.sleeper_win, F.deadline, F.unknownType])).toEqual([]);
  });

  it('a photo on the canvas leaves no room for a sticker', () => {
    const item = withStatus(0);
    expect(planStickers([item], t, ctx, () => 'https://media.fixture.test/p.jpg').size).toBe(0);
  });
});
