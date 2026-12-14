import { describe, expect, it } from 'vitest';
import { BCommitteeMembershipSchema, BLegislativeCommitteeSchema } from './committees.ts';
import { FILE_FIRST_REVISION } from './manifest.ts';

describe('legislative committee bundle schemas', () => {
  it('accepts valid committee and membership rows', () => {
    const committee = BLegislativeCommitteeSchema.parse({
      source_key: 'openstates:ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb',
      state: 'TX',
      chamber: 'lower',
      name: 'Appropriations',
      parent_key: null,
      website: 'https://house.texas.gov/committees/committee/030',
      source_url: 'https://capitol.texas.gov/Committees/CommitteesMbrs.aspx?Chamber=H',
    });
    expect(committee.chamber).toBe('lower');

    const membership = BCommitteeMembershipSchema.parse({
      source_key:
        'openstates:ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb|openstates:ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616',
      committee_key: 'openstates:ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb',
      person_key: 'openstates:ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616',
      role: 'chair',
    });
    expect(membership.role).toBe('chair');
  });

  it('rejects non-https links and mismatched membership source_key', () => {
    expect(
      BLegislativeCommitteeSchema.safeParse({
        source_key: 'openstates:ocd-organization/1',
        state: 'TX',
        chamber: 'lower',
        name: 'Appropriations',
        parent_key: null,
        website: 'http://house.texas.gov/',
        source_url: null,
      }).success,
    ).toBe(false);

    expect(
      BCommitteeMembershipSchema.safeParse({
        source_key: 'wrong|key',
        committee_key: 'openstates:ocd-organization/1',
        person_key: 'openstates:ocd-person/2',
        role: 'member',
      }).success,
    ).toBe(false);
  });

  it('first appears in revision 17', () => {
    expect(FILE_FIRST_REVISION.legislative_committees).toBe(17);
    expect(FILE_FIRST_REVISION.committee_memberships).toBe(17);
  });
});
