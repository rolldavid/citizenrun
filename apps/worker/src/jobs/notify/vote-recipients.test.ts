import { describe, expect, it } from 'vitest';
import { planVote } from './vote-recipients.ts';
import type { OfficeVote, VoteOffice } from './vote-recipients.ts';

// planVote: the issue filter (D-943 item 2, R2), the headline and the count of one follower's row.

const OFFICE = '0190a000-0000-7000-8000-000000000001';
const HOLDER = '0190a000-0000-7000-8000-0000000000a1';
const OTHER_HOLDER = '0190a000-0000-7000-8000-0000000000a2';
const ISSUE_A = 'rent-housing';
const ISSUE_B = 'utility-bills';
const ISSUE_C = 'climate';

function vote(n: number, voteDate: string, issueIds: string[], personId = HOLDER): OfficeVote {
  return {
    rollCallId: `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    personId,
    voteDate,
    issueIds,
  };
}

// Newest first, as readVoteOffices orders them.
const v3 = vote(3, '2027-03-03', []);
const v2 = vote(2, '2027-03-02', [ISSUE_B, ISSUE_C]);
const v1 = vote(1, '2027-03-01', [ISSUE_A]);
const office: VoteOffice = { officeId: OFFICE, votes: [v3, v2, v1] };

describe('planVote', () => {
  it('a follower with no issues gets every vote, headed by the newest', () => {
    expect(planVote(office, [])).toEqual({
      personId: HOLDER,
      voteDate: '2027-03-03',
      rollCallCount: 3,
      issueIds: [],
      headlineRollCallId: v3.rollCallId,
    });
  });

  it("a follower with issues gets the matching votes, headed by the first issue's newest", () => {
    // Issues in sort order: A before B. The headline is A's vote though B's is newer.
    expect(planVote(office, [ISSUE_A, ISSUE_B])).toEqual({
      personId: HOLDER,
      voteDate: '2027-03-02',
      rollCallCount: 2,
      issueIds: [ISSUE_A, ISSUE_B],
      headlineRollCallId: v1.rollCallId,
    });
  });

  it('an unlabelled vote reaches no follower who chose issues', () => {
    expect(planVote({ officeId: OFFICE, votes: [v3] }, [ISSUE_A])).toBeNull();
    expect(planVote(office, ['healthcare'])).toBeNull();
  });

  it('the row names the headline holder and counts only their votes', () => {
    const shared: VoteOffice = {
      officeId: OFFICE,
      votes: [
        vote(5, '2027-03-05', [], OTHER_HOLDER),
        vote(4, '2027-03-04', []),
        vote(4, '2027-03-04', [], OTHER_HOLDER),
      ],
    };
    expect(planVote(shared, [])).toEqual({
      personId: OTHER_HOLDER,
      voteDate: '2027-03-05',
      rollCallCount: 2,
      issueIds: [],
      headlineRollCallId: vote(5, '', []).rollCallId,
    });
  });

  it('an office with no votes gives no row', () => {
    expect(planVote({ officeId: OFFICE, votes: [] }, [])).toBeNull();
  });
});
