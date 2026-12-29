import { RunPlanSchema } from '@citizenrun/shared';
import type { RunPlan, RunPlanStep } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_NOW,
  FIXTURE_TEMPLATE,
  FIXTURE_ZONE,
  fixtureProof,
  runPlanContext,
} from './__fixtures__/run-plan-context.fixtures.ts';
import type { RunPlanContextOverrides } from './__fixtures__/run-plan-context.fixtures.ts';
import { assembleRunPlan } from './build-run-plan.ts';
import type { TemplateLookup } from './build-run-plan.ts';

// Every expected date is worked by hand from FIXTURE_NOW, noon on 2027-03-05 in Chicago.

const NO_TEMPLATE: TemplateLookup = () => null;
const FIXTURE_LOOKUP: TemplateLookup = () => FIXTURE_TEMPLATE;

function plan(
  overrides: RunPlanContextOverrides = {},
  templateFor: TemplateLookup = NO_TEMPLATE,
  now: Date = FIXTURE_NOW,
): RunPlan {
  return RunPlanSchema.parse(assembleRunPlan(runPlanContext(overrides), now, templateFor));
}

function step(result: RunPlan, id: string): RunPlanStep {
  const found = result.steps.find((item) => item.id === id);
  if (found === undefined) {
    throw new Error(`The plan has no step ${id}.`);
  }
  return found;
}

const ids = (result: RunPlan): string[] => result.steps.map((item) => item.id);

/** A partisan office whose plan offers two party primaries beside its general: a line to choose. */
function partisanPlan(overrides: RunPlanContextOverrides = {}): RunPlan {
  const context = runPlanContext({
    office: { partisan: true },
    track: { track: 'party_primary' },
    ...overrides,
  });
  const primaries = ['democratic', 'republican'].map((party) => ({
    id: `00000000-0000-7000-8000-0000000000${party === 'democratic' ? 'e1' : 'e2'}`,
    kind: 'primary' as const,
    party,
    electionDate: '2027-05-04',
    trackKinds: ['party_primary' as const],
  }));
  return RunPlanSchema.parse(
    assembleRunPlan(
      {
        ...context,
        ballot: { ...context.ballot, upcoming: [...primaries, ...context.ballot.upcoming] },
      },
      FIXTURE_NOW,
      NO_TEMPLATE,
    ),
  );
}

