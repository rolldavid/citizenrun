import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_OFFICE } from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { officeWith, t } from '../regions/testing/support.ts';
import {
  carouselHeaderLine,
  carouselScopeLine,
  issueMatchLine,
  titlePageActionLabel,
} from './header.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

describe('issueMatchLine', () => {
  it('issue match line', () => {
    // Two matches, in the office's order, not the viewer's.
    expect(issueMatchLine(FIXTURE_OFFICE, ['public-money', 'property-taxes'], t)).toBe(
      'Matches Property taxes and Public money',
    );
    expect(issueMatchLine(FIXTURE_OFFICE, ['property-taxes', 'housing'], t)).toBe(
      'Matches Property taxes',
    );
    expect(issueMatchLine(FIXTURE_OFFICE, ['housing'], t)).toBe('County office');
    expect(issueMatchLine(FIXTURE_OFFICE, [], t)).toBe('County office');
    // Nobody signed in.
    expect(issueMatchLine(FIXTURE_OFFICE, null, t)).toBe('County office');

    const approx = officeWith({
      district: { ...FIXTURE_OFFICE.district, geometryQuality: 'county_approx' },
    });
    expect(issueMatchLine(approx, ['property-taxes'], t)).toBe(
      'May include you. Check your district.',
    );
  });

  it('names two issues at most and no issue this build does not know', () => {
    const three = officeWith({
      issues: [
        { issueId: 'fixture-issue', relevance: 3 },
        { issueId: 'property-taxes', relevance: 3 },
        { issueId: 'public-money', relevance: 2 },
        { issueId: 'housing', relevance: 1 },
      ],
    });
    expect(
      issueMatchLine(three, ['housing', 'public-money', 'property-taxes', 'fixture-issue'], t),
    ).toBe('Matches Property taxes and Public money');
  });
});

describe('carouselHeaderLine', () => {
  it('the title page says only its position', () => {
    expect(carouselHeaderLine(null, ['property-taxes'], 1, 6, t)).toBe('1 of 6');
    expect(carouselHeaderLine(null, null, 1, 4, t)).toBe('1 of 4');
  });

  it('an office page leads with its position, then the match', () => {
    // One match.
    expect(carouselHeaderLine(FIXTURE_OFFICE, ['property-taxes', 'housing'], 2, 6, t)).toBe(
      '2 of 6 · Matches Property taxes',
    );
    // Two matches, in the office's order, not the viewer's.
    expect(carouselHeaderLine(FIXTURE_OFFICE, ['public-money', 'property-taxes'], 3, 6, t)).toBe(
      '3 of 6 · Matches Property taxes and Public money',
    );
    // No match, and nobody signed in: the position alone, never the level label.
    expect(carouselHeaderLine(FIXTURE_OFFICE, ['housing'], 2, 6, t)).toBe('2 of 6');
    expect(carouselHeaderLine(FIXTURE_OFFICE, [], 4, 6, t)).toBe('4 of 6');
    expect(carouselHeaderLine(FIXTURE_OFFICE, null, 6, 6, t)).toBe('6 of 6');
  });

  it('an approximate district keeps the position and says so', () => {
    const approx = officeWith({
      district: { ...FIXTURE_OFFICE.district, geometryQuality: 'county_approx' },
    });
    expect(carouselHeaderLine(approx, ['property-taxes'], 2, 6, t)).toBe(
      '2 of 6 · May include you. Check your district.',
    );
    expect(carouselHeaderLine(approx, null, 5, 5, t)).toBe(
      '5 of 5 · May include you. Check your district.',
    );
  });

  it('selects the matches as the office card does', () => {
    const three = officeWith({
      issues: [
        { issueId: 'fixture-issue', relevance: 3 },
        { issueId: 'property-taxes', relevance: 3 },
        { issueId: 'public-money', relevance: 2 },
        { issueId: 'housing', relevance: 1 },
      ],
    });
    const viewer = ['housing', 'public-money', 'property-taxes', 'fixture-issue'];
    expect(carouselHeaderLine(three, viewer, 2, 4, t)).toBe(
      `2 of 4 · ${issueMatchLine(three, viewer, t)}`,
    );
  });
});

describe('titlePageActionLabel', () => {
  it('counts the offices of a spotlight and of the paid offices', () => {
    for (const type of ['issue_spotlight', 'paid_offices'] as const) {
      expect(titlePageActionLabel({ type, officeCount: 3 }, t), type).toBe('See the 3 offices');
      expect(titlePageActionLabel({ type, officeCount: 5 }, t), type).toBe('See the 5 offices');
      expect(titlePageActionLabel({ type, officeCount: 1 }, t), type).toBe('See the 1 office');
    }
  });

  it('a Nationwide story opens its states, whatever the count', () => {
    expect(titlePageActionLabel({ type: 'nationwide_story', officeCount: 3 }, t)).toBe(
      'See the states',
    );
    expect(titlePageActionLabel({ type: 'nationwide_story', officeCount: 5 }, t)).toBe(
      'See the states',
    );
  });
});

describe('carouselScopeLine', () => {
  it('says where the offices are', () => {
    expect(carouselScopeLine('districts', t)).toBe('In your districts');
    expect(carouselScopeLine('state', t)).toBe('In your state');
    expect(carouselScopeLine('nation', t)).toBe('Across the country');
  });
});
