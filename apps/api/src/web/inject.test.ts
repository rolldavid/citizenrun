import {
  listOwnerMark,
  OFFICE_USER_CONTENT_KEYS,
  PERSON_USER_CONTENT_KEYS,
  PUBLIC_HERO_CSS,
  notFoundPageMeta,
} from '@citizenrun/shared';
import type { PublicPageMeta } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  buildPublicPageData,
  publicPageResult,
  renderDataBlock,
  renderHeadTags,
  renderNotFoundHead,
  withViewer,
} from './inject.ts';
import { officeDetailFixture, personDetailFixture } from './public-pages/__fixtures__/details.ts';
import { pageTranslator } from './public-pages/context.ts';
import { PUBLIC_HERO_SUMMARY_ON } from './public-pages/summary.ts';

const META: PublicPageMeta = {
  title: 'County Clerk, Fixture County, ZZ | Fixture App',
  description: 'Fixture description with "quotes" & <tags>.',
  canonicalUrl: 'https://app.example.test/office/fixture-county-clerk',
  robots: 'index',
  ogType: 'website',
  image: {
    url: 'https://app.example.test/og/office/x.png?v=0123456789abcdef',
    width: 1200,
    height: 630,
    alt: 'Fixture alt.',
  },
  twitterCard: 'summary_large_image',
  appleItunesApp:
    'app-id=1234567890, app-argument=https://app.example.test/office/fixture-county-clerk',
  locale: 'en_US',
};

