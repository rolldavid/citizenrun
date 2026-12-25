import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  byPath,
  clientOf,
  discoverContext,
  json,
  legistarErrorAnswer,
  legistarText,
  seattlePaths,
  streamingFetcher,
  text,
} from './__fixtures__/local-discover/zz-local-discover.ts';
import type { Answer } from './__fixtures__/local-discover/zz-local-discover.ts';
import {
  INTAKE_FILE,
  IntakeReportSchema,
  intakeLines,
  runLocalIntakeWithResult,
} from './local-intake.ts';
import type { IntakeReport } from './local-intake.ts';

const SOCRATA_FIXTURES = join(
  import.meta.dirname,
  '..',
  'sources',
  '__fixtures__',
  'socrata-votes',
);

let work: string;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'zz-local-intake-'));
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

function harness(script: (url: URL) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = streamingFetcher(bucket, script);
  return { ctx: discoverContext(bucket, fetcher), fetcher, bucket };
}

/** The made-up Ann Arbor meeting: one council meeting with an amendment, a failed one and approvals. */
async function a2govPaths(): Promise<Map<string, string>> {
  const votes = JSON.parse(await legistarText('zz-a2gov-votes.json')) as Record<string, unknown>; // item id to its vote rows
  const replies = new Map<string, string>([
    [
      '/v1/a2gov/Bodies',
      JSON.stringify([
        { BodyId: 1, BodyName: 'City Council', BodyTypeName: 'City Council', BodyActiveFlag: 1 },
        { BodyId: 2, BodyName: 'Fixture Commission', BodyTypeName: 'Board', BodyActiveFlag: 0 },
      ]),
    ],
    [
      '/v1/a2gov/Events',
      JSON.stringify([
        {
          EventId: 7701,
          EventBodyId: 1,
          EventBodyName: 'City Council',
          EventDate: '2025-12-01T00:00:00',
          EventTime: '7:00 PM',
          EventComment: null,
          EventLastModifiedUtc: '2025-12-10T10:00:00.5',
          EventInSiteURL: 'https://a2gov.legistar.com/MeetingDetail.aspx?ID=7701',
        },
      ]),
    ],
    ['/v1/a2gov/Events/7701/EventItems', await legistarText('zz-a2gov-eventitems.json')],
    ['/v1/a2gov/Bodies/1/OfficeRecords', '[]'],
  ]);
  for (const [item, rows] of Object.entries(votes)) {
    replies.set(`/v1/a2gov/EventItems/${item}/Votes`, JSON.stringify(rows));
  }
  return replies;
}

async function intake(
  client: string,
  script: (url: URL) => Answer | undefined,
): Promise<{ report: IntakeReport; raw: string; exitCode: number }> {
  const { ctx } = harness(script);
  const out = join(work, 'out');
  const result = await runLocalIntakeWithResult(ctx, {
    client,
    out,
    saveFixtures: false,
    repoRoot: join(work, 'repo'),
  });
  const raw = await readFile(join(out, INTAKE_FILE), 'utf8');
  return { report: IntakeReportSchema.parse(JSON.parse(raw)), raw, exitCode: result.exitCode };
}

