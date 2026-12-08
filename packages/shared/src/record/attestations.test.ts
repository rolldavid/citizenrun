import { describe, expect, it } from 'vitest';
import {
  ATTESTATION_CODES,
  REQUIRED_ATTESTATIONS,
  isAttestationCode,
  requiredAttestFor,
  requiredAttestForScopeRule,
} from './attestations.ts';

describe('attestations', () => {
  it('the codes are the four', () => {
    expect([...ATTESTATION_CODES].sort()).toEqual([
      'fairness',
      'owner_reviews',
      'queues_reviewed',
      'spike22',
    ]);
    for (const code of ['spike22', 'fairness', 'queues_reviewed', 'owner_reviews']) {
      expect(isAttestationCode(code)).toBe(true);
    }
    expect(isAttestationCode('rq3')).toBe(false);
    expect(isAttestationCode('notice_sent')).toBe(false);
  });

  it('funding_on needs owner_reviews', () => {
    expect(requiredAttestFor('funding_on')).toEqual(['owner_reviews']);
  });

  it('records_on needs none', () => {
    expect(requiredAttestFor('records_on')).toEqual([]);
  });

  it('topic_lines_on needs queues_reviewed', () => {
    expect(requiredAttestFor('topic_lines_on')).toEqual(['queues_reviewed']);
  });

  it('directions needs spike22 and fairness', () => {
    expect(requiredAttestForScopeRule('directions')).toEqual(['spike22', 'fairness']);
  });

  it('lists needs none, Louisiana included', () => {
    expect(requiredAttestForScopeRule('lists')).toEqual([]);
  });

  it('the table names the three switches and the two scope rules', () => {
    expect(Object.keys(REQUIRED_ATTESTATIONS).sort()).toEqual([
      'directions',
      'funding_on',
      'lists',
      'records_on',
      'topic_lines_on',
    ]);
  });

  it('a flag the table does not name needs nothing', () => {
    expect(requiredAttestFor('signups_open')).toEqual([]);
    expect(requiredAttestFor('candidate_tools')).toEqual([]);
    expect(requiredAttestFor('toString')).toEqual([]);
  });
});
