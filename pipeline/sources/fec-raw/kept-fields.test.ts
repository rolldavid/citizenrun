import { describe, expect, it } from 'vitest';
import {
  DROPPED_FIELD_PATTERNS,
  KEPT_FIELDS,
  SUMMARY_FIELDS,
  isDroppedField,
} from './kept-fields.ts';

describe('the kept and dropped fields', () => {
  it('no kept field but the earmark texts is a dropped field', () => {
    for (const [type, fields] of Object.entries(KEPT_FIELDS)) {
      for (const [kept, name] of Object.entries(fields)) {
        expect(isDroppedField(name), `${type}.${kept}`).toBe(
          kept === 'memoText' || kept === 'purposeText',
        );
      }
    }
    expect(KEPT_FIELDS.F3X).toBe(SUMMARY_FIELDS);
  });

  it('names, addresses, work and free text are dropped; ids, codes and amounts are not', () => {
    for (const name of [
      'contributor_last_name',
      'treasurer_first_name',
      'custodian_middle_name',
      'payee_street_1',
      'conduit_street1',
      'contributor_city',
      'state',
      'contributor_state',
      'contributor_zip_code',
      'contributor_employer',
      'lobbyist_registrant_occupation',
      'treasurer_telephone',
      'committee_email',
      'memo_text_description',
      'memo_text',
      'expenditure_purpose_descrip',
      'purpose_of_debt_or_obligation',
      'text',
    ]) {
      expect(isDroppedField(name), name).toBe(true);
    }
    for (const name of [
      'beneficiary_committee_fec_id',
      'candidate_state',
      'election_state',
      'committee_name',
      'expenditure_amount',
      'memo_code',
      'entity_type',
    ]) {
      expect(isDroppedField(name), name).toBe(false);
    }
    expect(DROPPED_FIELD_PATTERNS.length).toBeGreaterThan(10);
  });
});
