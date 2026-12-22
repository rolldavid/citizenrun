import { RunPlanSchema } from '@citizenrun/shared';
import type { BallotLine, RunPlan } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_NOW,
  fixtureTrack,
  runPlanContext,
} from './__fixtures__/run-plan-context.fixtures.ts';
import { selectBallot } from './ballot-select.ts';
import { assembleRunPlan } from './build-run-plan.ts';
import type { RunPlanContext } from './build-run-plan.ts';

const otherId = '00000000-0000-7000-8000-0000000000c1';
const missing = { signatures: null, feeCents: null, whereToFile: null };
const unknown = { value: null, meta: null };

/** Exercise the actual ballot-line picker and state rules with the response schema. */
function selected(ctx: RunPlanContext, line: BallotLine | null): RunPlan {
  const selection = selectBallot(ctx.ballot, line);
  return RunPlanSchema.parse(
    assembleRunPlan(
      {
        ...ctx,
        declaration: { ...ctx.declaration, ballotLine: line },
        selection,
        election: ctx.election?.id === selection.electionId ? ctx.election : null,
      },
      FIXTURE_NOW,
    ),
  );
}

function expectUnknown(plan: RunPlan) {
  expect(plan.signatures.required).toEqual(unknown);
  expect(plan.petition.required).toBeNull();
  expect(plan.signatures.sheetsToPrint).toBeNull();
  expect(plan.fee).toEqual(unknown);
  expect(plan.costToRun.filingFeeCents).toBeNull();
  expect(plan.whereToFile).toEqual(unknown);
  expect(plan.steps.map((s) => s.id)).not.toContain('collect_signatures');
  expect(plan.steps.map((s) => s.id)).not.toContain('pay_filing_fee');
}

describe('filing evidence for the chosen ballot line', () => {
  it('keeps ordinary petition and fee instructions out of an Ohio write-in plan', () => {
    const ctx = runPlanContext({
      office: { state: 'OH', officeTypeId: 'party-precinct-committee', partisan: true },
      election: { kind: 'primary', party: 'democratic' },
      track: { track: 'party_primary' },
      rowsPerSheet: 10,
    });
    if (!ctx.election) throw new Error('missing fixture election');
    ctx.election.tracks.push(fixtureTrack({ id: otherId, track: 'write_in', ...missing }));
    ctx.ballot.upcoming = ctx.ballot.upcoming.map((e) => ({
      ...e,
      trackKinds: ['party_primary', 'write_in'],
    }));
    const writeIn = selected(ctx, 'write_in');
    expect(writeIn.track?.track).toBe('write_in');
    expectUnknown(writeIn);
    expect(writeIn.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'R.C. 3513.041',
    );
    expect(writeIn.steps.find((s) => s.id === 'file_paperwork')?.deadline?.date).toBe(
      writeIn.track?.closesOn,
    );
    const party = selected(ctx, 'party:democratic');
    expect(party.signatures.required.value).toBe(500);
    expect(party.fee.value).toBe(10_000);
    expect(party.whereToFile.value).toBe('Fixture County Clerk');
  });

  it('shows Michigan’s declaration and sourced zero without a regular filing fee', () => {
    const ctx = runPlanContext({
      office: { state: 'MI', officeTypeId: 'township-board', partisan: true },
      track: { track: 'write_in', signatures: 0, feeCents: null },
    });
    const plan = selected(ctx, 'write_in');
    expect(plan.signatures.required.value).toBe(0);
    expect(plan.signatures.required.meta).not.toBeNull();
    expect(plan.fee).toEqual(unknown);
    expect(plan.whereToFile.value).toBe('Fixture County Clerk');
    expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'MCL 168.737a(1)',
    );
    expect(plan.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'MCL 168.737a(4)',
    );
  });

  it('withholds an unverified office value on a lone write-in or a stale next election', () => {
    expectUnknown(
      selected(runPlanContext({ track: { track: 'write_in', ...missing } }), 'write_in'),
    );
    const ctx = runPlanContext({ track: missing });
    ctx.ballot.nextElectionId = otherId;
    expectUnknown(selected(ctx, null));
  });

  it('isolates an independent general from the earlier primary, even with only one general track', () => {
    const ctx = runPlanContext({
      office: { partisan: true },
      track: { track: 'independent', ...missing },
    });
    ctx.ballot.nextElectionId = otherId;
    ctx.ballot.upcoming = [
      {
        id: otherId,
        kind: 'primary',
        party: 'democratic',
        electionDate: '2027-05-01',
        trackKinds: ['party_primary'],
      },
      ...ctx.ballot.upcoming,
    ];
    const result = selected(ctx, 'independent');
    expect(result.track?.track).toBe('independent');
    expectUnknown(result);
  });

  it('does not borrow across same-day party primaries or from an incumbent', () => {
    const ctx = runPlanContext({
      office: { partisan: true },
      election: { kind: 'primary', party: 'democratic' },
      track: { track: 'party_primary', ...missing },
    });
    ctx.ballot.upcoming = [
      ...ctx.ballot.upcoming,
      {
        id: otherId,
        kind: 'primary',
        party: 'republican',
        electionDate: '2027-06-01',
        trackKinds: ['party_primary'],
      },
    ];
    expectUnknown(selected(ctx, 'party:democratic'));
    const both = selected(runPlanContext({ track: missing, incumbentTrack: {} }), null);
    expect(both.incumbentTrack?.track).toBe('incumbent');
    expectUnknown(both);
  });

  it('retains single-route and shared top-two proof but rejects missing or retired ballot lines', () => {
    const ctx = runPlanContext({ office: { partisan: true }, track: missing });
    const shared = selected(ctx, 'independent');
    expect(shared.track?.track).toBe('nonpartisan');
    expect(shared.signatures.required).toEqual(ctx.office.signaturesRequired);
    expect(shared.fee).toEqual(ctx.office.filingFeeCents);
    expect(shared.whereToFile).toEqual(ctx.office.whereToFile);
    expectUnknown(selected(ctx, 'write_in'));
    expectUnknown(
      selected(runPlanContext({ office: { partisan: true }, track: null }), 'independent'),
    );
    expectUnknown(selected(runPlanContext({ track: { track: 'write_in' } }), null));
  });
});
