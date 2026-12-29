import { describe, expect, it, vi } from 'vitest';
import { ISSUE_IDS } from '../design/issues.ts';
import { officeSummaryFixture, userSummaryFixture } from './civic.fixtures.ts';
import {
  ExploreItemPageSchema,
  ExploreItemSchema,
  ListOfficesQuerySchema,
  MapPlaceQuerySchema,
  QueryOfficesBodySchema,
  officeListQueryOfBody,
  parseOfficeListQuery,
} from './explore.ts';

function parsed(query: Record<string, string>) {
  return parseOfficeListQuery(ListOfficesQuerySchema.parse(query));
}

function issuesAt(query: Record<string, string>, path: string) {
  return (ListOfficesQuerySchema.safeParse(query).error?.issues ?? [])
    .filter((issue) => issue.path.join('.') === path)
    .map((issue) => ('params' in issue ? issue.params?.['code'] : issue.code));
}

describe('ListOfficesQuery', () => {
  it('comma lists split', () => {
    expect(parsed({ issue: 'rent-housing,climate' }).issue).toEqual(['rent-housing', 'climate']);
    expect(parsed({ level: 'local,county' }).level).toEqual(['local', 'county']);
    expect(parsed({ officeType: 'county-commission,school-board' }).officeType).toEqual([
      'county-commission',
      'school-board',
    ]);
    expect(parsed({ jurisdictionKind: 'school_district,coop' }).jurisdictionKind).toEqual([
      'school_district',
      'coop',
    ]);
  });

  it('an unknown issue is refused', () => {
    expect(issuesAt({ issue: 'rent-housing,fixture-unknown' }, 'issue')).toEqual(['invalid_value']);
  });

  it('every issue at once is accepted, and no more than there are', () => {
    // A person may like them all, and an app of before sends what they like as the filter.
    const all = ISSUE_IDS.join(',');
    expect(ISSUE_IDS.length).toBeGreaterThan(10);
    expect(ListOfficesQuerySchema.safeParse({ issue: all }).success).toBe(true);
    expect(QueryOfficesBodySchema.safeParse({ issue: [...ISSUE_IDS] }).success).toBe(true);
    const more = `${all},${ISSUE_IDS[0]}`;
    expect(issuesAt({ issue: more }, 'issue')).toContain('invalid_format');
  });

  it('list values outside their vocabulary or count are refused', () => {
    expect(ListOfficesQuerySchema.safeParse({ level: 'local,city' }).success).toBe(false);
    expect(
      ListOfficesQuerySchema.safeParse({ level: 'local,county,state,federal,special,local' })
        .success,
    ).toBe(false);
    expect(ListOfficesQuerySchema.safeParse({ level: '' }).success).toBe(false);
    expect(ListOfficesQuerySchema.safeParse({ officeType: 'County-Commission' }).success).toBe(
      false,
    );
    expect(
      ListOfficesQuerySchema.safeParse({
        officeType: Array.from({ length: 11 }, (_, i) => `type-${String(i)}`).join(','),
      }).success,
    ).toBe(false);
    expect(ListOfficesQuerySchema.safeParse({ jurisdictionKind: 'town' }).success).toBe(false);
  });

  it('booleans parse from text', () => {
    expect(parsed({ fitsDayJob: 'true', includeContained: 'false' })).toMatchObject({
      fitsDayJob: true,
      includeContained: false,
    });
    expect(parsed({ fitsDayJob: 'false' }).fitsDayJob).toBe(false);
    expect(parsed({}).includeContained).toBe(true);
    expect(parsed({})).not.toHaveProperty('fitsDayJob');
    expect(ListOfficesQuerySchema.safeParse({ fitsDayJob: 'yes' }).success).toBe(false);
  });

  it('limit defaults to 20 and stops at 50', () => {
    expect(parsed({}).limit).toBe(20);
    expect(parsed({ limit: '50' }).limit).toBe(50);
    expect(ListOfficesQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(ListOfficesQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
  });

  it('the sort defaults to opportunity', () => {
    expect(parsed({}).sort).toBe('opportunity');
    expect(parsed({ sort: 'deadline' }).sort).toBe('deadline');
    expect(ListOfficesQuerySchema.safeParse({ sort: 'name' }).success).toBe(false);
  });

  it('openSeat is read from a query and from a body, and false is no filter', () => {
    expect(parsed({ openSeat: 'true' }).openSeat).toBe(true);
    expect(parsed({ openSeat: 'false' }).openSeat).toBe(false);
    expect(parsed({})).not.toHaveProperty('openSeat');
    expect(issuesAt({ openSeat: 'yes' }, 'openSeat')).toHaveLength(1);
    const body = QueryOfficesBodySchema.parse({ openSeat: true });
    expect(officeListQueryOfBody(body).query.openSeat).toBe(true);
    expect(MapPlaceQuerySchema.parse({ openSeat: 'true' })).toEqual({ openSeat: 'true' });
  });

  it('voteWithin is a number of days in a query and in a body', () => {
    expect(parsed({ voteWithin: '180' }).voteWithin).toBe(180);
    expect(parsed({})).not.toHaveProperty('voteWithin');
    expect(issuesAt({ voteWithin: '0' }, 'voteWithin')).toHaveLength(1);
    expect(issuesAt({ voteWithin: '366' }, 'voteWithin')).toHaveLength(1);
    const body = QueryOfficesBodySchema.parse({ voteWithin: 30 });
    expect(officeListQueryOfBody(body).query.voteWithin).toBe(30);
    expect(MapPlaceQuerySchema.parse({ voteWithin: '90' })).toEqual({ voteWithin: 90 });
  });

  it('minImpact and minEase parse as integers 0 to 100', () => {
    expect(parsed({ minImpact: '40' }).minImpact).toBe(40);
    expect(parsed({ minImpact: '0', minEase: '100' })).toMatchObject({
      minImpact: 0,
      minEase: 100,
    });
    expect(parsed({})).not.toHaveProperty('minImpact');
    expect(parsed({})).not.toHaveProperty('minEase');
    expect(issuesAt({ minEase: '101' }, 'minEase')).toHaveLength(1);
    expect(issuesAt({ minImpact: '-1' }, 'minImpact')).toHaveLength(1);
    expect(issuesAt({ minImpact: '4.5' }, 'minImpact')).toHaveLength(1);
    expect(issuesAt({ minImpact: 'high' }, 'minImpact')).toHaveLength(1);
  });

  it('numbers and text keep their bounds', () => {
    expect(parsed({ minPay: '0', maxHours: '80', deadlineWithin: '365' })).toMatchObject({
      minPay: 0,
      maxHours: 80,
      deadlineWithin: 365,
    });
    for (const query of [
      { minPay: '-1' },
      { minPay: '100000001' },
      { maxHours: '81' },
      { deadlineWithin: '0' },
      { q: '   ' },
      { q: 'a'.repeat(101) },
      { state: 'nc' },
      { district: 'not-a-uuid' },
      { scope: 'county' },
      { cursor: 'c'.repeat(513) },
    ]) {
      expect(ListOfficesQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
    expect(parsed({ q: '  Fixture board  ' }).q).toBe('Fixture board');
    expect(parsed({ state: 'ZZ', scope: 'state' })).toMatchObject({ state: 'ZZ', scope: 'state' });
  });
});

const POST_VIEW = {
  id: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fc1',
  kind: 'post',
  author: userSummaryFixture,
  caption: 'Fixture caption.',
  media: [],
  mediaCount: 0,
  tags: [],
  status: 'live',
  counts: { likes: 3, comments: 1, reposts: 0 },
  createdAt: '2027-01-15T10:00:00.000Z',
  repostOf: null,
  sharedOffice: null,
  viewer: { liked: false, reposted: false, isAuthor: false },
};

describe('ExploreItem', () => {
  it('an explore post item parses', () => {
    const item = { kind: 'post', post: POST_VIEW };
    expect(ExploreItemSchema.parse(item)).toEqual(item);
    const page = {
      items: [{ kind: 'office', office: officeSummaryFixture }, item],
      nextCursor: null,
    };
    expect(ExploreItemPageSchema.parse(page)).toEqual(page);
    // A post item carries a post, not an office.
    expect(
      ExploreItemSchema.safeParse({ kind: 'post', office: officeSummaryFixture }).success,
    ).toBe(false);
  });

  it('schemas load with no import cycle', async () => {
    // Each module first in a fresh module graph: a cycle would read a schema before it is defined.
    const loaders = [
      async () => Object.keys(await import('./index.ts')),
      async () => Object.keys(await import('./civic.ts')),
      async () => Object.keys(await import('./posts.ts')),
      async () => Object.keys(await import('./explore.ts')),
    ];
    for (const load of loaders) {
      vi.resetModules();
      const names = await load();
      expect(names.length).toBeGreaterThan(0);
    }
    vi.resetModules();
    const explore = await import('./explore.ts');
    expect(explore.ExploreItemSchema.parse({ kind: 'post', post: POST_VIEW })).toMatchObject({
      kind: 'post',
    });
    vi.resetModules();
    const civic = await import('./civic.ts');
    expect(civic.SearchItemSchema.parse({ kind: 'user', user: userSummaryFixture })).toMatchObject({
      kind: 'user',
    });
  });
});