describe('the head and the data block', () => {
  it("head tags in the contract's order", () => {
    const lines = renderHeadTags(META, 'Fixture App', {
      preloadSrc: '/og/office/x.png?format=share&theme=light&v=0123456789abcdef',
      heroCss: false,
    }).split('\n');
    expect(lines).toEqual([
      '<title>County Clerk, Fixture County, ZZ | Fixture App</title>',
      '<meta name="description" content="Fixture description with &quot;quotes&quot; &amp; &lt;tags&gt;.">',
      '<link rel="canonical" href="https://app.example.test/office/fixture-county-clerk">',
      '<meta name="robots" content="index">',
      '<meta property="og:site_name" content="Fixture App">',
      '<meta property="og:type" content="website">',
      '<meta property="og:title" content="County Clerk, Fixture County, ZZ | Fixture App">',
      '<meta property="og:description" content="Fixture description with &quot;quotes&quot; &amp; &lt;tags&gt;.">',
      '<meta property="og:url" content="https://app.example.test/office/fixture-county-clerk">',
      '<meta property="og:locale" content="en_US">',
      '<meta property="og:image" content="https://app.example.test/og/office/x.png?v=0123456789abcdef">',
      '<meta property="og:image:width" content="1200">',
      '<meta property="og:image:height" content="630">',
      '<meta property="og:image:type" content="image/png">',
      '<meta property="og:image:alt" content="Fixture alt.">',
      '<meta name="twitter:image" content="https://app.example.test/og/office/x.png?v=0123456789abcdef">',
      '<meta name="twitter:image:alt" content="Fixture alt.">',
      '<meta name="twitter:card" content="summary_large_image">',
      '<meta name="twitter:title" content="County Clerk, Fixture County, ZZ | Fixture App">',
      '<meta name="twitter:description" content="Fixture description with &quot;quotes&quot; &amp; &lt;tags&gt;.">',
      '<meta name="apple-itunes-app" content="app-id=1234567890, app-argument=https://app.example.test/office/fixture-county-clerk">',
      '<link rel="preload" as="image" href="/og/office/x.png?format=share&amp;theme=light&amp;v=0123456789abcdef" fetchpriority="high">',
    ]);

    const plain = renderHeadTags(
      { ...META, image: null, twitterCard: 'summary', appleItunesApp: null },
      'Fixture App',
      { preloadSrc: null, heroCss: false },
    );
    const plainLines = plain.split('\n');
    expect(plainLines).toHaveLength(13);
    expect(plain).not.toContain('og:image');
    expect(plain).not.toContain('twitter:image');
    expect(plain).not.toContain('apple-itunes-app');
    expect(plain).not.toContain('preload');
    expect(plainLines).toContain('<meta name="twitter:card" content="summary">');
  });

  it('says in the head whether the request came with a session, once and nothing else', () => {
    const html = '<html><head><title>A</title></head><body>a page</body></html>';
    for (const viewer of ['account', 'visitor'] as const) {
      expect(withViewer(html, viewer)).toBe(
        html.replace(
          '</head>',
          `<meta id="os-viewer" name="os-viewer" content="${viewer}"></head>`,
        ),
      );
    }
  });

  it('an unsafe preload is left out', () => {
    const head = renderHeadTags(META, 'Fixture App', {
      preloadSrc: '//evil.example.test/x.png',
      heroCss: false,
    });
    expect(head).not.toContain('rel="preload"');
  });

  it('a WebP preload names its type and no other does', () => {
    const webp = renderHeadTags(META, 'Fixture App', {
      preloadSrc: '/og/office/x.webp?format=share&theme=light&v=0123456789abcdef',
      heroCss: false,
    });
    expect(webp.split('\n')).toContain(
      '<link rel="preload" as="image" href="/og/office/x.webp?format=share&amp;theme=light&amp;v=0123456789abcdef" type="image/webp" fetchpriority="high">',
    );
    const jpeg = renderHeadTags(META, 'Fixture App', {
      preloadSrc: '/m/u/x/1080.jpg?webp=no',
      heroCss: false,
    });
    expect(jpeg).toContain('rel="preload"');
    expect(jpeg).not.toContain('type="image/webp"');
  });

  it('a picture with a dark form is preloaded in the form of the scheme alone', () => {
    const src = (theme: string) =>
      `/og/office/x.webp?format=share&theme=${theme}&v=0123456789abcdef`;
    const lines = renderHeadTags(META, 'Fixture App', {
      preloadSrc: src('light'),
      preloadDarkSrc: src('dark'),
      heroCss: false,
    })
      .split('\n')
      .filter((each) => each.includes('rel="preload"'));
    expect(lines).toEqual([
      '<link rel="preload" as="image" href="/og/office/x.webp?format=share&amp;theme=light&amp;v=0123456789abcdef" type="image/webp" media="not all and (prefers-color-scheme: dark)" fetchpriority="high">',
      '<link rel="preload" as="image" href="/og/office/x.webp?format=share&amp;theme=dark&amp;v=0123456789abcdef" type="image/webp" media="(prefers-color-scheme: dark)" fetchpriority="high">',
    ]);
  });

  it('the hero stylesheet is written raw', () => {
    expect(PUBLIC_HERO_CSS).toContain('>');
    const head = renderHeadTags(META, 'Fixture App', { preloadSrc: null, heroCss: true });
    expect(head.endsWith(`<style>${PUBLIC_HERO_CSS}</style>`)).toBe(true);
    expect(renderHeadTags(META, 'Fixture App', { preloadSrc: null, heroCss: false })).not.toContain(
      '<style>',
    );
  });

  it('the visible summary is written by default and held back when switched off', () => {
    expect(PUBLIC_HERO_SUMMARY_ON).toBe(true);
    const hero = '<div id="os-hero" class="os-hero os-hero--office"><h1>County Clerk</h1></div>';
    const preloadSrc = '/og/office/x.png?format=share&theme=light&v=0123456789abcdef';
    const data = buildPublicPageData({
      route: 'office',
      slug: officeDetailFixture.slug,
      data: officeDetailFixture,
    });
    const parts = {
      meta: META,
      appName: 'Fixture App',
      hero,
      preloadSrc,
      data,
      noindexHeader: true,
    };
    const block = renderDataBlock(data);
    const withSummary = renderHeadTags(META, 'Fixture App', { preloadSrc, heroCss: true });
    const withoutSummary = renderHeadTags(META, 'Fixture App', {
      preloadSrc: null,
      heroCss: false,
    });

    const held = publicPageResult(parts, false);
    expect(held).toEqual({
      kind: 'page',
      head: withoutSummary,
      body: block,
      heroImage: false,
      noindexHeader: true,
    });
    if (held.kind !== 'page') {
      throw new Error('a page was built');
    }
    expect(held.head).toContain('<title>County Clerk, Fixture County, ZZ | Fixture App</title>');
    expect(held.head).toContain('<link rel="canonical" href="https://app.example.test/office/');
    expect(held.head).toContain('<meta property="og:image" content="');
    expect(held.head).not.toContain('<style>');
    expect(held.head).not.toContain('rel="preload"');
    expect(held.body).not.toContain('os-hero');

    const shown = publicPageResult(parts);
    expect(shown).toEqual({
      kind: 'page',
      head: withSummary,
      body: hero + block,
      heroImage: true,
      noindexHeader: true,
    });
    expect(publicPageResult({ ...parts, preloadSrc: null })).toMatchObject({ heroImage: false });
    // A person's first screen is no different: an app that starts beside the photo keeps it off the screen.
    expect(publicPageResult({ ...parts, heroCss: 'page' })).toMatchObject({ heroImage: true });
    expect(publicPageResult({ ...parts, heroCss: 'page', preloadSrc: null })).toMatchObject({
      heroImage: false,
    });
    expect(publicPageResult(parts, true)).toEqual(shown);
    expect(withSummary.endsWith(`<style>${PUBLIC_HERO_CSS}</style>`)).toBe(true);
    expect(withSummary).toContain('rel="preload"');
  });

  it('office data drops every user-content key', () => {
    for (const key of OFFICE_USER_CONTENT_KEYS) {
      expect(officeDetailFixture).toHaveProperty(key);
    }
    const office = buildPublicPageData({
      route: 'office',
      slug: officeDetailFixture.slug,
      data: officeDetailFixture,
    });
    expect(office.mode).toBe('placeholder');
    expect(office.params).toEqual({ slug: officeDetailFixture.slug });
    for (const key of OFFICE_USER_CONTENT_KEYS) {
      expect(office.data).not.toHaveProperty(key);
    }
    expect(JSON.stringify(office)).not.toContain('test_marker_handle');
    expect(JSON.stringify(office)).not.toContain('Marker Name');
    // How many say that they run, and nothing else of them (D-1201).
    expect(officeDetailFixture.declaredRunners).toHaveLength(1);
    expect(office.data).toHaveProperty('declaredRunnersCount', 1);
    for (const { id, user, declaredAt } of officeDetailFixture.declaredRunners) {
      for (const theirs of [id, user.id, declaredAt]) {
        expect(JSON.stringify(office)).not.toContain(theirs);
      }
    }
    const rest = Object.fromEntries(
      Object.entries(officeDetailFixture).filter(([key]) => key !== 'declaredRunners'),
    );
    expect(office.data).toEqual(rest);

    for (const key of PERSON_USER_CONTENT_KEYS) {
      expect(personDetailFixture[key]).not.toBeNull();
    }
    const person = buildPublicPageData({
      route: 'person',
      slug: personDetailFixture.slug,
      data: personDetailFixture,
      seat: null,
      place: null,
    });
    expect(person.mode).toBe('placeholder');
    for (const key of PERSON_USER_CONTENT_KEYS) {
      expect(person.data).not.toHaveProperty(key);
    }
    expect(JSON.stringify(person)).not.toContain('test_marker_handle');
  });

  it("Explore's data carries the first page of the list and the topics", () => {
    const page = { items: [], nextCursor: null };
    const issues = [{ id: 'rent-housing', name: 'Housing and rent', icon: 'rent', sort: 1 }];
    const visitors = { v: 1, route: 'explore', params: {}, mode: 'initial', data: page, issues };
    const source = { route: 'explore', data: page, issues } as const;
    expect(buildPublicPageData({ ...source, ownerId: null })).toEqual(visitors);
    // A person's own list says whose it is by a mark, never by the account.
    const ownerId = '0190a1b2-0000-7000-8000-000000000001';
    const own = buildPublicPageData({ ...source, ownerId });
    expect(own).toEqual({ ...visitors, owner: listOwnerMark(ownerId) });
    expect(JSON.stringify(own)).not.toContain(ownerId);
  });

  it('the not-found head is title and robots only', () => {
    const meta = notFoundPageMeta({
      t: pageTranslator('Fixture App'),
      origin: 'https://app.example.test',
    });
    expect(renderNotFoundHead(meta).split('\n')).toEqual([
      '<title>Page not found | Fixture App</title>',
      '<meta name="robots" content="noindex">',
    ]);
  });
});
