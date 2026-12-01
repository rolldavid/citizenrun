import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import * as run from './run.ts';
import {
  CalendarFeedLinkSchema,
  GetCalendarFeedParamsSchema,
  GetDeclarationParamsSchema,
  ListMyDeclarationsQuerySchema,
  RunForOfficeBodySchema,
  UpdateDeclarationBodySchema,
} from './run.ts';
import {
  ListMyBookmarksQuerySchema,
  ListOfficeDeclarationsParamsSchema,
  ListOfficeDeclarationsQuerySchema,
} from './offices.ts';

const ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60';

function fieldIssues(result: z.ZodSafeParseResult<unknown>) {
  return (result.error?.issues ?? []).map((issue) => ({
    path: issue.path.join('.'),
    code: issue.code,
    params: 'params' in issue ? issue.params : undefined,
  }));
}

function steps(count: number): Record<string, boolean> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`step_${String(i)}`, i % 2 === 0]),
  );
}

describe('UpdateDeclarationBody', () => {
  it('declaration patch', () => {
    expect(fieldIssues(UpdateDeclarationBodySchema.safeParse({}))).toEqual([
      { path: '', code: 'custom', params: { code: 'required' } },
    ]);
    expect(UpdateDeclarationBodySchema.parse({ isPublic: true })).toEqual({ isPublic: true });
    expect(fieldIssues(UpdateDeclarationBodySchema.safeParse({ steps: steps(31) }))).toEqual([
      { path: 'steps', code: 'custom', params: { code: 'too_many' } },
    ]);
    expect(UpdateDeclarationBodySchema.parse({ steps: steps(30) }).steps).toEqual(steps(30));
    expect(fieldIssues(UpdateDeclarationBodySchema.safeParse({ steps: {} }))).toEqual([
      { path: 'steps', code: 'custom', params: { code: 'too_few' } },
    ]);
    expect(UpdateDeclarationBodySchema.safeParse({ steps: { Bad: true } }).success).toBe(false);
    expect(
      UpdateDeclarationBodySchema.safeParse({ steps: { check_eligibility: 'yes' } }).success,
    ).toBe(false);
    for (const petitionCollected of [1_000_001, -1, 1.5]) {
      expect(
        UpdateDeclarationBodySchema.safeParse({ petitionCollected }).success,
        String(petitionCollected),
      ).toBe(false);
    }
    expect(UpdateDeclarationBodySchema.parse({ petitionCollected: null })).toEqual({
      petitionCollected: null,
    });
    expect(UpdateDeclarationBodySchema.parse({ petitionCollected: 1_000_000 })).toEqual({
      petitionCollected: 1_000_000,
    });
    expect(UpdateDeclarationBodySchema.parse({ filed: true, unknown: 'x' })).toEqual({
      filed: true,
    });
  });

  it('a body of unknown keys only is empty', () => {
    expect(fieldIssues(UpdateDeclarationBodySchema.safeParse({ unknown: 'x' }))).toEqual([
      { path: '', code: 'custom', params: { code: 'required' } },
    ]);
  });

  it('a ballot line is a line or null', () => {
    expect(UpdateDeclarationBodySchema.parse({ ballotLine: null })).toEqual({ ballotLine: null });
    expect(UpdateDeclarationBodySchema.parse({ ballotLine: 'write_in' })).toEqual({
      ballotLine: 'write_in',
    });
    expect(UpdateDeclarationBodySchema.safeParse({ ballotLine: 'party:' }).success).toBe(false);
  });
});

