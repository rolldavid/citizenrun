import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import {
  CLASSIFIER_FIELDS,
  CLASSIFIER_RECORD_TYPES,
  DROPPED_FIELD_PATTERNS,
  KEPT_FIELDS,
  SUMMARY_FIELDS,
  isDroppedField,
} from './kept-fields.ts';
import { fieldsFor, loadFecMapping } from './mapping.ts';

describe('the classifier fields', () => {
  it('every text the classifier callback reads is a dropped field and none is kept', () => {
    const kept = new Set(Object.values(KEPT_FIELDS).flatMap((fields) => Object.values(fields)));
    // An organisation's name as filed is not a person's text; it is read only to name an
    // individual row's contributor and is never kept either.
    expect(kept.has(CLASSIFIER_FIELDS.organisationName)).toBe(false);
    for (const key of [
      'lastName',
      'firstName',
      'middleName',
      'zip',
      'employer',
      'occupation',
    ] as const) {
      expect(isDroppedField(CLASSIFIER_FIELDS[key]), key).toBe(true);
      expect(kept.has(CLASSIFIER_FIELDS[key]), key).toBe(false);
    }
  });

  it('the mapping names every classifier field for each record type it reads', () => {
    const mapping = loadFecMapping(repoRoot());
    for (const recordType of [
      ...CLASSIFIER_RECORD_TYPES.individual,
      ...CLASSIFIER_RECORD_TYPES.organisation,
    ]) {
      for (const version of ['8.1', '8.2', '8.3', '8.4', '8.5']) {
        const names = fieldsFor(mapping, recordType, version) ?? [];
        for (const name of Object.values(CLASSIFIER_FIELDS)) {
          expect(names, `${recordType} ${version} ${name}`).toContain(name);
        }
      }
    }
  });
});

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
