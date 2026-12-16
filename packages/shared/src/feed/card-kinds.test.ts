import { describe, expect, it } from 'vitest';
import { CARD_TYPES } from './card-types.ts';
import { CARD_KINDS, hasOfficeTerms, isGenerated, placementOf } from './card-kinds.ts';

describe('card kinds', () => {
  it('placement of every type', () => {
    expect(placementOf('post')).toBe('post');
    expect(placementOf('repost')).toBe('post');
    expect(placementOf('office_share')).toBe('post');
    expect(placementOf('run_against')).toBe('card');
    expect(placementOf('sleeper_win')).toBe('card');
    expect(placementOf('deadline')).toBe('card');
    expect(placementOf('new_filing')).toBe('card');
    expect(placementOf('results')).toBe('card');
    expect(placementOf('nationwide_story')).toBe('card');
    expect(placementOf('issue_spotlight')).toBe('carousel');
    expect(placementOf('paid_offices')).toBe('carousel');
    expect(placementOf('suggested_follows')).toBe('module');
    expect(placementOf('set_location')).toBe('notice');
    expect(placementOf('confirm_districts')).toBe('notice');
    expect(Object.keys(CARD_KINDS).sort()).toEqual([...CARD_TYPES].sort());
  });

  it('generated means not post', () => {
    for (const type of ['post', 'repost', 'office_share'] as const) {
      expect(isGenerated(type), type).toBe(false);
    }
    const generated = CARD_TYPES.filter((type) => isGenerated(type));
    expect(generated).toHaveLength(11);
    expect(generated).not.toContain('post');
  });

  it('O and U apply to five types', () => {
    expect(CARD_TYPES.filter((type) => hasOfficeTerms(type)).sort()).toEqual([
      'deadline',
      'new_filing',
      'results',
      'run_against',
      'sleeper_win',
    ]);
  });

  it('a nationwide story is placed as a card', () => {
    expect(placementOf('nationwide_story')).toBe('card');
    expect(isGenerated('nationwide_story')).toBe(true);
    expect(hasOfficeTerms('nationwide_story')).toBe(false);
  });
});
