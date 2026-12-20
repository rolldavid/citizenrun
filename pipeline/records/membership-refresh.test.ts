import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { loadRecordsBodies } from '../lib/data-files-records.ts';
import { dataDir } from '../lib/paths.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { StageMeta } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { publishFixtureFullBundle } from './own-words.fixtures.ts';
import { readPeopleRows } from './own-words-people.ts';
import { runDailyPlan } from './daily-plan.ts';
import { membershipInputs, membershipCheck, needsMembershipRefresh } from './membership-refresh.ts';

const now = '2026-12-21T00:00:00.000Z';
const earlier = '2026-12-19T00:00:00.000Z';
const bodies = loadRecordsBodies(dataDir()) ?? [];
const home = {
  key: 'nc-house',
  state: 'NC',
  scope: 'NC',
  office_type_ids: ['state-house'],
  jurisdiction: null,
};
const city = {
  key: 'ny-city-votes',
  state: 'NY',
  scope: 'NY',
  office_type_ids: ['city-council'],
  jurisdiction: 'census:000001',
};
const person = {
  source_key: 'fixture',
  name: 'Fixture Member',
  last_name: 'Member',
  party: null,
  website: null,
};
const holder = {
  person_key: person.source_key,
  office_key: 'house-01',
  since: '2025-01-01',
  until: null,
  term_end: '2027-01-01',
};
const office = {
  source_key: holder.office_key,
  office_type_id: 'state-house',
  jurisdiction_key: 'state:NC',
  term_years: 2,
};
const rows = { people: [person], officeholders: [holder], offices: [office] };
function meta(stage: StageMeta['stage'], date: string): StageMeta {
  return {
    stage,
    state: 'NC',
    started_at: date,
    finished_at: date,
    run_id: 'test',
    git_sha: null,
    files: [],
    checks: [],
    datasets: {},
  };
}
const ingest = meta('s13-records-openstates', earlier);
const output = meta('s13-records', now);
describe('rebuilding stored votes when the people edition changes', () => {
  it('covers exact districts, service windows and identities independently of the edition name', () => {
    const original = membershipInputs(rows, [home, city]);
    const change = membershipInputs({ ...rows, people: [{ ...person, party: 'fixture-party' }] }, [
      city,
      home,
    ]);
    expect(change.get('NC')).not.toBe(original.get('NC'));
    expect(change.get('NY')).toBe(original.get('NY'));
    expect(membershipInputs({ ...rows, officeholders: [] }, [home]).get('NC')).not.toBe(
      original.get('NC'),
    );
    for (const key of ['since', 'until', 'term_end']) {
      const changed = membershipInputs(
        { ...rows, officeholders: [{ ...holder, [key]: '2026-11-02' }] },
        [home],
      );
      expect(changed.get('NC')).not.toBe(original.get('NC'));
    }
    const localOffice = {
      ...office,
      source_key: 'other',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:000002',
    };
    const expanded = {
      ...rows,
      offices: [office, localOffice],
      officeholders: [holder, { ...holder, office_key: 'other' }],
    };
    expect(membershipInputs(expanded, [home, city])).toEqual(original);
    const moved = {
      ...expanded,
      offices: [{ ...localOffice, jurisdiction_key: 'census:000001' }, office],
    };
    const changed = membershipInputs(moved, [city, home]);
    expect(changed.get('NY')).not.toBe(original.get('NY'));
    expect(changed.get('NC')).toBe(original.get('NC'));
    expect(
      membershipInputs({ ...moved, officeholders: [...moved.officeholders].reverse() }, [
        home,
        city,
      ]),
    ).toEqual(changed);
    expect(membershipCheck(original, 'NC').detail).toMatch(/^v1:[a-f0-9]{64}$/u);
    expect(() => membershipCheck(original, 'OH')).toThrow();
  });
  it('seeds a missing comparison once, repeats on changed inputs and retains scope checks', () => {
    const marker = membershipCheck(membershipInputs(rows, [home]), 'NC');
    const marked = { ...output, checks: [marker] };
    expect(needsMembershipRefresh('NC', marker.detail, output, ingest)).toBe(true);
    expect(needsMembershipRefresh('NC', marker.detail, null, ingest)).toBe(true);
    expect(needsMembershipRefresh('NC', marker.detail, marked, ingest)).toBe(false);
    expect(needsMembershipRefresh('NC', 'different', marked, ingest)).toBe(true);
    expect(
      needsMembershipRefresh('NC', marker.detail, marked, {
        ...ingest,
        finished_at: '2026-12-21T00:00:01.000Z',
      }),
    ).toBe(true);
    for (const invalid of [
      null,
      { ...ingest, state: 'NY' },
      { ...ingest, checks: [{ ...marker, passed: false }] },
    ]) {
      expect(needsMembershipRefresh('NC', marker.detail, output, invalid)).toBe(false);
    }
    expect(needsMembershipRefresh('NY', marker.detail, output, ingest)).toBe(false);
  });
  it('schedules storage-only work without spending an upstream request or looping after a successful comparison', async () => {
    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now });
    const publish = (s: StageMeta) =>
      bucket.putJson(bucketKeys.stageMeta(s.stage, s.state), s, StageMetaSchema);
    const run = () =>
      runDailyPlan(
        ctx,
        new Map(),
        bodies.filter((b) => b.scope === 'NC'),
      );
    await publish(ingest);
    expect((await run()).build).toEqual([]);
    await publishFixtureFullBundle(bucket);
    await publish(output);
    expect(await run()).toMatchObject({ states: [], build: ['NC'] });
    const checks = [membershipCheck(membershipInputs(await readPeopleRows(ctx), bodies), 'NC')];
    await publish({ ...output, checks });
    expect((await run()).build).toEqual([]);
  });
});
