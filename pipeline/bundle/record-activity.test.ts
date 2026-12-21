import { gzipSync } from 'node:zlib';
import { RECORD_ACTIVITY_DAYS } from '@citizenrun/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { RECORDS_STAGE } from '../records/bundle-rows.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext, memoryBucket, writeStageOutput } from '../testing/filings.ts';
import { readRecordActivity } from './inputs.ts';
import {
  RECORD_ACTIVITY_ON,
  bodyOfOffice,
  recordActivity,
  windowStart,
  withRecordActivity,
} from './record-activity.ts';
import type {
  RecordActivityInput,
  RecordActivityLabel,
  RecordActivityOffice,
  RecordActivityRecords,
  RecordActivityRollCall,
  RecordBodyRef,
} from './record-activity.ts';
import { office, power } from './testing/rows.ts';

const TODAY = '2026-12-16';
const BODY = 'zz-house';

function call(measureKey: string, date: string, bodyKey = BODY): RecordActivityRollCall {
  return { bodyKey, date, measureKey };
}

function label(measureKey: string, issueId: string, withdrawn = false): RecordActivityLabel {
  return { measureKey, issueId, withdrawn };
}

function seat(slug: string, issueIds: readonly string[], bodyKey: string | null = BODY) {
  return { slug, bodyKey, issueIds } satisfies RecordActivityOffice;
}

function body(key: string, extra: Partial<RecordBodyRef> = {}): RecordBodyRef {
  return {
    source_key: key,
    state: 'ZZ',
    office_type_ids: ['state-house'],
    jurisdiction_key: null,
    sort: 1,
    ...extra,
  };
}

describe('recordActivity', () => {
  it('is written in every build', () => {
    expect(RECORD_ACTIVITY_ON).toBe(true);
    expect(RECORD_ACTIVITY_DAYS).toBe(730);
  });

  it('counts distinct roll calls in 730 days on tagged measures', () => {
    const start = windowStart(TODAY);
    expect(start).toBe('2024-12-16');
    const counts = recordActivity({
      offices: [seat('zz-house-1', ['rent-housing', 'climate'])],
      rollCalls: [
        // Two roll calls on one measure count twice; one tagged with both issues counts once.
        call('m-rent', '2026-03-01'),
        call('m-rent', '2026-03-02'),
        call('m-both', '2025-06-01'),
        // The first day of the window counts; the day before it and a day after today do not.
        call('m-climate', start),
        call('m-climate', '2024-12-15'),
        call('m-climate', '2026-12-17'),
        // An untagged measure, a measure of another issue and another body's roll call do not count.
        call('m-untagged', '2026-01-01'),
        call('m-schools', '2026-01-01'),
        call('m-rent', '2026-01-01', 'zz-senate'),
      ],
      labels: [
        label('m-rent', 'rent-housing'),
        label('m-both', 'rent-housing'),
        label('m-both', 'climate'),
        label('m-climate', 'climate'),
        label('m-schools', 'schools'),
      ],
      today: TODAY,
    });
    expect([...counts]).toEqual([['zz-house-1', 4]]);
  });

  it('a withdrawn label does not count', () => {
    const input = (withdrawn: boolean): RecordActivityInput => ({
      offices: [seat('zz-house-1', ['rent-housing'])],
      rollCalls: [call('m-rent', '2026-03-01'), call('m-mixed', '2026-03-01')],
      labels: [
        label('m-rent', 'rent-housing', withdrawn),
        // A measure keeps counting while another of its labels of the issue stands.
        label('m-mixed', 'rent-housing', true),
        label('m-mixed', 'rent-housing'),
      ],
      today: TODAY,
    });
    expect(recordActivity(input(false)).get('zz-house-1')).toBe(2);
    expect(recordActivity(input(true)).get('zz-house-1')).toBe(1);
  });

  it('every seat of a body gets the same count', () => {
    const counts = recordActivity({
      offices: [
        seat('zz-house-1', ['rent-housing']),
        seat('zz-house-2', ['rent-housing']),
        seat('zz-house-3', ['rent-housing']),
        // A seat with no issue the measures carry has a count of 0; a seat in no body has none.
        seat('zz-house-4', ['schools']),
        seat('zz-county-clerk', ['rent-housing'], null),
      ],
      rollCalls: [call('m-rent', '2026-03-01'), call('m-rent', '2026-04-01')],
      labels: [label('m-rent', 'rent-housing')],
      today: TODAY,
    });
    expect(counts.get('zz-house-1')).toBe(2);
    expect(counts.get('zz-house-2')).toBe(2);
    expect(counts.get('zz-house-3')).toBe(2);
    expect(counts.get('zz-house-4')).toBe(0);
    expect(counts.has('zz-county-clerk')).toBe(false);
  });

  it('the input type has no member, option, direction or party field', () => {
    type Keys<T> = T extends readonly (infer Row)[] ? keyof Row : keyof T;
    expectTypeOf<keyof RecordActivityInput>().toEqualTypeOf<
      'offices' | 'rollCalls' | 'labels' | 'today'
    >();
    expectTypeOf<Keys<RecordActivityInput['offices']>>().toEqualTypeOf<
      'slug' | 'bodyKey' | 'issueIds'
    >();
    expectTypeOf<Keys<RecordActivityInput['rollCalls']>>().toEqualTypeOf<
      'bodyKey' | 'date' | 'measureKey'
    >();
    expectTypeOf<Keys<RecordActivityInput['labels']>>().toEqualTypeOf<
      'measureKey' | 'issueId' | 'withdrawn'
    >();
    expectTypeOf<keyof RecordActivityRecords>().toEqualTypeOf<
      'today' | 'bodies' | 'rollCalls' | 'labels'
    >();
  });
});

