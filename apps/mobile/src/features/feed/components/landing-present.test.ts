import { issueMatchLine, runAgainstAltText } from '@citizenrun/cards';
import type { RunAgainstModel } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import type { OfficeEntry } from '@/lib/view-models/common.types';

import { presentLandingCard } from './landing-present';

// The presenter's closing text is pure and lives in C-DeadlineLine's file. The parts that draw the
// line load modules only a page or a phone can, and this project has neither.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-11-15T17:00:00.000Z') };

const noop = (): void => undefined;

/** A sample entry as the landing view-model builds one: every action leads to sign-in. */
function entryOf(office: OfficeSummary): OfficeEntry {
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      runState: 'idle',
      runUnavailable: null,
      following: false,
      bookmarked: false,
      onRun: noop,
      onToggleFollow: noop,
      onToggleBookmark: noop,
    },
  };
}

// An invented county office with both scores and an exact district.
const COUNTY = fixtureOfficeSummary({
  ease: 71,
  easeConfidence: 'medium',
  impact: 48,
  impactMode: 'personal',
});

describe('presentLandingCard', () => {
  it('the reason is the landing sentence', () => {
    const { card } = presentLandingCard(entryOf(COUNTY), t, ctx, noop);
    expect(card.header.reason).toBe('An office you could run for');
    expect(card.header.reason).toBe(t('feed:landing.cardReason'));
  });

  it('the match line is the level label', () => {
    expect(COUNTY.level).toBe('county');
    expect(presentLandingCard(entryOf(COUNTY), t, ctx, noop).card.header.match).toBe(
      'County office',
    );
    // An office whose district is not exact: the office presenter alone words it for a signed-in
    // viewer, who has districts. A visitor has none.
    const approximate: OfficeSummary = {
      ...COUNTY,
      district: { ...COUNTY.district, geometryQuality: 'county_approx' },
    };
    expect(issueMatchLine(approximate, [], t)).toBe('May include you. Check your district.');
    expect(presentLandingCard(entryOf(approximate), t, ctx, noop).card.header.match).toBe(
      'County office',
    );
  });

  it('every level has its label', () => {
    const labels = (['local', 'county', 'state', 'federal', 'special'] as const).map(
      (level) => presentLandingCard(entryOf({ ...COUNTY, level }), t, ctx, noop).card.header.match,
    );
    expect(labels).toEqual([
      'Local office',
      'County office',
      'State office',
      'Federal office',
      'Special district',
    ]);
  });

  it('sources and meters open the office page', () => {
    const onOpenOffice = vi.fn();
    const { card } = presentLandingCard(entryOf(COUNTY), t, ctx, onOpenOffice);
    expect(COUNTY.ease).not.toBeNull();
    expect(COUNTY.impact).not.toBeNull();
    card.source.onPress();
    card.ease?.onPress();
    card.impact?.onPress();
    expect(onOpenOffice).toHaveBeenCalledTimes(3);
  });

  it('the card id is the landing id', () => {
    const { card } = presentLandingCard(entryOf(COUNTY), t, ctx, noop);
    expect(card.testID).toBe('landing.sample-card');
    expect(card.actions.testID).toBe('landing.sample-card-actions');
  });

  it('no sticker and no photo', () => {
    // An open seat is a status a feed card may print as a sticker.
    const open: OfficeSummary = { ...COUNTY, openSeat: 'vacant' };
    const model = presentLandingCard(entryOf(open), t, ctx, noop).page.model as RunAgainstModel;
    expect(model.top.sticker).toBeNull();
    expect(model.top.photoHref).toBeNull();
  });

  it('no menu', () => {
    expect(presentLandingCard(entryOf(COUNTY), t, ctx, noop).card.onOpenMenu).toBeNull();
  });

  it('the page is a run-against page', () => {
    const { page, card } = presentLandingCard(entryOf(COUNTY), t, ctx, noop);
    const alt = runAgainstAltText(
      { office: COUNTY, featuredPerson: null, lastResult: null },
      t,
      ctx,
    );
    expect(page.template).toBe('run_against');
    expect(page.key).toBe(COUNTY.id);
    expect(page.officeId).toBe(COUNTY.id);
    expect(page.alt).toBe(alt);
    expect(alt).toContain('County Treasurer');
    // The card's box says the same words, and the component draws the canvas.
    expect(card.altText).toBe(alt);
    expect('canvas' in card).toBe(false);
  });

  it('the card keeps the entry: its page, its key and its actions', () => {
    const onToggleFollow = vi.fn();
    const entry = entryOf(COUNTY);
    const { card } = presentLandingCard(
      { ...entry, actions: { ...entry.actions, onToggleFollow } },
      t,
      ctx,
      noop,
    );
    expect(card.href).toBe(`/office/${COUNTY.slug}`);
    expect(card.itemKey).toBe(`office:${COUNTY.id}`);
    expect(card.actions.following).toBe(false);
    expect(card.actions.bookmarked).toBe(false);
    card.actions.onToggleFollow();
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
  });
});
