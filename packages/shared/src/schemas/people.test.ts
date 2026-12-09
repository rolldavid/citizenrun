import { describe, expect, it } from 'vitest';
import { ListPersonPostsParamsSchema, ListPersonPostsQuerySchema } from './people.ts';

describe('people request schemas', () => {
  it('an unknown kind of person-posts list is refused', () => {
    expect(ListPersonPostsQuerySchema.safeParse({ kind: 'liked' }).success).toBe(false);
    expect(ListPersonPostsQuerySchema.safeParse({ kind: '' }).success).toBe(false);
    for (const kind of ['all', 'tagged', 'own']) {
      expect(ListPersonPostsQuerySchema.parse({ kind }).kind).toBe(kind);
    }
  });

  it('the person-posts list defaults to all, 20 a page', () => {
    expect(ListPersonPostsQuerySchema.parse({})).toEqual({ kind: 'all', limit: 20 });
    for (const limit of ['0', '51', 'many']) {
      expect(ListPersonPostsQuerySchema.safeParse({ limit }).success, limit).toBe(false);
    }
    expect(ListPersonPostsQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
    expect(ListPersonPostsQuerySchema.safeParse({ cursor: 'c'.repeat(1025) }).success).toBe(false);
    expect(ListPersonPostsQuerySchema.parse({ cursor: 'c'.repeat(1024) }).cursor).toHaveLength(
      1024,
    );
  });

  it('the person-posts path takes a uuid only', () => {
    expect(ListPersonPostsParamsSchema.safeParse({ id: 'fixture-person' }).success).toBe(false);
    expect(
      ListPersonPostsParamsSchema.safeParse({ id: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fc2' }).success,
    ).toBe(true);
  });
});