describe('bodyOfOffice', () => {
  it('follows the office rule: type, then state and jurisdiction where the body sets them', () => {
    const house = office('zz-house-1', { office_type_id: 'state-house' });
    expect(bodyOfOffice(house, 'ZZ', [body('zz-house')])).toBe('zz-house');
    expect(bodyOfOffice(house, 'YY', [body('zz-house')])).toBeNull();
    expect(
      bodyOfOffice(house, 'ZZ', [body('zz-house', { office_type_ids: ['state-senate'] })]),
    ).toBeNull();
    // A congressional body has no state: every state's seat of its type sits in it.
    const congress = office('zz-us-house-1', { office_type_id: 'us-house' });
    const usHouse = body('us-house', { state: null, office_type_ids: ['us-house'] });
    expect(bodyOfOffice(congress, 'ZZ', [usHouse])).toBe('us-house');
    // A local body is its jurisdiction's.
    const council = office('zz-council-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'place:9900001',
    });
    const local = body('legistar:zz', {
      office_type_ids: ['city-council'],
      jurisdiction_key: 'place:9900001',
    });
    expect(bodyOfOffice(council, 'ZZ', [local])).toBe('legistar:zz');
    expect(
      bodyOfOffice({ ...council, jurisdiction_key: 'place:9900002' }, 'ZZ', [local]),
    ).toBeNull();
    // Of two bodies, the first by sort.
    expect(bodyOfOffice(house, 'ZZ', [body('zz-b', { sort: 2 }), body('zz-a', { sort: 3 })])).toBe(
      'zz-b',
    );
  });
});

describe('withRecordActivity', () => {
  it("sets each seated office's count from its powers' issues and leaves the others as they were", () => {
    const house = office('zz-house-1', { office_type_id: 'state-house' });
    const clerk = office('zz-county-clerk');
    const records: RecordActivityRecords = {
      today: TODAY,
      bodies: [body('zz-house')],
      rollCalls: [call('m-rent', '2026-03-01'), call('m-water', '2026-03-02')],
      labels: [label('m-rent', 'rent-housing'), label('m-water', 'water-land')],
    };
    const out = withRecordActivity(
      [house, clerk],
      [power('zz-house-1', 'rent-tenant-rules'), power('zz-county-clerk', 'rent-tenant-rules')],
      'ZZ',
      records,
      [
        { id: 'rent-tenant-rules', issues: ['rent-housing'] },
        { id: 'zoning-land-use', issues: ['water-land'] },
      ],
    );
    expect(out[0]).toEqual({ ...house, record_activity: 1 });
    expect(out[1]).toBe(clerk);
    expect(Object.hasOwn(out[1] ?? {}, 'record_activity')).toBe(false);
  });
});

