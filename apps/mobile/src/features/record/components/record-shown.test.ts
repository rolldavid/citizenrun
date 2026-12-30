import { describe, expect, it } from 'vitest';

import * as fixtures from '../view-models/record-section.fixtures';
import type { RecordSectionData, RecordSectionModel } from '../view-models/record-section.types';
import { recordHolds } from './record-shown';

function dataOf(model: RecordSectionModel): RecordSectionData {
  if (model?.status !== 'ready') throw new Error('expected a ready fixture');
  return model.data;
}

const BARE = dataOf(fixtures.recordNoRecordedVotes);

describe('what a record without votes holds', () => {
  it('is nothing where it only says why there are none', () => {
    expect(recordHolds(BARE)).toBe(false);
    const service = dataOf(fixtures.recordCommittees).service;
    if (service === null) throw new Error('the fixture has committees');
    expect(recordHolds({ ...BARE, service: { ...service, committees: [], attendance: [] } })).toBe(
      false,
    );
  });

  it('is something with a committee, an attendance, an act or a document', () => {
    for (const { service } of [fixtures.recordCommittees, fixtures.recordAttendance].map(dataOf)) {
      expect(service).not.toBeNull();
      expect(recordHolds({ ...BARE, service })).toBe(true);
    }
    expect(recordHolds(dataOf(fixtures.recordExecutiveGovernor))).toBe(true);
    const { documents } = dataOf(fixtures.recordDocuments);
    expect(recordHolds({ ...BARE, documents })).toBe(true);
  });
});
