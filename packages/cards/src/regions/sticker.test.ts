import type { OfficeSummary, ResultView } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { G, Rect } from '@citizenrun/cards/primitives';
import {
  FEED_RUN_AGAINST_FIXTURES,
  FIXTURE_CTX,
  FIXTURE_FIVE_DAYS,
  FIXTURE_RESULT,
} from '../__fixtures__/office.fixtures.ts';
import type { FeedCanvasOptions } from '../feed.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { buildRunAgainstModel } from '../model/run-against.ts';
import type { RunAgainstData, RunAgainstModel } from '../model/run-against.ts';
import { layoutBigNumber } from './big-number.tsx';
import { layoutOfficeTop, STICKER_MAX_WIDTH, stickerWidth } from './office-top.tsx';
import { Sticker, stickerPlacement } from './sticker.tsx';
import { COLORS, deadlineOn, LABEL, t } from './testing/support.ts';
import { draw, linesOf, walk } from './testing/tree.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ALLOWED: FeedCanvasOptions = { stickerAllowed: true, photoHrefFor: () => null };

const IN_SLOT = FEED_RUN_AGAINST_FIXTURES.stickerInHolderSlot.data;

/** The model of a canvas whose item may draw a sticker. */
function allowed(data: RunAgainstData, options: FeedCanvasOptions = ALLOWED): RunAgainstModel {
  return buildRunAgainstModel(data, t, FIXTURE_CTX, options);
}

/** The fixture whose sticker stands in the holder slot, with some of its office replaced. */
function inSlotWith(office: Partial<OfficeSummary>): RunAgainstData {
  return { ...IN_SLOT, office: { ...IN_SLOT.office, ...office } };
}

/** The same office after an election won by `margin` of `total` votes. */
function wonBy(margin: number, total: number): RunAgainstData {
  const lastResult: ResultView = {
    ...FIXTURE_RESULT,
    totalVotes: total,
    winnerVotes: Math.ceil((total + margin) / 2),
    marginVotes: margin,
    contested: true,
  };
  return { ...IN_SLOT, lastResult };
}

function holderTopOf(model: RunAgainstModel): number {
  return layoutOfficeTop(model.top, layoutBigNumber(model.big).capTop).holderTop;
}