describe('readRecordActivity', () => {
  /** A records output of `scope` whose rows carry every field a member vote, a direction and a party could. */
  async function writeRecords(bucket: ReturnType<typeof memoryBucket>, scope: string) {
    const bodyKey = `${scope.toLowerCase()}-house`;
    await writeStageOutput(bucket, RECORDS_STAGE, scope, {
      record_bodies: [
        {
          source_key: bodyKey,
          state: scope,
          office_type_ids: ['state-house'],
          jurisdiction_key: null,
          sort: 1,
          composition: { r_for_d_against: 3, d_for_r_against: 1 },
        },
      ],
      roll_calls: [
        {
          source_key: `${bodyKey}:1`,
          body_key: bodyKey,
          measure_key: 'm-rent',
          vote_date: '2026-03-01',
          yes_count: 60,
          no_count: 40,
          party_tallies: [{ party: 'fixture_party', yes: 60, no: 0 }],
        },
        {
          source_key: `${bodyKey}:1`,
          body_key: bodyKey,
          measure_key: 'm-rent',
          vote_date: '2026-03-01',
          yes_count: 60,
          no_count: 40,
          party_tallies: null,
        },
      ],
      measure_labels: [
        { measure_key: 'm-rent', issue_id: 'rent-housing', status: 'audited', yes_means: 'for' },
        { measure_key: 'm-old', issue_id: 'climate', status: 'withdrawn', yes_means: 'against' },
      ],
      member_votes: [
        { roll_call_key: `${bodyKey}:1`, person_key: 'fixture:person', option: 'yes' },
      ],
    });
  }

  it('reads only the keys, dates and issues of each scope, and no member, option, direction or party', async () => {
    const bucket = memoryBucket();
    await writeRecords(bucket, 'ZZ');
    const ctx = filingsRunContext({ bucket, now: '2026-12-16T12:00:00.000Z' });
    const read = await readRecordActivity(ctx, ['US', 'ZZ']);
    expect(read).toEqual({
      today: '2026-12-16',
      bodies: [
        {
          source_key: 'zz-house',
          state: 'ZZ',
          office_type_ids: ['state-house'],
          jurisdiction_key: null,
          sort: 1,
        },
      ],
      rollCalls: [{ bodyKey: 'zz-house', date: '2026-03-01', measureKey: 'm-rent' }],
      labels: [
        { measureKey: 'm-rent', issueId: 'rent-housing', withdrawn: false },
        { measureKey: 'm-old', issueId: 'climate', withdrawn: true },
      ],
    });
    const text = JSON.stringify(read);
    for (const word of ['party', 'option', 'yes_means', 'person', 'composition', 'count']) {
      expect(text).not.toContain(word);
    }
  });

  it('a scope whose output does not read is left out and logged; none at all reads as null', async () => {
    const bucket = memoryBucket();
    await writeRecords(bucket, 'ZZ');
    await writeRecords(bucket, 'YY');
    await bucket.putBytes(
      bucketKeys.stageOut(RECORDS_STAGE, 'YY', 'roll_calls.ndjson.gz'),
      gzipSync(Buffer.from('{"source_key":"yy-house:2"}\n')),
      'application/gzip',
    );
    const logger = captureLogger();
    const ctx = filingsRunContext({ bucket, now: '2026-12-16T12:00:00.000Z', log: logger.log });
    const read = await readRecordActivity(ctx, ['YY', 'ZZ']);
    expect(read?.bodies.map((row) => row.source_key)).toEqual(['zz-house']);
    expect(logger.lines.map((line) => line.parsed['msg'] ?? line.parsed['event'])).toContain(
      'bundle.record_activity_unreadable',
    );
    expect(await readRecordActivity(ctx, ['XX'])).toBeNull();
  });
});