describe('assembleRunPlan', () => {
  it('generic steps in template order', async () => {
    await eachZone(() => {
      const nonpartisan = plan();
      expect(ids(nonpartisan)).toEqual([
        'check_eligibility',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
      expect(nonpartisan.steps.map((item) => item.order)).toEqual([1, 2, 3, 4, 5, 6]);
      const partisan = partisanPlan();
      expect(ids(partisan)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
      expect(step(partisan, 'choose_ballot_line').order).toBe(2);
      expect(partisan.steps.map((item) => item.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });
  });

  it('steps drop when their condition fails', async () => {
    await eachZone(() => {
      expect(ids(plan({ track: { signatures: 0 } }))).not.toContain('collect_signatures');
      expect(
        ids(
          plan({
            track: { signatures: null },
            office: { signaturesRequired: { value: null, meta: null } },
          }),
        ),
      ).not.toContain('collect_signatures');
      expect(
        ids(
          plan({
            track: { feeCents: null },
            office: { filingFeeCents: { value: null, meta: null } },
          }),
        ),
      ).not.toContain('pay_filing_fee');
      expect(ids(plan({ track: { feeCents: 0 } }))).not.toContain('pay_filing_fee');
      expect(ids(plan({ office: { partisan: null } }))).not.toContain('choose_ballot_line');
      expect(ids(plan({ office: { partisan: false } }))).not.toContain('choose_ballot_line');
      // D-959: on a nonpartisan-only election (a top-two primary) every line selects the one
      // track, the picker is not drawn, and a partisan office has no line to choose.
      const topTwo = plan({ office: { partisan: true } });
      expect(topTwo.ballotLineOptions).toHaveLength(1);
      expect(topTwo.track?.track).toBe('nonpartisan');
      expect(ids(topTwo)).not.toContain('choose_ballot_line');
      expect(topTwo.steps.map((item) => item.order)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(
        ids(plan({ office: { partisan: true }, incumbentTrack: { closesOn: '2027-03-25' } })),
      ).not.toContain('choose_ballot_line');
      // A line still to choose where the picker offers more than one: a party or independent
      // track, or no track or election selected.
      expect(ids(partisanPlan({ track: { track: 'independent' } }))).toContain(
        'choose_ballot_line',
      );
      expect(ids(partisanPlan({ track: null }))).toContain('choose_ballot_line');
      expect(ids(partisanPlan({ election: null }))).toContain('choose_ballot_line');
      // One line only: no picker is drawn (06b block 3), so the step asks nothing and is left out,
      // even on an election that is not nonpartisan-only.
      const oneLine = plan({ office: { partisan: true }, track: { track: 'independent' } });
      expect(oneLine.ballotLineOptions).toHaveLength(1);
      expect(ids(oneLine)).not.toContain('choose_ballot_line');
      expect(ids(plan({ office: { partisan: true }, track: null }))).not.toContain(
        'choose_ballot_line',
      );
      // The office's count keeps the step when the track has none.
      expect(ids(plan({ track: { signatures: null } }))).toContain('collect_signatures');
    });
  });

  it('deadlines come from the selected track', async () => {
    await eachZone(() => {
      const context = runPlanContext();
      const result = assembleRunPlan(context, FIXTURE_NOW, NO_TEMPLATE);
      const filing = step(result, 'file_paperwork');
      expect(filing.deadline).toEqual({
        date: '2027-04-01',
        time: '12:00',
        timezone: FIXTURE_ZONE,
      });
      expect(filing.deadlineSource).toEqual({
        field: 'closes_on',
        meta: context.election?.tracks[0]?.fieldMeta.closesOn,
      });
      expect(filing.deadlineSource?.meta).toEqual(fixtureProof('track-closesOn'));
      expect(step(result, 'check_eligibility').deadline).toBeNull();
      expect(step(result, 'check_eligibility').deadlineSource).toBeNull();
    });
  });

  it('the closing time only on closes_on with no offset', async () => {
    await eachZone(() => {
      const result = plan({ track: { petitionDue: '2027-03-20' } }, FIXTURE_LOOKUP);
      // 2027-04-01 less 7 days.
      expect(step(result, 'register_committee').deadline).toEqual({
        date: '2027-03-25',
        time: null,
        timezone: FIXTURE_ZONE,
      });
      expect(step(result, 'register_committee').deadlineSource?.field).toBe('closes_on');
      expect(step(result, 'collect_signatures').deadline).toEqual({
        date: '2027-03-20',
        time: null,
        timezone: FIXTURE_ZONE,
      });
      expect(step(result, 'collect_signatures').deadlineSource).toEqual({
        field: 'petition_due',
        meta: fixtureProof('track-petitionDue'),
      });
      expect(step(result, 'file_paperwork').deadline?.time).toBe('12:00');
    });
  });

  it('petition due falls back to closes on in the generic template only', async () => {
    await eachZone(() => {
      const generic = step(plan({ track: { petitionDue: null } }), 'collect_signatures');
      expect(generic.deadline).toEqual({
        date: '2027-04-01',
        time: '12:00',
        timezone: FIXTURE_ZONE,
      });
      expect(generic.deadlineSource).toEqual({
        field: 'closes_on',
        meta: fixtureProof('track-closesOn'),
      });
      const state = step(
        plan({ track: { petitionDue: null } }, FIXTURE_LOOKUP),
        'collect_signatures',
      );
      expect(state.deadline).toBeNull();
      expect(state.deadlineSource).toEqual({ field: 'petition_due', meta: null });
      expect(state.passed).toBe(false);
    });
  });

  it('passed', async () => {
    await eachZone(() => {
      const closedYesterday = plan({ track: { opensOn: '2027-02-01', closesOn: '2027-03-04' } });
      expect(step(closedYesterday, 'file_paperwork').passed).toBe(true);
      const closesToday = plan({
        track: { opensOn: '2027-02-01', closesOn: '2027-03-05', closesTime: null },
      });
      expect(step(closesToday, 'file_paperwork').passed).toBe(false);
      // 03:00 UTC on 2027-03-06 is still 2027-03-05 in Chicago: a close on the 5th with no hour on
      // file has not passed.
      const lateEvening = plan(
        { track: { opensOn: '2027-02-01', closesOn: '2027-03-05', closesTime: null } },
        NO_TEMPLATE,
        new Date('2027-03-06T03:00:00.000Z'),
      );
      expect(step(lateEvening, 'file_paperwork').passed).toBe(false);
      expect(step(lateEvening, 'check_eligibility').passed).toBe(false);
    });
  });

  it('passed at the closing minute of the last day, as the phase says it', async () => {
    await eachZone(() => {
      const at = (closesTime: string | null, now: string) =>
        plan(
          { track: { opensOn: '2027-02-01', closesOn: '2027-03-05', closesTime } },
          NO_TEMPLATE,
          new Date(now),
        );
      // 17:00 in Chicago is 23:00 UTC.
      const open = at('17:00', '2027-03-05T22:59:00.000Z');
      expect([open.phase, step(open, 'file_paperwork').passed]).toEqual(['open', false]);
      const closed = at('17:00', '2027-03-05T23:00:00.000Z');
      expect([closed.phase, step(closed, 'file_paperwork').passed]).toEqual(['closed', true]);
      // No closing hour on file: open until the end of the day.
      const untold = at(null, '2027-03-06T05:59:00.000Z');
      expect([untold.phase, step(untold, 'file_paperwork').passed]).toEqual(['open', false]);
    });
  });

  it('a missing zone counts days in New York', async () => {
    await eachZone(() => {
      // 04:30 UTC on 2027-03-06 is 2027-03-05 in New York and 2027-03-06 in UTC.
      const result = plan(
        {
          office: { timezone: null },
          track: { opensOn: '2027-02-01', closesOn: '2027-03-05', closesTime: null },
        },
        NO_TEMPLATE,
        new Date('2027-03-06T04:30:00.000Z'),
      );
      expect(step(result, 'file_paperwork').passed).toBe(false);
      expect(step(result, 'file_paperwork').deadline?.timezone).toBeNull();
    });
  });

  it('done from plan_state', async () => {
    await eachZone(() => {
      const doneAt = '2027-03-02T15:00:00.000Z';
      const result = plan({
        planState: { steps: { file_paperwork: { done: true, done_at: doneAt } } },
      });
      expect(step(result, 'file_paperwork').done).toBe(true);
      expect(step(result, 'file_paperwork').doneAt).toBe(doneAt);
      for (const item of result.steps.filter((entry) => entry.id !== 'file_paperwork')) {
        expect(item.done, item.id).toBe(false);
        expect(item.doneAt, item.id).toBeNull();
      }
      // A stored value the schema refuses reads as nothing done.
      const refused = plan({ planState: { steps: { file_paperwork: { done: 'yes' } } } });
      expect(refused.steps.every((item) => !item.done)).toBe(true);
    });
  });

  it('no election', async () => {
    await eachZone(() => {
      const result = plan({ election: null });
      expect(result.phase).toBe('no_election');
      expect(result.election).toBeNull();
      expect(result.track).toBeNull();
      expect(result.incumbentTrack).toBeNull();
      expect(result.steps.every((item) => item.deadline === null)).toBe(true);
      expect(result.steps.every((item) => !item.passed)).toBe(true);
      expect(result.deadlineConflict).toBeNull();
      expect(result.petition.due).toBeNull();
    });
  });

  it('phase from the track', async () => {
    await eachZone(() => {
      // Opens 60 days after 2027-03-05.
      expect(plan({ track: { opensOn: '2027-05-04', closesOn: '2027-05-18' } }).phase).toBe(
        'not_open_yet',
      );
      expect(plan({ track: { opensOn: '2027-02-01', closesOn: '2027-03-04' } }).phase).toBe(
        'closed',
      );
      expect(plan().phase).toBe('open');
      expect(plan({ track: { opensOn: null } }).phase).toBe('opens_not_known');
      expect(plan({ track: null, election: { filingStatus: 'open' } }).phase).toBe('open');
      expect(plan({ track: null, election: { filingStatus: 'closed' } }).phase).toBe('closed');
    });
  });

  it('act-on values fall back to the office', async () => {
    await eachZone(() => {
      const context = runPlanContext({ track: { signatures: null } });
      const result = assembleRunPlan(context, FIXTURE_NOW, NO_TEMPLATE);
      expect(result.signatures.required).toEqual({
        value: 300,
        meta: fixtureProof('office-signatures', 'medium'),
      });
      expect(result.signatures.required).toEqual(context.office.signaturesRequired);
      expect(result.petition.required).toBe(300);
      const fromTrack = plan();
      expect(fromTrack.signatures.required).toEqual({
        value: 500,
        meta: fixtureProof('track-signatures'),
      });
      expect(fromTrack.fee).toEqual({ value: 10_000, meta: fixtureProof('track-feeCents') });
      expect(fromTrack.whereToFile).toEqual({
        value: 'Fixture County Clerk',
        meta: fixtureProof('track-whereToFile'),
      });
      const noTrack = plan({ track: null });
      expect(noTrack.fee).toEqual({ value: 5_000, meta: fixtureProof('office-fee', 'medium') });
      expect(noTrack.whereToFile.value).toBe('Fixture Board of Elections');
      // A track fee of 0 is a real value: no fee, not unknown.
      expect(plan({ track: { feeCents: 0 } }).fee.value).toBe(0);
    });
  });

  it('sheets to print', async () => {
    await eachZone(() => {
      const known = plan({ rowsPerSheet: 10 });
      expect(known.signatures.rowsPerSheet).toBe(10);
      expect(known.signatures.sheetsToPrint).toBe(63);
      const unknown = plan({ rowsPerSheet: null });
      expect(unknown.signatures.rowsPerSheet).toBeNull();
      expect(unknown.signatures.sheetsToPrint).toBeNull();
    });
  });

  it('lowest confidence', async () => {
    await eachZone(() => {
      expect(
        plan({
          track: { confidence: 'high', fieldMeta: { feeCents: fixtureProof('fee', 'low') } },
        }).lowestConfidence,
      ).toBe('low');
      expect(plan().lowestConfidence).toBe('high');
      expect(
        plan({
          track: null,
          office: {
            signaturesRequired: { value: 300, meta: null },
            filingFeeCents: { value: 5_000, meta: null },
            whereToFile: { value: null, meta: null },
          },
        }).lowestConfidence,
      ).toBeNull();
    });
  });

  it('fixture template values', async () => {
    await eachZone(() => {
      const result = plan({}, FIXTURE_LOOKUP);
      expect(result.costToRun.notarizationCents).toBe(1_500);
      expect(result.costToRun.requiredAdsCents).toBeNull();
      expect(result.costToRun.campaignFundsChildcare).toBeNull();
      expect(step(result, 'register_committee').note).toEqual({
        quote: 'Fixture quote.',
        sourceUrl: 'https://example.test/fixture-rule',
        ruleCitation: 'Fixture Stat. § 1',
      });
      expect(step(result, 'register_committee').formKinds).toEqual(['finance_registration']);
      expect(step(result, 'register_committee').order).toBe(4);
      const generic = plan();
      expect(generic.costToRun.notarizationCents).toBeNull();
      expect(ids(generic)).not.toContain('register_committee');
    });
  });

  it('the template lookup reads the office and the selected track on today in the zone', async () => {
    await eachZone(() => {
      const calls: unknown[] = [];
      const lookup: TemplateLookup = (...args) => {
        calls.push(args);
        return null;
      };
      // 04:00 UTC on 2027-03-06 is 2027-03-05 in Chicago.
      assembleRunPlan(runPlanContext(), new Date('2027-03-06T04:00:00.000Z'), lookup);
      expect(calls).toEqual([['ZZ', 'fixture_office_type', 'nonpartisan', '2027-03-05']]);
      calls.length = 0;
      assembleRunPlan(runPlanContext({ track: null }), FIXTURE_NOW, lookup);
      expect(calls).toEqual([['ZZ', 'fixture_office_type', null, '2027-03-05']]);
    });
  });

  it('the notice line and training', async () => {
    await eachZone(() => {
      const result = plan();
      expect(result.noticeKey).toBe('common:confirmBeforeFiling');
      expect(result.trainingLinks).toEqual([]);
    });
  });

  it('hatch act notice on partisan offices only', async () => {
    await eachZone(() => {
      expect(plan({ office: { partisan: true } }).eligibility.hatchActNotice).toBe(true);
      expect(plan({ office: { partisan: false } }).eligibility.hatchActNotice).toBe(false);
      expect(plan({ office: { partisan: null } }).eligibility.hatchActNotice).toBe(false);
    });
  });

  it('the rest of the plan', async () => {
    await eachZone(() => {
      const collectedAt = '2027-03-03T12:00:00.000Z';
      const context = runPlanContext({
        ballotLine: null,
        incumbentTrack: { closesOn: '2027-03-25' },
        track: { petitionDue: '2027-03-20' },
        planState: { petition: { collected: 120, updated_at: collectedAt }, filed: true },
      });
      const result = RunPlanSchema.parse(assembleRunPlan(context, FIXTURE_NOW, NO_TEMPLATE));
      expect(result.declarationId).toBe(context.declaration.id);
      expect(result.generatedAt).toBe('2027-03-05T18:00:00.000Z');
      expect(result.state).toBe('ZZ');
      expect(result.ballotLine).toBeNull();
      expect(result.ballotLineOptions).toEqual([
        { line: null, electionId: context.election?.id, available: true },
      ]);
      expect(result.track?.track).toBe('nonpartisan');
      expect(result.incumbentTrack?.track).toBe('incumbent');
      expect(result.incumbentTrack?.closesOn).toBe('2027-03-25');
      expect(result.petition).toEqual({
        required: 500,
        collected: 120,
        updatedAt: collectedAt,
        due: { date: '2027-03-20', time: null, timezone: FIXTURE_ZONE },
      });
      expect(result.filed).toBe(true);
      expect(result.eligibility.checks).toEqual(context.office.eligibility);
      expect(result.costToRun.filingFeeCents).toBe(10_000);
      expect(result.costToRun.effort).toEqual({ hours: 120, costCents: 254_300, assumptions: [] });
      expect(result.winNumber).toEqual(context.office.winNumber);
    });
  });
});
