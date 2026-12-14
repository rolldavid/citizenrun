import { describe, expect, it } from 'vitest';
import { parseCommittee } from './openstates-committees.ts';

const SAMPLE = `
id: ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb
jurisdiction: ocd-jurisdiction/country:us/state:tx/government
classification: committee
name: Appropriations
chamber: lower
links:
- url: http://insecure.example/ignore
- url: https://house.texas.gov/committees/committee/030
sources:
- url: https://capitol.texas.gov/Committees/CommitteesMbrs.aspx?Chamber=H
members:
- name: Fixture Chair
  role: member
  person_id: ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616
- name: Fixture Chair
  role: chair
  person_id: ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616
- name: Unlinked Person
  role: member
- name: Fixture Member
  role: vice chair
  person_id: ocd-person/93379bbe-5fb3-400f-853a-d0b3553e7772
`;

describe('parseCommittee', () => {
  it('extracts committee metadata, https links, and deduplicated linked members keeping leadership role', () => {
    const parsed = parseCommittee(SAMPLE, 'tx');
    expect(parsed).toEqual({
      id: 'ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb',
      state: 'TX',
      chamber: 'lower',
      name: 'Appropriations',
      parentId: null,
      website: 'https://house.texas.gov/committees/committee/030',
      sourceUrl: 'https://capitol.texas.gov/Committees/CommitteesMbrs.aspx?Chamber=H',
      members: [
        { personId: 'ocd-person/93379bbe-5fb3-400f-853a-d0b3553e7772', role: 'vice chair' },
        { personId: 'ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616', role: 'chair' },
      ],
    });
  });

  it('rejects committees with invalid chamber or id', () => {
    expect(parseCommittee('id: bad\nname: X\nchamber: lower\n', 'tx')).toBeNull();
    expect(
      parseCommittee(
        'id: ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb\nname: X\nchamber: executive\n',
        'tx',
      ),
    ).toBeNull();
  });
});
