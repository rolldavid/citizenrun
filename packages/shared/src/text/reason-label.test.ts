import { describe, expect, it } from 'vitest';
import { CARD_TYPES } from '../feed/card-types.ts';
import { FEED_REASON_LABEL_KEYS, FEED_REASONS } from '../feed/reasons.ts';
import type { SnapshotReasonRef } from '../feed/reasons.ts';
import { reasonLabelKey } from './reason-label.ts';

const ID = '00000000-0000-7000-8000-000000000001';

describe('reasonLabelKey', () => {
  it('gives explore its own key', () => {
    expect(reasonLabelKey('explore', 'post', null)).toBe('feed:why.explore');
    expect(reasonLabelKey('explore', 'suggested_follows', null)).toBe('feed:why.explore');
  });

  it('gives the suggestions module its key', () => {
    expect(reasonLabelKey('follow', 'suggested_follows', null)).toBe('feed:why.suggestions');
    expect(reasonLabelKey('popular', 'suggested_follows', null)).toBe('feed:why.suggestions');
  });

  it('gives each notice its own location key', () => {
    expect(reasonLabelKey('district', 'set_location', null)).toBe('feed:why.setLocation');
    expect(reasonLabelKey('district', 'confirm_districts', null)).toBe('feed:why.confirmLocation');
  });

  it('names the followed user', () => {
    expect(reasonLabelKey('follow', 'post', { type: 'user', id: ID })).toBe('feed:why.followUser');
  });

  it('names the followed person', () => {
    expect(reasonLabelKey('follow', 'post', { type: 'person', id: ID })).toBe(
      'feed:why.followPerson',
    );
  });

  it('names the followed office', () => {
    expect(reasonLabelKey('follow', 'run_against', { type: 'office', id: ID })).toBe(
      'feed:why.followOffice',
    );
  });

  it('names the district', () => {
    expect(reasonLabelKey('district', 'run_against', { type: 'district', id: ID })).toBe(
      'feed:why.district',
    );
  });

  it('names the state', () => {
    expect(reasonLabelKey('state', 'run_against', { type: 'state', id: 'ZZ' })).toBe(
      'feed:why.state',
    );
  });

  it('names the issue', () => {
    expect(reasonLabelKey('issue', 'issue_spotlight', { type: 'issue', id: 'schools' })).toBe(
      'feed:why.issue',
    );
  });

  it('gives a deadline its key', () => {
    expect(reasonLabelKey('deadline', 'deadline', { type: 'office', id: ID })).toBe(
      'feed:why.deadline',
    );
    expect(reasonLabelKey('deadline', 'deadline', null)).toBe('feed:why.deadline');
  });

  it('falls back to popular', () => {
    expect(reasonLabelKey('popular', 'post', null)).toBe('feed:why.popular');
    expect(reasonLabelKey('district', 'run_against', null)).toBe('feed:why.popular');
    expect(reasonLabelKey('issue', 'nationwide_story', null)).toBe('feed:why.popular');
    expect(reasonLabelKey('state', 'run_against', { type: 'district', id: ID })).toBe(
      'feed:why.popular',
    );
  });

  it('makes a follow item without a reference popular', () => {
    expect(reasonLabelKey('follow', 'post', null)).toBe('feed:why.popular');
  });

  it('lets the type rows win', () => {
    expect(reasonLabelKey('district', 'set_location', null)).toBe('feed:why.setLocation');
  });

  it('returns only the twelve keys', () => {
    const refs: (SnapshotReasonRef | null)[] = [
      null,
      { type: 'user', id: ID },
      { type: 'person', id: ID },
      { type: 'office', id: ID },
      { type: 'district', id: ID },
      { type: 'state', id: 'ZZ' },
      { type: 'issue', id: 'schools' },
    ];
    const keys: readonly string[] = FEED_REASON_LABEL_KEYS;
    const seen = new Set<string>();
    for (const code of FEED_REASONS) {
      for (const type of CARD_TYPES) {
        for (const ref of refs) {
          const key = reasonLabelKey(code, type, ref);
          expect(keys).toContain(key);
          seen.add(key);
        }
      }
    }
    expect([...seen].sort()).toEqual([...keys].sort());
    expect(keys).not.toContain('feed:why.follow');
  });
});
