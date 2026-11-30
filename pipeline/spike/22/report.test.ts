import { describe, expect, it } from 'vitest';
import type { RollCallFacts } from '../../records/select.ts';
import { RollCallFactsSchema } from './report.ts';

const FACTS: RollCallFacts = {
  key: 'senate:119:2:5',
  measureKey: 'congress:119:sjres:98',
  body: 'us-senate',
  date: '2026-01-08',
  question: 'On the Motion to Discharge',
  kind: 'fast_track',
  yesRelation: 'for_measure',
  fastTrackStatute: 'war_powers',
  ruleId: 'senate-discharge-war-powers',
  yes: 52,
  no: 47,
  contest: 'contested',
  isDecidingVote: true,
  twoDecidingKinds: true,
  versionCode: 'is',
  storedReason: 'two_deciding_kinds',
  bodyPassed: false,
};

describe('the roll-call file the report reads', () => {
  it('reads back the facts select wrote, field for field', () => {
    expect(RollCallFactsSchema.parse(JSON.parse(JSON.stringify(FACTS)))).toEqual(FACTS);
  });

  it('refuses a row with a field it does not know or a kind outside the vocabulary', () => {
    expect(() => RollCallFactsSchema.parse({ ...FACTS, party: 'x' })).toThrow();
    expect(() => RollCallFactsSchema.parse({ ...FACTS, kind: 'other' })).toThrow();
  });
});