describe('stickerPlacement', () => {
  it('placed in the holder slot', () => {
    const model = allowed(IN_SLOT);
    expect(model.top.sticker).toBe('Nobody ran in 2023');
    const holderTop = holderTopOf(model);
    expect(holderTop).toBe(476);
    expect(stickerPlacement(model)).toEqual({
      x: 66,
      y: holderTop + 2,
      text: 'NOBODY RAN IN 2023',
    });
  });

  it('no status, no sticker', () => {
    // The same card where the feed's spacing allows no sticker: the model holds no text to place.
    const model = allowed(IN_SLOT, { stickerAllowed: false, photoHrefFor: () => null });
    expect(model.top.sticker).toBeNull();
    expect(stickerPlacement(model)).toBeNull();
  });

  it('the flag wins', () => {
    const model = allowed(inSlotWith({ filingDeadline: deadlineOn(FIXTURE_FIVE_DAYS) }));
    expect(model.top.sticker).toBe('Nobody ran in 2023');
    expect(model.facts[1]).toMatchObject({ flag: true });
    expect(stickerPlacement(model)).toBeNull();
    // Eight days out there is no flag, and the sticker returns.
    const eight = allowed(inSlotWith({ filingDeadline: deadlineOn('2026-11-23') }));
    expect(eight.facts[1]).toMatchObject({ flag: false });
    expect(stickerPlacement(eight)).not.toBeNull();
  });

  it('no sticker on a photo', () => {
    const model = allowed(IN_SLOT, {
      stickerAllowed: true,
      photoHrefFor: () => 'data:image/jpeg;base64,AAAA',
    });
    expect(model.top.sticker).toBe('Nobody ran in 2023');
    expect(model.top.photoHref).toBe('data:image/jpeg;base64,AAAA');
    expect(stickerPlacement(model)).toBeNull();
  });

  it('no sticker under a four-line title', () => {
    const { title } = FEED_RUN_AGAINST_FIXTURES.payUnknownFourLineTitle.data.office;
    const model = allowed(inSlotWith({ title }));
    expect(model.top.sticker).toBe('Nobody ran in 2023');
    expect(model.top.holder).not.toBeNull();
    expect(layoutOfficeTop(model.top, layoutBigNumber(model.big).capTop).title.lines).toHaveLength(
      4,
    );
    expect(stickerPlacement(model)).toBeNull();
  });

  it('no sticker without a holder block', () => {
    const model = allowed({ ...IN_SLOT, featuredPerson: null });
    expect(model.top.sticker).toBe('Nobody ran in 2023');
    expect(model.top.holder).toBeNull();
    expect(stickerPlacement(model)).toBeNull();
  });

  it('over 18 characters is not drawn', () => {
    // 12,345 of 300,000 votes is under the sleeper ratio, and its status is 19 characters.
    const long = allowed(wonBy(12345, 300000));
    expect(long.top.sticker).toBe('Won by 12,345 votes');
    expect(stickerPlacement(long)).toBeNull();
    // One character fewer is drawn.
    const fits = allowed(wonBy(9999, 300000));
    expect(fits.top.sticker).toBe('Won by 9,999 votes');
    expect(stickerPlacement(fits)).toEqual({ x: 66, y: 478, text: 'WON BY 9,999 VOTES' });
  });

  it('wider than the holder column is not drawn', () => {
    const model = allowed(IN_SLOT);
    const wide = 'W'.repeat(18);
    expect(stickerWidth(wide)).toBeGreaterThan(STICKER_MAX_WIDTH);
    expect(stickerPlacement({ ...model, top: { ...model.top, sticker: wide } })).toBeNull();
    // The widest catalog status of 18 characters keeps to the column.
    expect(stickerWidth('WON BY 9,999 VOTES')).toBeLessThanOrEqual(STICKER_MAX_WIDTH);
    expect(stickerWidth('NOBODY RAN IN 2023')).toBeLessThanOrEqual(STICKER_MAX_WIDTH);
  });

  it('clear of the number', () => {
    // A two-line title over a one-line place: the pill's clear line, 55 under the holder top,
    // keeps its 40 units over the figure tile.
    const short = allowed(IN_SLOT);
    const capTop = layoutBigNumber(short.big).capTop;
    expect(capTop).toBe(620);
    expect(holderTopOf(short)).toBe(476);
    expect(476 + 55 + 40).toBeLessThanOrEqual(capTop);
    expect(stickerPlacement(short)).not.toBeNull();

    // A three-line title over a two-line place pushes the holder block down until it does not.
    const { title, jurisdiction } = FEED_RUN_AGAINST_FIXTURES.holderGivesWay.data.office;
    const tall = allowed(inSlotWith({ title, jurisdiction }));
    const layout = layoutOfficeTop(tall.top, layoutBigNumber(tall.big).capTop);
    expect(layout.title.lines).toHaveLength(3);
    expect(layout.place.lines).toHaveLength(2);
    expect(layout.holderTop).toBe(533.7);
    expect(533.7 + 55 + 40).toBeGreaterThan(layoutBigNumber(tall.big).capTop);
    expect(tall.top.sticker).toBe('Nobody ran in 2023');
    expect(stickerPlacement(tall)).toBeNull();
    // The block then falls back to the holder's name, which still clears the tile.
    expect(layout.holder.line1).toEqual({ text: 'Carol Wynn', baseline: 569.7 });
    expect(layout.holder.line2).toBeNull();
  });
});

describe('Sticker', () => {
  it('never tilted', () => {
    const drawn = draw(Sticker({ text: 'OPEN SEAT', x: 66, y: 500, colors: COLORS }));
    const all = walk(drawn);
    expect(all).toHaveLength(2);
    const [pill, label] = all;
    expect(pill?.type).toBe(Rect);
    // One coral pill round its label, with no outline.
    expect(pill?.props).toEqual({
      x: 66,
      y: 500,
      width: Math.round(stickerWidth('OPEN SEAT') * 10) / 10,
      height: 64,
      fill: 'c-highlight',
      rx: 32,
    });
    expect(pill?.props.stroke).toBeUndefined();
    expect(linesOf(drawn)).toHaveLength(1);
    expect(label?.text).toBe('OPEN SEAT');
    expect(label?.props).toEqual({
      x: 88,
      y: 546,
      ...LABEL,
      fontSize: 40,
      fill: 'c-on-highlight',
    });
    // Level: no group, and no element carries a transform.
    expect(all.filter((node) => node.type === G)).toEqual([]);
    expect(all.filter((node) => node.props.transform !== undefined)).toEqual([]);
  });
});
