import { BRAND } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX, RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { SHARE_FIXTURES } from '../__fixtures__/share.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import { buildRunAgainstModel } from './run-against.ts';
import type { RunAgainstData } from './run-against.ts';
import { buildShareModel, SHARE_LINK_MAX_CHARS } from './share.ts';
import type { ShareModel } from './share.ts';

// CARD-share-image: the model of the shared image.

beforeAll(() => {
  setStrictGlyphs(true);
});

const brand = { displayName: BRAND.displayName, slug: BRAND.slug };
const { known } = RUN_AGAINST_FIXTURES;
const SHORT_LINK = { host: 'x.test', path: '/office/abcdefgh' };

function shareOf(
  data: RunAgainstData,
  options: { photoDataUri?: string | null; link?: { host: string; path: string } } = {},
): ShareModel {
  return buildShareModel(data, t, FIXTURE_CTX, {
    photoDataUri: options.photoDataUri ?? null,
    link: options.link ?? SHORT_LINK,
    brand,
  });
}

describe('buildShareModel', () => {
  it('a 22-character link is printed', () => {
    expect(SHARE_LINK_MAX_CHARS).toBe(22);
    expect(shareOf(known, { link: SHORT_LINK }).link).toBe('x.test/office/abcdefgh');
    expect(Array.from('x.test/office/abcdefgh')).toHaveLength(22);
    expect(shareOf(SHARE_FIXTURES.shareShortLink.data, SHARE_FIXTURES.shareShortLink).link).toBe(
      'x.test/office/abcdefgh',
    );
  });

  it('a 23-character link is left off', () => {
    expect(shareOf(known, { link: { host: 'x.test', path: '/office/abcdefghi' } }).link).toBeNull();
    // The office's own link is longer than an image prints for almost every office.
    expect(shareOf(SHARE_FIXTURES.share.data, SHARE_FIXTURES.share).link).toBeNull();
  });

  it('the link is counted in code points', () => {
    const host = '\u{1D400}.test';
    const link = shareOf(known, { link: { host, path: '/office/abcdefgh' } }).link;
    expect(link).toBe(`${host}/office/abcdefgh`);
    expect(Array.from(link ?? '')).toHaveLength(22);
    expect(link).toHaveLength(23);
  });

  it('the link is counted as it is printed, with the name in its own casing', () => {
    // The casing changes no length here, and the printed link is the cased one.
    const path = '/o/x';
    const link = shareOf(known, { link: { host: `${BRAND.slug}.test`, path } }).link;
    const printed = `${BRAND.displayName}.test${path}`;
    expect(link).toBe(Array.from(printed).length <= SHARE_LINK_MAX_CHARS ? printed : null);
    // A path is never shortened to make a link fit.
    expect(
      shareOf(known, { link: { host: 'x.test', path: '/office/fixture-county-treasurer' } }).link,
    ).toBeNull();
  });

  it('sources are replaced', () => {
    const card = buildRunAgainstModel(known, t, FIXTURE_CTX, {
      stickerAllowed: true,
      photoHrefFor: () => null,
    });
    expect(card.sources.length).toBeGreaterThan(0);
    const share = shareOf(known);
    expect(share.canvas.sources).toEqual([]);
    // Everything above the sources is the card's own.
    expect(share.canvas).toEqual({ ...card, sources: [] });
  });

  it('the sticker is allowed', () => {
    const open: RunAgainstData = { ...known, office: { ...known.office, openSeat: 'vacant' } };
    expect(open.featuredPerson).not.toBeNull();
    expect(shareOf(open).canvas.top.sticker).toBe('Open seat');
    // An office with no status has none to draw.
    expect(shareOf(known).canvas.top.sticker).toBeNull();
  });

  it('the photo is the data URI given', () => {
    const photo = 'data:image/jpeg;base64,AAAA';
    expect(known.featuredPerson).not.toBeNull();
    expect(shareOf(known, { photoDataUri: photo }).canvas.top.photoHref).toBe(photo);
    expect(shareOf(known, { photoDataUri: null }).canvas.top.photoHref).toBeNull();
    // With no holder shown there is no one to picture.
    expect(
      shareOf(RUN_AGAINST_FIXTURES.noHolder, { photoDataUri: photo }).canvas.top.photoHref,
    ).toBeNull();
  });

  it('the caution sentence', () => {
    expect(shareOf(known).caution).toBe(t('cards:caution.shared'));
    expect(shareOf(known).caution).toBe('Check filing details with your election office.');
  });

  it('no caution about filing once the government has ended', () => {
    const ended: RunAgainstData = { ...known, office: { ...known.office, endedOn: '2026-06-30' } };
    expect(shareOf(ended).caution).toBe('');
  });

  it('pure', () => {
    expect(shareOf(known)).toEqual(shareOf(known));
    // The day comes from ctx.now alone: a later instant gives a smaller count.
    const later = { locale: 'en', now: new Date('2026-11-20T17:00:00.000Z') };
    const model = buildShareModel(known, t, later, { photoDataUri: null, link: SHORT_LINK, brand });
    expect(JSON.stringify(model.canvas.facts)).toContain('"7"');
    expect(JSON.stringify(shareOf(known).canvas.facts)).toContain('"12"');
  });
});
