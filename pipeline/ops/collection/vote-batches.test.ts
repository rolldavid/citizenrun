import { describe, expect, it } from 'vitest';
import {
  batchSummary,
  checkBatches,
  voteBatchKey,
  voteBatchPath,
  voteBatches,
  VoteBatchesSchema,
} from './vote-batches.ts';
import { emptyRouting } from './vote-routing.ts';
import { holderSignals } from './holder-signals.ts';

const call = {
  source_key: 'fixture:vote',
  body_key: 'ky-house',
  measure_key: 'fixture:bill',
  version_key: 'fixture:version',
  session: '2026 regular',
  motion_text: 'Pass this bill',
  vote_date: '2026-03-10',
  kind: 'passage' as const,
  not_counted_reason: null,
};
const pins = {
  schema: 1 as const,
  day: '2026-04-19',
  full: '20260418T000000Z-full',
  records: '20260419T001000Z-records',
};
describe('one review for repeated evidence in the same body and session', () => {
  it('uses one lookup for two dates while counting each call and actual choice independently', () => {
    function build(reverse: boolean) {
      const work = voteBatches();
      const list = [
        call,
        {
          ...call,
          source_key: 'fixture:second',
          vote_date: '2026-03-08',
          measure_key: 'fixture:different',
        },
      ];
      for (const r of reverse ? list.reverse() : list) {
        const count = work.register(r, 'unknownMotion');
        count?.();
        if (r === call) count?.();
      }
      work.register({ ...call, source_key: 'fixture:uncounted' }, 'unknownMotion');
      expect(work.register(call, 'otherMotion')).toBeUndefined();
      return VoteBatchesSchema.parse({ ...pins, packets: work.rows() });
    }
    const report = build(false);
    expect(build(true)).toEqual(report);
    expect(report.packets).toMatchObject([
      { first: '2026-03-08', last: '2026-03-10', calls: 2, choices: 3 },
    ]);
    expect(batchSummary(report)).toContain('Motion wording | 1 | 2 | 3 |');
    expect(JSON.stringify(report)).not.toMatch(/fixture|Pass this bill|regular/);
    expect(voteBatchPath(report)).toContain(
      '/2026-04-19/' + pins.full + '_' + pins.records + '.json',
    );
    expect(() => {
      checkBatches(report, [{ votes: [{ routing: { ...emptyRouting(), unknownMotion: 3 } }] }]);
    }).not.toThrow();
    expect(() => {
      checkBatches(report, []);
    }).toThrow('unknownMotion');
    expect(() => {
      checkBatches(report, [
        { votes: [{ routing: { ...emptyRouting(), unknownMotion: 3, needVersion: 1 } }] },
      ]);
    }).toThrow('needVersion');
    expect(VoteBatchesSchema.safeParse({ ...report, day: '2026-03-09' }).success).toBe(false);
    expect(
      VoteBatchesSchema.safeParse({ ...report, packets: report.packets.concat(report.packets) })
        .success,
    ).toBe(false);
  });
  it('isolates chambers, sessions and exact wording and never pools missing context', () => {
    const keys = [
      call,
      { ...call, body_key: 'ky-senate' },
      { ...call, session: '2026 special' },
      { ...call, motion_text: 'Pass this bill as amended' },
      { ...call, session: '' },
      { ...call, session: '', source_key: 'b' },
      { ...call, motion_text: '' },
      { ...call, motion_text: '', source_key: 'b' },
    ].map((r) => voteBatchKey(r, 'unknownMotion'));
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('shares bill research but never conflates different versions for topics or approvals', () => {
    const other = { ...call, version_key: 'fixture:new' };
    for (const reason of ['needVersion', 'changedText'] as const)
      expect(voteBatchKey(call, reason)).toBe(voteBatchKey(other, reason));
    for (const reason of ['needTopic', 'needAudit'] as const) {
      expect(voteBatchKey(call, reason)).not.toBe(voteBatchKey(other, reason));
      expect(() => voteBatchKey({ ...call, version_key: null }, reason)).toThrow('exact text');
    }
    expect(voteBatchKey(call, 'needTopic')).not.toBe(voteBatchKey(call, 'needAudit'));
    expect(voteBatchKey(call, 'needVersion')).not.toBe(voteBatchKey(call, 'changedText'));
  });
  it('only queues eligible assigned yes or no votes and withholds audits missing a start date', () => {
    const data = holderSignals(pins.day);
    for (const [person_key, since] of [
      ['one', '2026-01-01'],
      ['two', null],
      ['three', '2026-03-11'],
      ['four', '2026-01-01'],
    ] as const) {
      const office_key = 'office-' + person_key;
      data.holder({ office_key, person_key, since, until: null }, 'KY');
      data.person({ source_key: person_key, website: null, party: null, photo: null });
      data.member({
        office_key,
        person_key,
        first_day: '2026-01-01',
        last_day: null,
        is_current: true,
        body_key: call.body_key,
      });
    }
    data.label({
      measure_key: call.measure_key,
      version_key: call.version_key,
      issue_id: 'economy',
      status: 'tagged',
      method: 'tag_only',
      audited_on: null,
    });
    data.call(call);
    for (const person_key of ['one', 'two', 'three', 'four', 'absent'])
      data.vote({
        roll_call_key: call.source_key,
        person_key,
        option: person_key === 'four' ? 'present' : 'no',
      });
    const report = VoteBatchesSchema.parse({ ...pins, packets: data.batches() });
    expect(report.packets).toMatchObject([{ reason: 'needAudit', calls: 1, choices: 1 }]);
    checkBatches(report, data.rows());
  });
});
