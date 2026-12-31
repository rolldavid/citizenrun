import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { CivicClerkTenant } from '../civicclerk.ts';
import {
  CIVICCLERK_ROSTERS,
  CIVICCLERK_ROSTERS_KEY,
  matchDiscoveredCivicClerkPortalsToUnits,
  readCivicClerkStateRosters,
  readCivicClerkStateTurnover,
  readCivicClerkTenantRoster,
} from './civicclerk-rosters.ts';

const JSON_TYPE = 'application/json; charset=utf-8';

function json(body: unknown): Answer {
  return { body: JSON.stringify(body), contentType: JSON_TYPE };
}

const TENANTS: readonly CivicClerkTenant[] = [
  {
    slug: 'fixturecityga',
    jurisdiction: 'City of Fixtureville',
    state: 'GA',
    unitKind: 'municipal',
    primaryBody: 'City Council',
    censusPid6: '124499',
  },
  {
    slug: 'fixturecountyga',
    jurisdiction: 'Fixture County',
    state: 'GA',
    unitKind: 'county',
    primaryBody: 'Board of Commissioners',
    censusPid6: '124488',
  },
];

describe('CivicClerk multi-tenant rosters reader', () => {
  it('exposes clean DirectorySource metadata', () => {
    expect(CIVICCLERK_ROSTERS.key).toBe(CIVICCLERK_ROSTERS_KEY);
    expect(CIVICCLERK_ROSTERS.state).toBe('US');
    expect(CIVICCLERK_ROSTERS.form).toBe('json');
  });

  it('reads a single tenant roster and maps stopped challenge to refused', async () => {
    const bucket = createMemoryBucket();
    const okFetcher = scriptFetcher(bucket, (req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith('/Events')) {
        return json({
          value: [
            {
              id: 1,
              agendaId: 101,
              startDateTime: '2026-11-10T18:00:00Z',
              categoryName: 'City Council',
            },
          ],
        });
      }
      return json({
        id: 101,
        items: [
          {
            id: 5,
            agendaObjectItemName: 'Adopt Budget',
            minutesItemVotes: [
              {
                motionName: 'Adopt',
                passFail: 'Pass',
                yesVotes: ['Mayor Elena Vance', 'Councilmember Jordan Brooks'],
                noVotes: [],
                abstainVotes: [],
              },
            ],
          },
        ],
      });
    });

    const [firstTenant] = TENANTS;
    if (firstTenant === undefined) throw new Error('missing fixture tenant');
    const ok = await readCivicClerkTenantRoster(s09Context(bucket, okFetcher), firstTenant, {
      minDelayMs: 0,
    });
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.rows.map((r) => [r.holder?.full, r.officeTitle, r.unit.name])).toEqual([
        ['Elena Vance', 'Mayor', 'Fixtureville'],
        ['Jordan Brooks', 'Council Member', 'Fixtureville'],
      ]);
    }

    const challengeFetcher = scriptFetcher(bucket, () => ({ kind: 'challenge', status: 403 }));
    const refused = await readCivicClerkTenantRoster(
      s09Context(bucket, challengeFetcher),
      firstTenant,
      { minDelayMs: 0 },
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: CIVICCLERK_ROSTERS_KEY,
      url: 'https://fixturecityga.api.civicclerk.com/v1/Events',
      status: 403,
    });
  });

  it('aggregates matched state units by Census PID and skips non-matching states', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, (req) => {
      const url = new URL(req.url);
      if (url.host === 'fixturecountyga.api.civicclerk.com') {
        return { kind: 'challenge', status: 429 };
      }
      if (url.pathname.endsWith('/Events')) {
        return json({
          value: [
            {
              id: 2,
              agendaId: 202,
              startDateTime: '2026-11-18T18:00:00Z',
              categoryName: 'City Council',
            },
          ],
        });
      }
      return json({
        id: 202,
        items: [
          {
            id: 7,
            agendaObjectItemName: 'Roll Call',
            agendaObjectItemDescription:
              'Members Present: Councilmember Avery Kim, Councilmember Taylor Cho',
          },
        ],
      });
    });

    const read = await readCivicClerkStateRosters(
      s09Context(bucket, fetcher),
      'GA',
      [
        { source_key: 'census:124499', state: 'GA', name: 'Fixtureville city', kind: 'city' },
        { source_key: 'census:124488', state: 'GA', name: 'Fixture County', kind: 'county' },
      ],
      { tenants: TENANTS, minDelayMs: 0 },
    );
    expect(read?.kind).toBe('ok');
    if (read?.kind === 'ok') {
      expect(read.rows.map((r) => [r.holder?.full, r.unit.name])).toEqual([
        ['Avery Kim', 'Fixtureville city'],
        ['Taylor Cho', 'Fixtureville city'],
      ]);
      expect(read.refused).toEqual(['https://fixturecountyga.api.civicclerk.com/v1/Events']);
    }

    const empty = await readCivicClerkStateRosters(
      s09Context(bucket, fetcher),
      'WY',
      [{ source_key: 'census:999999', state: 'WY', name: 'Other city', kind: 'city' }],
      { tenants: TENANTS, minDelayMs: 0 },
    );
    expect(empty).toBeNull();
  });

  it('detects CivicClerk turnover signals across matched state tenants', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, (req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith('/Events')) {
        return json({
          value: [
            {
              id: 3,
              agendaId: 303,
              startDateTime: '2026-12-15T18:00:00Z',
              categoryName: 'City Council',
            },
          ],
        });
      }
      return json({
        id: 303,
        items: [
          {
            id: 11,
            agendaObjectItemName:
              'Resignation of Councilmember District 2 and Declaration of Vacancy',
            agendaObjectItemDescription: 'Council considers appointment to fill the vacant seat.',
          },
          {
            id: 12,
            agendaObjectItemName:
              'Certificate of Unopposed Candidates and Cancellation of Election',
          },
        ],
      });
    });

    const events = await readCivicClerkStateTurnover(
      s09Context(bucket, fetcher),
      'GA',
      [{ source_key: 'census:124499', state: 'GA', name: 'Fixtureville city', kind: 'city' }],
      { tenants: TENANTS, minDelayMs: 0 },
    );
    expect(events.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['resignation', 'vacancy', 'appointment', 'cancelled_election']),
    );
  });

  it('matches net-new discovered CivicClerk slugs to unmapped state units unambiguously 1-to-1', () => {
    const matched = matchDiscoveredCivicClerkPortalsToUnits(
      'AK',
      [
        { source_key: 'census:100001', state: 'AK', name: 'Bethel city', kind: 'city' },
        { source_key: 'census:100002', state: 'AK', name: 'Homer city', kind: 'city' },
        { source_key: 'census:100003', state: 'AK', name: 'Already Mapped city', kind: 'city' },
      ],
      [
        {
          slug: 'bethelak',
          state: 'AK',
          host: 'bethelak.portal.civicclerk.com',
          portalUrl: 'https://bethelak.portal.civicclerk.com/',
          apiUrl: 'https://bethelak.api.civicclerk.com/v1/',
        },
        {
          slug: 'alreadymappedak',
          state: 'AK',
          host: 'alreadymappedak.portal.civicclerk.com',
          portalUrl: 'https://alreadymappedak.portal.civicclerk.com/',
          apiUrl: 'https://alreadymappedak.api.civicclerk.com/v1/',
        },
      ],
      new Set(['100003']),
    );
    expect(matched).toHaveLength(1);
    expect(matched[0]?.tenant).toMatchObject({
      slug: 'bethelak',
      state: 'AK',
      censusPid6: '100001',
    });
  });
});