describe('run requests', () => {
  it('run body is optional', () => {
    expect(RunForOfficeBodySchema.parse({})).toEqual({});
    expect(RunForOfficeBodySchema.parse({ ballotLine: null })).toEqual({ ballotLine: null });
    expect(RunForOfficeBodySchema.parse({ ballotLine: 'party:democratic' })).toEqual({
      ballotLine: 'party:democratic',
    });
    expect(RunForOfficeBodySchema.safeParse({ ballotLine: 'party:' }).success).toBe(false);
  });

  it('list query defaults', () => {
    expect(ListMyDeclarationsQuerySchema.parse({})).toEqual({ status: 'open', limit: 20 });
    expect(ListMyDeclarationsQuerySchema.parse({ status: 'all', limit: '50' })).toEqual({
      status: 'all',
      limit: 50,
    });
    expect(ListMyDeclarationsQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
    expect(ListMyDeclarationsQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(ListMyDeclarationsQuerySchema.safeParse({ status: 'withdrawn' }).success).toBe(false);
    expect(ListMyDeclarationsQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
    expect(ListMyDeclarationsQuerySchema.safeParse({ cursor: 'a'.repeat(513) }).success).toBe(
      false,
    );
  });

  it('the office declaration and bookmark lists page the same way', () => {
    for (const schema of [ListOfficeDeclarationsQuerySchema, ListMyBookmarksQuerySchema]) {
      expect(schema.parse({})).toEqual({ limit: 20 });
      expect(schema.safeParse({ limit: 51 }).success).toBe(false);
      expect(schema.parse({ cursor: 'abc', limit: '5' })).toEqual({ cursor: 'abc', limit: 5 });
    }
    expect(ListOfficeDeclarationsParamsSchema.safeParse({ id: ID }).success).toBe(true);
    expect(ListOfficeDeclarationsParamsSchema.safeParse({ id: 'fixture-office' }).success).toBe(
      false,
    );
  });

  it('declaration paths take a uuid', () => {
    expect(GetDeclarationParamsSchema.parse({ id: ID })).toEqual({ id: ID });
    expect(GetDeclarationParamsSchema.safeParse({ id: 'not-a-uuid' }).success).toBe(false);
  });

  it('calendar feed file', () => {
    const token = `${'A'.repeat(20)}-_${'z9'.repeat(10)}1`;
    expect(token).toHaveLength(43);
    expect(GetCalendarFeedParamsSchema.parse({ file: `${token}.ics` })).toEqual({
      file: `${token}.ics`,
    });
    for (const file of [
      `${token.slice(1)}.ics`,
      `${token.slice(1)}+.ics`,
      token,
      `${token}.ical`,
    ]) {
      expect(GetCalendarFeedParamsSchema.safeParse({ file }).success, file).toBe(false);
    }
  });

  it('calendar feed link', () => {
    for (const link of [
      {
        url: 'https://example.test/v1/calendar/x.ics',
        webcalUrl: 'webcal://example.test/v1/calendar/x.ics',
      },
      {
        url: 'http://localhost:8080/v1/calendar/x.ics',
        webcalUrl: 'webcal://localhost:8080/v1/calendar/x.ics',
      },
    ]) {
      expect(CalendarFeedLinkSchema.parse(link)).toEqual(link);
    }
    expect(
      CalendarFeedLinkSchema.safeParse({
        url: 'ftp://example.test/x.ics',
        webcalUrl: 'webcal://example.test/x.ics',
      }).success,
    ).toBe(false);
    expect(
      CalendarFeedLinkSchema.safeParse({
        url: 'https://example.test/x.ics',
        webcalUrl: 'https://example.test/x.ics',
      }).success,
    ).toBe(false);
    expect(
      CalendarFeedLinkSchema.safeParse({
        url: `https://example.test/${'a'.repeat(300)}`,
        webcalUrl: 'webcal://example.test/x.ics',
      }).success,
    ).toBe(false);
  });
});

describe('component ids', () => {
  it('component ids equal the type names', () => {
    const named = Object.entries(run).flatMap(([name, value]) =>
      name.endsWith('Schema') && value instanceof z.ZodType ? [{ name, schema: value }] : [],
    );
    expect(named).toHaveLength(12);
    for (const { name, schema } of named) {
      expect(schema.meta()?.id, name).toBe(name.slice(0, -'Schema'.length));
    }
  });
});
