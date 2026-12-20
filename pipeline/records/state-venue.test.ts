import { describe, expect, it } from 'vitest';
import { stateVenue } from './state-venue.ts';

const roll = {
  kind: 'unknown' as const,
  cross_check: 'openstates' as const,
  body_key: 'nj-house',
  procedure: ['passage'],
  motion_text: '3RDG FINAL PASSAGE',
  yes_count: 40,
  no_count: 36,
  source_url: 'https://www.njleg.state.nj.us/bill',
};
describe('chamber and committee scope', () => {
  it.each([
    ['nj-house', 'www.njleg.state.nj.us', 'Reported favorably out of committee'],
    ['nj-senate', 'www.njleg.state.nj.us', 'Reported out of Senate committee with amendments'],
    ['pa-house', 'www.palegis.us', 'Committee vote (Appropriations): Re-report Bill As Committed'],
    ['tn-house', 'wapp.capitol.tn.gov', 'HOUSE TRANSPORTATION SUBCOMMITTEE: Rec. for pass'],
    ['tn-senate', 'wapp.capitol.tn.gov', 'SENATE JUDICIARY COMMITTEE: Recommended for passage'],
    ['ok-house', 'www.oklegislature.gov', 'Oversight Committee: Do Pass As Amended'],
    ['va-house', 'lis.virginia.gov', 'Subcommittee recommends reporting'],
  ])('does not charge the whole %s for a committee decision', (body_key, host, motion_text) => {
    const row = { ...roll, body_key, motion_text, source_url: 'https://' + host + '/roll' };
    expect(stateVenue(row)).toBe('committee');
    expect(stateVenue({ ...row, source_url: 'https://' + host + '.example/roll' })).not.toBe(
      'committee',
    );
    expect(stateVenue({ ...row, cross_check: 'legistar' })).toBe('no-hold');
  });
  it('respects structured committee evidence and keeps a chamber vote on a conference report', () => {
    expect(stateVenue({ ...roll, procedure: ['committee-passage'] })).toBe('committee');
    expect(stateVenue({ ...roll, kind: 'committee' })).toBe('committee');
    expect(
      stateVenue({
        ...roll,
        body_key: 'mo-house',
        motion_text: 'House Adopts Conference Committee Report (H)',
        yes_count: 110,
      }),
    ).toBe('no-hold');
  });
  it('holds uncertain scope separately, including an apparent vote from the other chamber', () => {
    expect(stateVenue(roll)).toBe('no-hold');
    expect(stateVenue({ ...roll, body_key: 'nj-senate' })).toBe('scope-review');
    expect(stateVenue({ ...roll, body_key: 'ri-senate' })).toBe('scope-review');
    expect(stateVenue({ ...roll, body_key: 'sd-house', yes_count: 4, no_count: 2 })).toBe(
      'scope-review',
    );
    expect(stateVenue({ ...roll, body_key: 'sd-house', yes_count: 38, no_count: 27 })).toBe(
      'no-hold',
    );
    const ny = { ...roll, body_key: 'ny-senate', yes_count: 32, no_count: 28 };
    expect(stateVenue({ ...ny, motion_text: 'Rules Vote' })).toBe('scope-review');
    expect(stateVenue({ ...ny, motion_text: 'Floor Vote - Version: B' })).toBe('no-hold');
    expect(stateVenue({ ...ny, motion_text: 'Floor Vote - Version: B', yes_count: 49 })).toBe(
      'scope-review',
    );
    expect(
      stateVenue({ ...roll, body_key: 'tn-house', motion_text: 'FLOOR VOTE: Motion to concur' }),
    ).toBe('no-hold');
    expect(stateVenue({ ...roll, body_key: 'tn-house', motion_text: 'Other body' })).toBe(
      'scope-review',
    );
  });
});
