import { buildLandingCardModel, landingCardSteps } from '@citizenrun/cards';
import { LANDING_HERO_CSS, signInPath, size } from '@citizenrun/shared';
import type { FieldMeta, OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { officeDetailFixture } from './__fixtures__/details.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import { landingHero } from './landing-hero.ts';

const APP = 'Fixture & App';
const CTX: PageContext = {
  t: pageTranslator(APP),
  appName: APP,
  origin: 'https://app.example.test',
  appStoreId: null,
};
const NOW = new Date('2026-11-15T12:00:00.000Z');
const OFFICE: OfficeSummary = {
  ...officeDetailFixture,
  title: 'County <Treasurer>',
  payKind: 'salary',
  payAnnualCents: 8_400_000,
  votesToWin: 11_900,
};

describe('landingHero', () => {
  it('writes the headline and the sentence about the featured office, escaped', () => {
    const html = landingHero(OFFICE, '/sign-in', CTX);
    expect(html.match(/<h1 /g)).toHaveLength(1);
    expect(html).toContain('<h1 class="os-landing__title">See the offices you could run for.</h1>');
    expect(html).toContain('<strong>$84,000</strong>');
    expect(html).toContain('<strong>11,900</strong>');
    expect(html).toContain('County &lt;Treasurer&gt;');
    expect(html).toContain('aria-label="Fixture &amp; App"');
    expect(html).not.toMatch(/<img|<script|style=/);
  });

  it('keeps the place of the card at the height the app draws it, for a short title and a long one', () => {
    const stepsOf = (title: string): number => {
      const model = buildLandingCardModel({ ...OFFICE, title }, CTX.t, { locale: 'en', now: NOW });
      const steps = landingCardSteps(model);
      expect(landingHero({ ...OFFICE, title }, '/sign-in', CTX, NOW)).toContain(
        `<div class="os-landing__card os-landing__card--${String(steps)}"></div>`,
      );
      return steps;
    };
    expect(stepsOf('Sheriff')).toBe(size.landing.card.closeMost);
    expect(stepsOf('Commissioner of the General Land Office and Public Records')).toBeLessThan(
      size.landing.card.closeMost,
    );
    for (let step = 1; step <= size.landing.card.closeMost; step += 1) {
      expect(LANDING_HERO_CSS).toContain(`.os-landing__card--${String(step)}{--closed:`);
    }
  });

  it('offers the ways in as links that work before the app starts', () => {
    const html = landingHero(OFFICE, '/sign-in', CTX);
    const links = [...html.matchAll(/<a [^>]*href="([^"]+)">([^<]+)<\/a>/g)];
    expect(links.map(([, href, label]) => [href, label])).toEqual([
      ['/sign-in', 'Sign in'],
      ['/sign-in', 'Sign up'],
      ['/explore', 'Explore'],
    ]);
  });

  it('both ways in come back to where the visitor was going', () => {
    const html = landingHero(OFFICE, signInPath('/messages?a="b'), CTX);
    expect(html.match(/href="\/sign-in\?next=%2Fmessages%3Fa%3D%22b"/g)).toHaveLength(2);
  });

  it('leads to the sources of the pay and the deadline only where both have one', () => {
    const proof: FieldMeta = {
      sourceUrl: 'https://example.test/budget',
      quote: 'The Treasurer is paid each year.',
      confidence: 'medium',
      checkedAt: '2026-11-09T12:00:00.000Z',
      ruleCitation: null,
      asOf: '2026-11-09',
      stale: false,
      secondSourceUrl: null,
      conflict: null,
    };
    const written = (filingDeadline: FieldMeta | undefined): string =>
      landingHero(
        {
          ...OFFICE,
          slug: 'xd-treasurer',
          fieldMeta: { payAnnualCents: proof, ...(filingDeadline && { filingDeadline }) },
        },
        '/sign-in',
        CTX,
      );
    const link =
      '<a href="/office/xd-treasurer">See\u00a0pay\u00a0and\u00a0deadline\u00a0sources</a>.';
    expect(written(proof)).toContain(link);
    for (const missing of [undefined, { ...proof, sourceUrl: null }]) {
      expect(written(missing)).toContain('os-landing__source');
      expect(written(missing)).not.toContain('sources');
    }
  });

  it('with no office it says what the product shows and leaves no room for a card', () => {
    const html = landingHero(null, '/sign-in', CTX);
    expect(html).toContain('class="os-landing os-landing--alone"');
    expect(html).not.toContain('os-landing__source');
    expect(html).not.toContain('<strong>');
  });
});
