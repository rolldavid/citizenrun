import type { OfficeDetailPublic, PublicPageData } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { linksFake } from '@/test/platform/links';

import {
  publicPageDataRoute,
  resetPublicPageDataForTests,
  takePublicPageData,
} from './public-page-data';

// The hand-over compares only the route and the params, so the office body is a stand-in.
const OFFICE_BODY = { slug: 'wren-county-clerk' } as unknown as OfficeDetailPublic;

const LANDING: PublicPageData = {
  v: 1,
  route: 'landing',
  params: {},
  mode: 'initial',
  data: { offices: [fixtureOfficeSummary()] },
};

const OFFICE: PublicPageData = {
  v: 1,
  route: 'office',
  params: { slug: 'wren-county-clerk' },
  mode: 'placeholder',
  data: OFFICE_BODY,
};

const POST: PublicPageData = {
  v: 1,
  route: 'post',
  params: { id: 'x' },
  mode: 'initial',
  data: fixturePost(),
};

beforeEach(() => {
  resetPublicPageDataForTests();
  linksFake.reset();
});

describe('public page data', () => {
  it('landing data is kept for the page load', () => {
    linksFake.scriptPublicPageData(LANDING);
    expect(takePublicPageData('landing', {})).toBe(LANDING);
    expect(takePublicPageData('landing', {})).toBe(LANDING);
    expect(takePublicPageData('landing', {})).toBe(LANDING);
    expect(publicPageDataRoute()).toBe('landing');
  });

  it('page data is handed out once', () => {
    linksFake.scriptPublicPageData(OFFICE);
    expect(takePublicPageData('office', { slug: 'wren-county-clerk' })).toBe(OFFICE);
    expect(takePublicPageData('office', { slug: 'wren-county-clerk' })).toBeNull();
  });

  it('the route and params must match', () => {
    linksFake.scriptPublicPageData(OFFICE);
    expect(takePublicPageData('office', { slug: 'other' })).toBeNull();
    expect(takePublicPageData('person', { slug: 'wren-county-clerk' })).toBeNull();
    expect(takePublicPageData('landing', {})).toBeNull();
    expect(takePublicPageData('office', { slug: 'wren-county-clerk' })).toBe(OFFICE);
  });

  it('the page is read once', () => {
    linksFake.scriptPublicPageData(OFFICE);
    expect(publicPageDataRoute()).toBe('office');
    linksFake.scriptPublicPageData(POST);
    expect(takePublicPageData('post', { id: 'x' })).toBeNull();
    expect(publicPageDataRoute()).toBe('office');
  });

  it('the route survives the hand-out', () => {
    linksFake.scriptPublicPageData(OFFICE);
    expect(takePublicPageData('office', { slug: 'wren-county-clerk' })).toBe(OFFICE);
    expect(publicPageDataRoute()).toBe('office');
  });

  it('no page data', () => {
    expect(publicPageDataRoute()).toBeNull();
    expect(takePublicPageData('landing', {})).toBeNull();
    expect(takePublicPageData('office', { slug: 'wren-county-clerk' })).toBeNull();
    expect(takePublicPageData('post', { id: 'x' })).toBeNull();
    // the answer of the first read stands for the whole page load
    linksFake.scriptPublicPageData(LANDING);
    expect(takePublicPageData('landing', {})).toBeNull();
  });

  it('the reset seam forgets the page load', () => {
    linksFake.scriptPublicPageData(POST);
    expect(takePublicPageData('post', { id: 'x' })).toBe(POST);
    resetPublicPageDataForTests();
    expect(takePublicPageData('post', { id: 'x' })).toBe(POST);
  });
});
