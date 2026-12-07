import { NEW_ACCOUNT_DAYS } from '@citizenrun/shared';
import type { SQL } from 'drizzle-orm';
import { PgDialect, alias } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { users } from '../schema/accounts.ts';
import { comments, posts } from '../schema/social.ts';
import {
  activeUser,
  establishedAuthor,
  ownComment,
  ownPost,
  visibleComment,
  visiblePost,
  visibleTo,
  visibleUser,
} from './visibility.ts';

const dialect = new PgDialect();
const p = alias(posts, 'p');
const au = alias(users, 'au');
const c = alias(comments, 'c');
const cu = alias(users, 'cu');
const VIEWER = '01900000-0000-7000-8000-000000000001';

function render(fragment: SQL): { sql: string; params: unknown[] } {
  return dialect.sqlToQuery(fragment);
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

describe('the visibility fragments', () => {
  it('a logged-out viewer is never checked against blocks', () => {
    const post = render(visiblePost(null, p, au));
    expect(post.sql).not.toContain('"blocks"');
    expect(post.sql).not.toContain('vis_b');
    expect(post.params).toEqual([]);
    expect(render(visibleTo(null, p.authorId)).sql).toBe('(true)');
    expect(render(ownPost(null, p)).sql).toBe('(false)');
    expect(render(ownComment(null, c)).sql).toBe('(false)');
  });

  it('the block probe names its own alias', () => {
    const probe = render(visibleTo(VIEWER, p.authorId));
    expect(count(probe.sql, 'from "blocks" "vis_b"')).toBe(2);
    expect(probe.sql).toContain('"vis_b"."blocker_id"');
    expect(probe.sql).toContain('"vis_b"."blocked_id"');
    expect(probe.sql).toContain('"p"."author_id"');
    expect(probe.params).toEqual([VIEWER, VIEWER]);
    expect(probe.sql).not.toContain(VIEWER);
  });

  it('the repost probe uses its own aliases and the caller columns', () => {
    const post = render(visiblePost(VIEWER, p, au));
    expect(post.sql).toContain('from "posts" "vis_o" join "users" "vis_ou"');
    expect(post.sql).toContain('"vis_o"."id" = "p"."repost_of"');
    expect(post.sql).toContain('"au"."status"');
    expect(count(post.sql, 'from "blocks" "vis_b"')).toBe(4);
    expect(post.params).toEqual([VIEWER, VIEWER, VIEWER, VIEWER]);
    expect(post.sql).not.toContain(VIEWER);
  });

  it('every fragment is parenthesised', () => {
    const fragments: SQL[] = [
      visibleTo(VIEWER, p.authorId),
      activeUser(au),
      visiblePost(VIEWER, p, au),
      ownPost(VIEWER, p),
      visibleComment(VIEWER, c, cu),
      ownComment(VIEWER, c),
      visibleUser(VIEWER, au),
      establishedAuthor(au),
    ];
    for (const fragment of fragments) {
      const text = render(fragment).sql;
      expect(text.startsWith('(')).toBe(true);
      expect(text.endsWith(')')).toBe(true);
    }
  });

  it('the account age comes from the shared constant', () => {
    const established = render(establishedAuthor(au));
    expect(NEW_ACCOUNT_DAYS).toBe(7);
    expect(established.params).toEqual([NEW_ACCOUNT_DAYS]);
    expect(established.sql).toBe('("au"."created_at" <= now() - make_interval(days => $1))');
  });
});
