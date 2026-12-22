import type { DeclarationDetail, OfficeDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  claimSurveyDue,
  formEntriesOf,
  formsStateOf,
  officeHrefOf,
  runPlanPhaseOf,
  winSourceOf,
} from './run-plan.build';
import { fixtureRunDetail, fixtureRunForms, fixtureRunOffice } from './run-plan.fixture-data';

type EaseInput = NonNullable<OfficeDetail['easeInputs']>[number];

const CHECKED_AT = '2026-11-20T15:00:00.000Z';

function ease(
  key: EaseInput['key'],
  sourceUrl: string | null,
  checkedAt: string | null,
): EaseInput {
  return { key, value: 2100, known: true, sourceUrl, checkedAt, contribution: 0.2, note: null };
}

const OFFICE: OfficeDetail = fixtureRunOffice;
const NOT_RUNNING: OfficeDetail = {
  ...fixtureRunOffice,
  viewer: { ...fixtureRunOffice.viewer, running: false, declarationId: null },
};
const DETAIL: DeclarationDetail = fixtureRunDetail;

describe('run plan builder', () => {
  it('the office href', () => {
    expect(officeHrefOf('fixture-county-treasurer')).toBe('/office/fixture-county-treasurer');
  });

  it('forms states', () => {
    expect(formsStateOf({ status: 'pending', data: undefined })).toBe('loading');
    expect(formsStateOf({ status: 'error', data: undefined })).toBe('error');
    expect(formsStateOf({ status: 'success', data: fixtureRunForms })).toBe(fixtureRunForms);
    expect(formsStateOf({ status: 'success', data: [] })).toEqual([]);
  });

  it("form entries keep the API's order and open the source", () => {
    const opened: string[] = [];
    const entries = formEntriesOf(fixtureRunForms, (url) => opened.push(url));
    expect(entries.map((entry) => entry.form.id)).toEqual(fixtureRunForms.map((form) => form.id));
    entries[2]?.onOpenOfficial();
    entries[0]?.onOpenOfficial();
    expect(opened).toEqual([fixtureRunForms[2]?.sourceUrl, fixtureRunForms[0]?.sourceUrl]);
  });

  it('the votes to win source', () => {
    const url = 'https://example.test/elections';
    expect(winSourceOf(null)).toBeNull();
    expect(winSourceOf([])).toBeNull();
    expect(winSourceOf([ease('votes_to_win', url, CHECKED_AT)])).toEqual({
      url,
      checkedAt: CHECKED_AT,
    });
    expect(
      winSourceOf([
        ease('open_seat', 'https://example.test/other', CHECKED_AT),
        ease('votes_to_win', url, CHECKED_AT),
      ]),
    ).toEqual({ url, checkedAt: CHECKED_AT });
    expect(winSourceOf([ease('votes_to_win', url, null)])).toEqual({ url, checkedAt: null });
    expect(winSourceOf([ease('votes_to_win', null, CHECKED_AT)])).toBeNull();
    // Only the source decides: an unknown figure with a source still has its proof.
    expect(
      winSourceOf([{ ...ease('votes_to_win', url, CHECKED_AT), known: false, value: null }]),
    ).toEqual({ url, checkedAt: CHECKED_AT });
  });

  describe('the phase', () => {
    const declarationLoaded = { status: 'success' as const, data: DETAIL, errorCode: null };
    const officeLoaded = { status: 'success' as const, data: OFFICE, errorCode: null };

    it('the office pending is loading', () => {
      expect(
        runPlanPhaseOf({
          office: { status: 'pending', data: undefined, errorCode: null },
          declaration: { status: 'idle', data: undefined, errorCode: null },
          running: false,
        }),
      ).toEqual({ phase: 'loading' });
    });

    it('a Run in flight is loading, even with the office and the plan loaded', () => {
      expect(
        runPlanPhaseOf({ office: officeLoaded, declaration: declarationLoaded, running: true }),
      ).toEqual({ phase: 'loading' });
    });

    it('an unknown office is an error with its code', () => {
      expect(
        runPlanPhaseOf({
          office: { status: 'error', data: undefined, errorCode: 'not_found' },
          declaration: { status: 'idle', data: undefined, errorCode: null },
          running: false,
        }),
      ).toEqual({ phase: 'error', code: 'not_found' });
    });

    it('no declaration id is not running', () => {
      expect(
        runPlanPhaseOf({
          office: { status: 'success', data: NOT_RUNNING, errorCode: null },
          declaration: { status: 'idle', data: undefined, errorCode: null },
          running: false,
        }),
      ).toEqual({ phase: 'notRunning', office: NOT_RUNNING });
    });

    it('the declaration pending is loading', () => {
      expect(
        runPlanPhaseOf({
          office: officeLoaded,
          declaration: { status: 'pending', data: undefined, errorCode: null },
          running: false,
        }),
      ).toEqual({ phase: 'loading' });
    });

    it('a failed declaration is an error with its code', () => {
      expect(
        runPlanPhaseOf({
          office: officeLoaded,
          declaration: { status: 'error', data: undefined, errorCode: 'not_found' },
          running: false,
        }),
      ).toEqual({ phase: 'error', code: 'not_found' });
    });

    it('a loaded declaration is the plan', () => {
      expect(
        runPlanPhaseOf({ office: officeLoaded, declaration: declarationLoaded, running: false }),
      ).toEqual({ phase: 'plan', detail: DETAIL });
    });
  });
});

describe('claimSurveyDue', () => {
  const CLAIMED = {
    ...DETAIL.declaration,
    candidacyId: '01890000-0000-7000-8000-000000000171',
    filed: false,
    endedAt: null,
  };

  it('asks after an approved claim', () => {
    expect(claimSurveyDue(CLAIMED, false)).toBe(true);
  });

  it('does not ask without a linked candidacy', () => {
    expect(claimSurveyDue({ ...CLAIMED, candidacyId: null }, false)).toBe(false);
  });

  it('does not ask once filed', () => {
    expect(claimSurveyDue({ ...CLAIMED, filed: true }, false)).toBe(false);
  });

  it('does not ask for an ended run', () => {
    expect(claimSurveyDue({ ...CLAIMED, endedAt: '2026-11-20T15:00:00.000Z' }, false)).toBe(false);
  });

  it('does not ask while offline', () => {
    expect(claimSurveyDue(CLAIMED, true)).toBe(false);
  });
});