describe('records-local --intake', () => {
  it('action names are counted with their pass flags', async () => {
    const { report, exitCode } = await intake('a2gov', byPath(await a2govPaths()));
    expect(exitCode).toBe(0);
    expect(report.action_names).toEqual([
      {
        action_name: 'Amended',
        passed_true: 1,
        passed_false: 0,
        passed_null: 0,
        items: 1,
        with_votes: 1,
      },
      {
        action_name: 'Amendment Failed',
        passed_true: 0,
        passed_false: 1,
        passed_null: 0,
        items: 1,
        with_votes: 1,
      },
      {
        action_name: 'Approved',
        passed_true: 1,
        passed_false: 0,
        passed_null: 0,
        items: 1,
        with_votes: 0,
      },
      {
        action_name: 'Approved as Amended',
        passed_true: 1,
        passed_false: 0,
        passed_null: 0,
        items: 1,
        with_votes: 1,
      },
    ]);
    expect(report.sample_items.map((item) => item.item_id)).toEqual([
      '92004',
      '92003',
      '92002',
      '92001',
    ]);
    expect(report.window).toEqual({ first_event_on: '2025-12-01', last_event_on: '2025-12-01' });
    expect(report.saved_fixtures).toEqual([]);
  });

  it('a held item with no pass flag counts as passed_null', async () => {
    const { report } = await intake('seattle', byPath(await seattlePaths()));
    expect(report.action_names.find((row) => row.action_name === 'held')).toEqual({
      action_name: 'held',
      passed_true: 0,
      passed_false: 0,
      passed_null: 1,
      items: 1,
      with_votes: 0,
    });
    // The action name is trimmed, as the reader gives it.
    expect(report.action_names.map((row) => row.action_name)).toContain('passed as amended');
  });

  it('vote values carry their options, unknown as null', async () => {
    const seattle = await intake('seattle', byPath(await seattlePaths()));
    expect(seattle.report.vote_values).toEqual([
      { value: 'In Favor', option: 'yes', count: 14 },
      { value: 'Opposed', option: 'no', count: 3 },
      { value: 'Absent(NV)', option: 'absent', count: 1 },
    ]);
    const rows = await readFile(join(SOCRATA_FIXTURES, 'austin-2025-11-20.json'), 'utf8');
    const austin = await intake('socrata-austin', (url) =>
      url.host === 'datahub.austintexas.gov' ? text(rows) : undefined,
    );
    const options = new Map(austin.report.vote_values.map((row) => [row.value, row.option]));
    expect(options.get('Yes')).toBe('yes');
    expect(options.get('No')).toBe('no');
    expect(options.get('Off Dais')).toBe('absent');
    expect(options.get('Withdrawn')).toBe('not_voting');
    expect(austin.report).toMatchObject({
      source: 'socrata',
      hosts: ['datahub.austintexas.gov'],
    });
    const unknownAustin = await intake('socrata-austin', () =>
      text(
        JSON.stringify([
          {
            meeting_date: '2025-11-20T00:00:00.000',
            item_id: '251120_RG_999',
            voter_name: 'Fixture Member 1',
            vote_cast: 'Unlisted Value',
            action_taken: 'Approved',
            item_description: 'Fixture matter',
          },
        ]),
      ),
    );
    expect(unknownAustin.report.vote_values).toEqual([
      { value: 'Unlisted Value', option: null, count: 1 },
    ]);
  });

  it('a Socrata set is its own main body, with its meetings counted', async () => {
    const row = (date: string, item: string) => ({
      meeting_date: `${date}T00:00:00.000`,
      item_id: item,
      voter_name: 'Fixture Member 1',
      vote_cast: 'Yes',
      action_taken: 'Approved',
      item_description: 'Fixture matter 1',
    });
    const rows = [row('2026-11-05', 'A'), row('2026-11-05', 'B'), row('2026-11-19', 'C')];
    const austin = await intake('socrata-austin', () => text(JSON.stringify(rows)));
    const main = { id: '3c89-i35a', name: 'austin-council-votes', events_365: 2 };
    expect(austin.report.main_body).toEqual(main);
    expect(austin.report.bodies).toEqual([{ ...main, matches_pattern: true }]);
    expect(austin.report.window).toEqual({
      first_event_on: '2026-11-05',
      last_event_on: '2026-11-19',
    });
    expect(austin.report.action_names).toEqual([
      expect.objectContaining({ action_name: 'Approved', passed_true: 3, passed_null: 0 }),
    ]);
  });

  it('the main body is chosen and the bodies listed', async () => {
    const { report } = await intake('seattle', byPath(await seattlePaths()));
    expect(report.source).toBe('legistar');
    expect(report.main_body).toEqual({ id: '138', name: 'City Council', events_365: 1 });
    const bodies = JSON.parse(await legistarText('zz-seattle-bodies.json')) as unknown[];
    expect(report.bodies).toHaveLength(bodies.length);
    expect(report.bodies[0]).toEqual({
      id: '138',
      name: 'City Council',
      events_365: 1,
      matches_pattern: true,
    });
    const byId = new Map(report.bodies.map((body) => [body.id, body]));
    expect(byId.get('211')?.matches_pattern).toBe(true);
    expect(byId.get('139')?.matches_pattern).toBe(false);
    expect(report.bodies.slice(1).every((body) => body.events_365 === 0)).toBe(true);
  });

  it('hosts list the meeting host and the API host', async () => {
    const { report } = await intake('seattle', byPath(await seattlePaths()));
    expect(report.hosts).toEqual(['seattle.legistar.com', 'webapi.legistar.com']);
  });

  it('no member name appears in intake.json', async () => {
    const names = new Set<string>();
    for (const file of [
      'zz-seattle-votes-split.json',
      'zz-seattle-votes-unanimous.json',
      'zz-a2gov-votes.json',
    ]) {
      const parsed = JSON.parse(await legistarText(file)) as unknown;
      const rows = Array.isArray(parsed)
        ? parsed
        : Object.values(parsed as Record<string, unknown[]>).flat();
      for (const row of rows as { VotePersonName?: string }[]) {
        if (row.VotePersonName !== undefined) names.add(row.VotePersonName);
      }
    }
    expect(names.size).toBeGreaterThan(0);
    const seattle = await intake('seattle', byPath(await seattlePaths()));
    const a2gov = await intake('a2gov', byPath(await a2govPaths()));
    for (const name of names) {
      expect(seattle.raw).not.toContain(name);
      expect(a2gov.raw).not.toContain(name);
    }
    // A Socrata set's member names (officials as the city writes them) stay out too.
    const rows = await readFile(join(SOCRATA_FIXTURES, 'austin-2025-11-20.json'), 'utf8');
    const austin = await intake('socrata-austin', () => text(rows));
    for (const row of JSON.parse(rows) as { voter_name: string }[]) {
      expect(austin.raw).not.toContain(row.voter_name);
    }
  });

  it('a slug of an unknown registry entry exits 2, and an API refusal writes no report', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    for (const client of ['civicclerk-fixture-city', 'socrata-fixture-city']) {
      const result = await runLocalIntakeWithResult(ctx, {
        client,
        out: join(work, 'out'),
        saveFixtures: false,
        repoRoot: join(work, 'repo'),
      });
      expect(result).toMatchObject({ exitCode: 2, reason: 'not_in_registry', report: null });
    }
    expect(fetcher.requests).toEqual([]);
    const token = await legistarErrorAnswer('token_required');
    const refused = harness((url) => (clientOf(url) === 'fixture-city' ? token : undefined));
    const result = await runLocalIntakeWithResult(refused.ctx, {
      client: 'fixture-city',
      out: join(work, 'refused'),
      saveFixtures: true,
      repoRoot: join(work, 'repo'),
    });
    expect(result).toMatchObject({ exitCode: 1, reason: 'token_required', report: null });
    expect(intakeLines(result, true)).toEqual(['records-local --intake: failed=token_required']);
    await expect(readFile(join(work, 'refused', INTAKE_FILE), 'utf8')).rejects.toThrow();
  });
});
