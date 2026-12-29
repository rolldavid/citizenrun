import { createI18n } from '@citizenrun/shared';
import type { DeclarationView, OfficeSummary, TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';

import { runningEntry } from '../view-models/own-profile.build';

import { presentRunningRow, runningLine } from './present-running-row';

// The closing text is pure and lives in C-DeadlineLine's file. The parts that draw the line load
// modules only a page or a phone can, and this project has neither; the text needs none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
/** 10:00 on Saturday 13 February 2027 in New York: twenty days before the fixture's deadline. */
const TWENTY_DAYS_BEFORE = new Date('2027-02-13T15:00:00Z');
/** 10:00 on Sunday 28 February 2027 in New York: five days before it. */
const FIVE_DAYS_BEFORE = new Date('2027-02-28T15:00:00Z');
const WEEKDAY_AND_DATE = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2}\b/;

/** An invented office whose filing closes on Friday 5 March 2027. */
const TREASURER: OfficeSummary = fixtureOfficeSummary({
  slug: 'zz-fixture-county-county-treasurer',
  title: 'Fixture County Treasurer',
  filingStatus: 'open',
  filingDeadline: { date: '2027-03-05', time: null, timezone: 'America/New_York' },
});

type Shape = Pick<DeclarationView, 'isPublic' | 'publicListed' | 'candidacyId'>;

const PRIVATE: Shape = { isPublic: false, publicListed: false, candidacyId: null };
const CANDIDACY_ID = '01890000-0000-7000-8000-000000002180';

function declarationOf(shape: Shape, office: OfficeSummary = TREASURER): DeclarationView {
  const id = '01890000-0000-7000-8000-000000002141';
  return {
    id,
    office: { ...office, viewer: { ...office.viewer, running: true, declarationId: id } },
    electionId: office.nextElection?.id ?? null,
    electionDate: office.nextElection?.electionDate ?? null,
    ballotLine: null,
    isPublic: shape.isPublic,
    nameInAlerts: false,
    announcedAt: shape.isPublic ? '2027-02-01T15:00:00.000Z' : null,
    hiddenAt: null,
    endedAt: null,
    candidacyId: shape.candidacyId,
    createdAt: '2027-01-30T15:00:00.000Z',
    stepsDone: 2,
    petition: null,
    filed: shape.candidacyId !== null,
    publicListed: shape.publicListed,
  };
}

describe('runningLine', () => {
  it('the four lines', () => {
    expect(runningLine(declarationOf(PRIVATE), t)).toBe('Only you can see this');
    expect(
      runningLine(declarationOf({ isPublic: true, publicListed: true, candidacyId: null }), t),
    ).toBe('Public · listed as not verified');
    expect(
      runningLine(declarationOf({ isPublic: true, publicListed: false, candidacyId: null }), t),
    ).toBe('Public · no longer listed');
    // A filed run says so, whoever can see it.
    for (const isPublic of [true, false]) {
      for (const publicListed of [true, false]) {
        expect(
          runningLine(declarationOf({ isPublic, publicListed, candidacyId: CANDIDACY_ID }), t),
          `${String(isPublic)} ${String(publicListed)}`,
        ).toBe('Filed · verified');
      }
    }
  });
});

describe('presentRunningRow', () => {
  it("the office's closing line with its date", () => {
    const entry = runningEntry(declarationOf(PRIVATE));
    const far = presentRunningRow(entry, t, { locale: 'en', now: TWENTY_DAYS_BEFORE });
    expect(far.title).toBe('Fixture County Treasurer');
    expect(far.illustration).toBe('county-treasurer');
    // Who can see the run stands where a list writes the place and the pay.
    expect(far.line).toBe('Only you can see this');
    expect(far.deadline).toBe('Closes Fri, Mar 5');
    expect(far.deadline).toMatch(WEEKDAY_AND_DATE);
    expect(far.flag).toBeNull();

    // Seven days or fewer: the flag, and the date still stands beside it.
    const near = presentRunningRow(entry, t, { locale: 'en', now: FIVE_DAYS_BEFORE });
    expect(near.flag).toBe('5 days to file');
    expect(near.deadline).toBe('Closes Fri, Mar 5');
    for (const row of [far, near]) {
      // Never a bare day count in the place of the date.
      expect(row.deadline).not.toMatch(/\bdays?\b/);
    }

    // A closed filing keeps its date; a deadline nobody knows is said in words.
    const closed = presentRunningRow(
      runningEntry(declarationOf(PRIVATE, { ...TREASURER, filingStatus: 'closed' })),
      t,
      { locale: 'en', now: new Date('2027-03-20T15:00:00Z') },
    );
    expect(closed.deadline).toBe('Closed Fri, Mar 5');
    expect(closed.flag).toBeNull();
    const unknown = presentRunningRow(
      runningEntry(
        declarationOf(PRIVATE, {
          ...TREASURER,
          filingStatus: 'dates_not_known',
          filingDeadline: null,
        }),
      ),
      t,
      { locale: 'en', now: TWENTY_DAYS_BEFORE },
    );
    expect(unknown.deadline).toBe('Filing closes: date unavailable');
  });

  it('gives the filing deadline once, and leaves the fee to the plan', () => {
    const ballot = {
      deadline: { date: '2027-03-05', time: null, timezone: 'America/New_York' },
      feeCents: 2500,
      signatures: null,
    };
    const winLine = { ...TREASURER.winLine, ballot };
    const at = { locale: 'en', now: TWENTY_DAYS_BEFORE };
    const rowOf = (office: Partial<OfficeSummary>) =>
      presentRunningRow(runningEntry(declarationOf(PRIVATE, { ...TREASURER, ...office })), t, at);
    const row = rowOf({ winLine });
    expect(row.deadline).toBe('Closes Fri, Mar 5');
    expect(row.win).toBeNull();
    // Where the closing line has no date, the win line keeps the one it was sent.
    const undated = rowOf({ winLine, filingDeadline: null }).win;
    expect(undated).toContain('File by');
    expect(undated).not.toContain('$25');
  });

  it('Opens the run plan', () => {
    const entry = runningEntry(
      declarationOf({ isPublic: true, publicListed: true, candidacyId: null }),
    );
    const row = presentRunningRow(entry, t, { locale: 'en', now: TWENTY_DAYS_BEFORE });
    expect(entry.href).toBe('/office/zz-fixture-county-county-treasurer/run');
    expect(row.href).toBe(entry.href);
    expect(row.tag).toBeNull();
    expect(row.action).toBeNull();
    expect(row.line).toBe('Public · listed as not verified');
  });
});
