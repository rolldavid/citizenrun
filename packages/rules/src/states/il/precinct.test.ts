import { describe, expect, it } from 'vitest';
import { PRECINCT_COMMITTEEPERSON } from '../../__fixtures__/il/offices.ts';
import { fixtureOffice } from '../../testing/check-fixtures.ts';
import { ilBaseRules } from './base.ts';

const office = {
  ...fixtureOffice('IL', PRECINCT_COMMITTEEPERSON, 'il-precinct'),
  countyGeoid: '17167',
};
const contest = { date: '2028-03-21', kind: 'primary', party: 'republican' } as const;

describe('Illinois precinct committeeperson petitions', () => {
  it.each([
    ['2026-03-17', '2025-11-03'],
    ['2028-03-21', '2027-11-08'],
  ])('assigns the ten-signature minimum only to the %s primary petition', (date, due) => {
    for (const party of ['democratic', 'republican']) {
      const [primary, writeIn] = ilBaseRules.filingTracks({
        office,
        contest: { ...contest, date, party },
      });
      expect(primary).toMatchObject({
        track: 'party_primary',
        signatures: {
          value: { kind: 'fixed', count: 10 },
          citation: {
            citation: '10 ILCS 5/7-10(i)',
            quote: expect.stringContaining('primary electors of his or her party for the precinct'),
          },
        },
        petitionDue: { value: due, citation: { citation: '10 ILCS 5/7-12' } },
        fee: { value: { kind: 'none' } },
        alternatives: [],
      });
      expect(writeIn).toMatchObject({
        track: 'write_in',
        signatures: { value: { kind: 'none' } },
        petitionDue: null,
      });
    }
  });

  it('does not apply precinct signatures to Cook, missing geography, or a different office', () => {
    for (const change of [
      { state: 'WI' },
      { countyGeoid: '17031' },
      { countyGeoid: null },
      { countyGeoid: '18001' },
      { templateKey: 'ward-or-township-committeeperson' },
      { officeTypeId: 'party-committee' },
      { schedule: 'il_party_ward_township' },
      { partisan: false },
    ]) {
      const [track] = ilBaseRules.filingTracks({ office: { ...office, ...change }, contest });
      expect(track).toMatchObject({ signatures: null, petitionDue: null });
    }
  });

  it('requires the matching established party and actual general primary date', () => {
    for (const change of [
      { date: '2027-03-16' },
      { date: '2028-03-14' },
      { party: null },
      { party: 'other' },
    ]) {
      const [track] = ilBaseRules.filingTracks({ office, contest: { ...contest, ...change } });
      expect(track).toMatchObject({ signatures: null, petitionDue: null });
    }
  });
});
