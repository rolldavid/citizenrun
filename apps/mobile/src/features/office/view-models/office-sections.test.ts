import type { OfficeDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { officeDepthOf } from '@/lib/view-models/depth';

import { OFFICE_SECTION_ORDER, officeSectionsOf } from './office-sections';
import { officeWinOf } from './office.build';
import * as fixtures from './office.fixtures';
import {
  officeAllUnknown,
  officeBoard,
  officeGaps,
  officeNoElection,
  officePartySelection,
  officePayAtLeast,
  officePayUpTo,
  officePresident,
  officeVicePresident,
  officeReady,
  officeTermLimited,
  officeWinAllKnown,
  officeWinSwitchedOff,
} from './office.fixtures';
import type { OfficeReadyData, OfficeSections, OfficeViewModel } from './office.types';

/** The time the fixtures are read at. */
const NOW = new Date('2026-11-15T17:00:00.000Z');

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data;
}

/** The sections of a fixture's office with some of its values changed. */
function sectionsWith(vm: OfficeViewModel, change: Partial<OfficeDetail>): OfficeSections {
  const office = { ...dataOf(vm).office, ...change };
  const noop = (): void => undefined;
  const { win, run } = officeWinOf({
    office,
    issues: [],
    candidates: [],
    open: { part: null, person: null },
    onTogglePart: noop,
    onTogglePerson: noop,
  });
  return officeSectionsOf({ office, depth: officeDepthOf(office), win, run, now: NOW });
}

const READY = dataOf(officeReady).sections;
const GAPS = dataOf(officeGaps).sections;
const UNKNOWN = dataOf(officeAllUnknown).sections;

describe('the lead facts', () => {
  it('are the two strongest held, pay before votes', () => {
    expect(READY.lead).toEqual(['pay', 'votes']);
    expect(GAPS.lead).toEqual(['votes', 'term']);
  });

  it('fall back to the term and the hours', () => {
    const none = { payAmountCents: null, payAnnualCents: null, payMaxCents: null, payKind: null };
    expect(
      sectionsWith(officeReady, { ...none, votesToWin: null, termYears: 4, hoursPerWeek: 20 }).lead,
    ).toEqual(['term', 'hours']);
    expect(
      sectionsWith(officeReady, {
        ...none,
        votesToWin: null,
        termYears: null,
        hoursPerWeek: null,
        fullTime: true,
      }).lead,
    ).toEqual(['hours']);
  });

  it('are none where nothing is held', () => {
    expect(UNKNOWN.lead).toEqual([]);
  });

  it('count an unpaid office, a pay maximum and electoral votes as held', () => {
    expect(sectionsWith(officeAllUnknown, { payKind: 'none' }).lead).toEqual(['pay']);
    expect(dataOf(officePayUpTo).sections.lead[0]).toBe('pay');
    expect(dataOf(officePresident).sections.lead).toContain('votes');
  });
});

describe('a pay known only as its minimum', () => {
  it('is no pay held, so nothing is led by it and the pay is still collected', () => {
    const { sections } = dataOf(officePayAtLeast);
    expect(sections.lead).not.toContain('pay');
    expect(sections.empty).not.toContain('pay');
  });
});

describe('the deal', () => {
  it('leaves out the sentences that cannot be written', () => {
    // The pay, the hours and the votes are the page's first facts: the deal says none of them again.
    expect(READY.deal).toEqual(['impact']);
    expect(GAPS.deal).toEqual(['impact']);
    expect(UNKNOWN.deal).toEqual(['impact']);
  });

  it('an amount whose period is not known is held, so the pay is not missing', () => {
    const change = { payAmountCents: 500_000, payAnnualCents: null, payPeriod: null } as const;
    const sections = sectionsWith(officeReady, change);
    expect(sections.byId.pay.missing).not.toContain('pay');
  });
});

