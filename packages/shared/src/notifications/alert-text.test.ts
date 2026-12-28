import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import {
  holderVotes,
  newMoneySentence,
  newVoteNote,
  newVoteSentence,
  peopleNamed,
} from './alert-text.ts';

const t = englishT();

function voted(
  option: string,
  measureTitle = 'Fixture Measure Act',
  voteBasis: 'named' | 'tally_derived' = 'named',
): string {
  return newVoteSentence(
    { person: 'Fixture Holder', option, voteBasis, measureNumber: 'H.R. 12', measureTitle },
    t,
  );
}

describe('newVoteSentence', () => {
  it('has a sentence for every option the records hold', () => {
    const says = {
      yes: 'voted yes on',
      no: 'voted no on',
      present: 'voted present on',
      abstain: 'abstained on',
      absent: 'was absent from the vote on',
      excused: 'was excused from the vote on',
      not_voting: 'did not vote on',
    } as const;
    for (const [option, words] of Object.entries(says)) {
      expect(voted(option), option).toBe(`Fixture Holder ${words} H.R. 12 "Fixture Measure Act".`);
    }
  });

  it('says first that a vote is worked out from the result, and an absence taken from the attendance', () => {
    expect(voted('yes', 'Fixture Measure Act', 'tally_derived')).toBe(
      'Worked out from the result: Fixture Holder voted yes on H.R. 12 "Fixture Measure Act".',
    );
    expect(voted('absent', 'Fixture {{person}} Act', 'tally_derived')).toBe(
      'Taken from the attendance: Fixture Holder was absent from the vote on H.R. 12 "Fixture {{person}} Act".',
    );
  });

  it('gives an option it does not know as the record has it', () => {
    expect(voted('paired_yes')).toBe(
      'Fixture Holder is recorded as "paired yes" on H.R. 12 "Fixture Measure Act".',
    );
  });

  it('cuts a long title at 120 characters', () => {
    expect(voted('yes', 'T'.repeat(120))).toContain(`"${'T'.repeat(120)}"`);
    expect(voted('yes', 'T'.repeat(121))).toContain(`"${'T'.repeat(119)}…"`);
  });
});

describe('newVoteNote', () => {
  const vote = { office: 'Fixture County Treasurer', voteDate: '2027-02-26' };

  it('one vote has its day', () => {
    expect(newVoteNote({ ...vote, votes: 1 }, t, 'en')).toBe(
      'Fixture County Treasurer. Vote of Feb 26, 2027.',
    );
  });

  it('several votes have their number and no day', () => {
    expect(newVoteNote({ ...vote, votes: 2 }, t, 'en')).toBe(
      'Fixture County Treasurer. 1 more new vote.',
    );
    expect(newVoteNote({ ...vote, votes: 4 }, t, 'en')).toBe(
      'Fixture County Treasurer. 3 more new votes.',
    );
    expect(newVoteNote({ ...vote, votes: 4, issues: 'Climate and Wages' }, t, 'en')).toBe(
      'Fixture County Treasurer. 4 new votes in all, including on Climate and Wages.',
    );
  });
});

describe('newMoneySentence', () => {
  it('names the total in whole dollars, its cycle and its day', () => {
    expect(
      newMoneySentence(
        {
          person: 'Fixture Holder',
          totalReceiptsCents: 123_456_789,
          cycle: 2026,
          asOf: '2027-01-31',
        },
        t,
        'en',
      ),
    ).toBe('Fixture Holder has raised $1,234,568 in 2025-26, as of Jan 31, 2027.');
  });

  it('names the total before the newest report with its own day', () => {
    const total = {
      person: 'Fixture Holder',
      totalReceiptsCents: 123_456_789,
      cycle: 2026,
      asOf: '2026-09-30',
      before: { totalReceiptsCents: 90_000_000, asOf: '2026-06-30' },
    };
    expect(newMoneySentence(total, t, 'en')).toBe(
      'Fixture Holder has raised $1,234,568 in 2025-26, as of Sep 30, 2026. It was $900,000 as of Jun 30, 2026.',
    );
    // An answer from before the field says what it always said.
    expect(newMoneySentence({ ...total, before: undefined }, t, 'en')).toBe(
      'Fixture Holder has raised $1,234,568 in 2025-26, as of Sep 30, 2026.',
    );
  });

  it('says that a total is of several campaigns of the person together', () => {
    const total = {
      person: 'Fixture Holder',
      totalReceiptsCents: 650_000_000,
      cycle: 2026,
      asOf: '2026-09-30',
      together: true,
    };
    expect(newMoneySentence(total, t, 'en')).toBe(
      "Fixture Holder's campaigns together have raised $6,500,000 in 2025-26, as of Sep 30, 2026.",
    );
    expect(newMoneySentence({ ...total, asOf: null }, t, 'en')).toBe(
      "Fixture Holder's campaigns together have raised $6,500,000 in 2025-26.",
    );
  });

  it('names no day where the report states none', () => {
    const undated = {
      person: 'Fixture Holder',
      totalReceiptsCents: 123_456_789,
      cycle: 2026,
      asOf: null,
    };
    expect(newMoneySentence(undated, t, 'en')).toBe(
      'Fixture Holder has raised $1,234,568 in 2025-26.',
    );
  });
});

describe('the numbers of a group of alert rows', () => {
  const row = (personId: string, rollCallCount: number, issues: string[] = []) => ({
    personId,
    rollCallCount,
    issues,
  });

  it("counts every vote of the newest row's holder, with their issues once", () => {
    expect(holderVotes([row('a', 1, ['x']), row('b', 5, ['z']), row('a', 3, ['y', 'x'])])).toEqual({
      votes: 4,
      issues: ['x', 'y'],
    });
    expect(holderVotes([row('a', 1)])).toEqual({ votes: 1, issues: [] });
  });

  it('counts a person of several rows once', () => {
    expect(peopleNamed([{ personId: 'a' }, { personId: 'b' }, { personId: 'a' }])).toBe(2);
  });
});