describe('each section', () => {
  it('names what is missing under the facts it holds', () => {
    expect(GAPS.byId.pay.known).toEqual(['termYears']);
    expect(GAPS.byId.pay.missing).toEqual([
      'pay',
      'hours',
      'benefits',
      'meetingTimes',
      'termLimit',
    ]);
    expect(GAPS.byId.filing.known).toEqual(
      expect.arrayContaining(['filingDeadline', 'signaturesRequired', 'electionDate']),
    );
    expect(GAPS.byId.filing.missing).toEqual(['filingFee', 'whereToFile']);
  });

  it('looks for no term limit where the page says a holder has reached it', () => {
    const [holder] = dataOf(officeTermLimited).office.officeholders;
    const missing = (over: Partial<OfficeDetail>) =>
      sectionsWith(officeTermLimited, { termLimitTerms: null, ...over }).byId.pay.missing;
    expect(missing({})).not.toContain('termLimit');
    if (holder === undefined) throw new Error('the fixture has a holder');
    expect(missing({ officeholders: [{ ...holder, leaving: null }] })).toContain('termLimit');
  });

  it('names who can run once where no rule is on file, and never where the law asks nothing', () => {
    const none = sectionsWith(officeGaps, { eligibility: null }).byId.filing;
    expect(none.missing).toEqual(['filingFee', 'whereToFile', 'whoCanRun']);
    const asksNothing = sectionsWith(officeGaps, { eligibility: [] }).byId.filing;
    expect(asksNothing.missing).not.toContain('whoCanRun');
    expect(asksNothing.known).not.toContain('eligibility');
  });

  it('holds a value of zero and an empty list of benefits', () => {
    const sections = sectionsWith(officeGaps, { filingFeeCents: 0, benefits: [] });
    expect(sections.byId.filing.known).toContain('filingFeeCents');
    expect(sections.byId.pay.known).toContain('benefits');
  });

  it('has no impact to show while nothing on file says what the office decides', () => {
    const { known } = sectionsWith(officeReady, { impact: 0 }).byId.effort;
    expect(known).toContain('impact');
    const bare = sectionsWith(officeReady, { impact: 0, issues: [], powers: [], ease: null });
    expect(bare.byId.effort.known).not.toContain('impact');
    expect(bare.byId.controls.missing).toEqual(['powers']);
  });

  it('lacks no deadline where there is no election or no filing', () => {
    expect(dataOf(officeNoElection).sections.byId.filing.missing).not.toContain('filingDeadline');
    expect(dataOf(officeNoElection).sections.byId.filing.missing).not.toContain('electionDay');
    const caucus = dataOf(officePartySelection).sections.byId.filing;
    expect(caucus.missing).not.toContain('filingDeadline');
    expect(caucus.known).toContain('partySelection');
    // With an election known the page does not say it, so the section does not hold it.
    const known = (partySelection: 'caucus' | 'primary_ballot') =>
      sectionsWith(officeReady, { partySelection }).byId.filing.known;
    expect(known('caucus')).not.toContain('partySelection');
    expect(known('primary_ballot')).toContain('partySelection');
  });

  it('lacks neither the day of a vote on file nor the day filing closed once it has closed', () => {
    const closed = {
      nextElection: null,
      nextElectionDetail: null,
      filingStatus: 'closed',
    } as const;
    const { known, missing } = sectionsWith(officeReady, closed).byId.filing;
    expect(known).toContain('electionDate');
    expect(missing).not.toContain('electionDay');
    expect(missing).not.toContain('filingDeadline');
    // With no vote on file, its day is what is still collected.
    const none = sectionsWith(officeReady, { ...closed, upcomingElections: [] });
    expect(none.byId.filing.missing).toContain('electionDay');
  });

  it('never holds and lacks the same thing twice over the page', () => {
    for (const [name, vm] of Object.entries(fixtures)) {
      if (typeof vm !== 'object' || !('status' in vm) || vm.status !== 'ready') continue;
      const { byId, empty } = vm.data.sections;
      const missing = OFFICE_SECTION_ORDER.flatMap((id) => byId[id].missing);
      expect(new Set(missing).size, name).toBe(missing.length);
      for (const id of empty) {
        expect(byId[id].known, `${name} ${id}`).toEqual([]);
      }
    }
  });
});

describe('the empty sections', () => {
  it('are named in the order of the page', () => {
    expect(GAPS.empty).toEqual(expect.arrayContaining(['results', 'budget', 'board']));
    expect(GAPS.empty.map((id) => OFFICE_SECTION_ORDER.indexOf(id))).toEqual(
      GAPS.empty.map((id) => OFFICE_SECTION_ORDER.indexOf(id)).toSorted((a, b) => a - b),
    );
  });

  it('are none for a full record', () => {
    expect(dataOf(officeWinAllKnown).sections.empty).not.toContain('win');
    expect(dataOf(officeBoard).sections.empty).not.toContain('board');
  });

  it('leave out what does not apply to the office', () => {
    // One person holds it: there is no board to know. A nonpartisan office has no lean to miss.
    const one = sectionsWith(officeAllUnknown, { boardControl: null, partisan: false });
    expect(one.empty).not.toContain('board');
    expect(one.empty).not.toContain('lean');
    // A part that is switched off is not a gap.
    expect(dataOf(officeWinSwitchedOff).sections.byId.win.missing).toEqual([]);
  });

  it('leave out the results and what it takes to win where the page says how it is won', () => {
    for (const vm of [officePresident, officeVicePresident]) {
      const { office, depth, sections } = dataOf(vm);
      expect(depth.electoral).not.toBeNull();
      expect(sections.byId.results.known).toEqual([]);
      expect(sections.empty).not.toContain('results');
      expect(sections.empty).not.toContain('win');
      expect(sections.byId.win.missing).not.toContain('votesToWin');
      // What the block does not say is still named.
      expect(sections.empty).toContain('budget');
      // The same office without a count of electoral votes says neither.
      const none = sectionsWith(vm, { ...office, electoral: null });
      expect(none.empty).toEqual(expect.arrayContaining(['results', 'win']));
    }
  });

  it('do not name the holder of a seat known to be vacant', () => {
    expect(UNKNOWN.empty).toContain('holders');
    const vacant = sectionsWith(officeAllUnknown, { openSeat: 'vacant' });
    expect(vacant.empty).not.toContain('holders');
    expect(vacant.byId.holders.known).toEqual(['vacant']);
  });
});
