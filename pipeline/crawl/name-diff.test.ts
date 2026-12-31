import { describe, expect, it } from 'vitest';
import { applyVanishedNameQuestions } from '../stages/derive/holders.ts';
import {
  VANISHED_NAME_FOLLOW_UP_CHANNELS,
  comparePageTextNames,
  countOfficeVacancyMentions,
  evaluateVanishedBoardNames,
  extractRosterNames,
} from './name-diff.ts';

describe('extractRosterNames', () => {
  it('extracts normalized personal names while ignoring titles, dates, seat numbers, and boilerplate', () => {
    const text = [
      'Town of Fixtureville - Elected Officials',
      'Mayor: Jane Doe',
      'Vice Mayor: Robert "Bob" Miller',
      'Council Member Ward 1 - Ellis Ward',
      'Council Member Ward 2 - April May',
      'District 3: SMITH, JOHN A.',
      'Seat 4: ELENA O’BRIEN',
      'Last updated May 14, 2026',
      'Copyright 2026 City Hall | Privacy Policy | All Rights Reserved',
      'Contact Us | Main Menu | Quick Links | North Carolina',
    ].join('\n');

    expect(extractRosterNames(text)).toEqual([
      'april may',
      'elena obrien',
      'ellis ward',
      'jane doe',
      'john smith',
      'robert miller',
    ]);
  });

  it('preserves generational suffixes so Jr. and Sr. remain distinct', () => {
    const text = 'Supervisor: Thomas Grant Jr.\nClerk: Thomas Grant Sr.';
    expect(extractRosterNames(text)).toEqual(['thomas grant jr', 'thomas grant sr']);
  });
});

describe('countOfficeVacancyMentions', () => {
  it('counts vacancy phrases near office or seat terms and ignores unrelated text', () => {
    const withVacancy = [
      'City Council Roster',
      'District 1: Jane Doe',
      'District 2: Vacant',
      'Office of Town Clerk is currently open',
    ].join('\n');
    expect(countOfficeVacancyMentions(withVacancy)).toBe(2);

    const unrelated = 'Parking lot spaces are open on weekends. Building permits are available.';
    expect(countOfficeVacancyMentions(unrelated)).toBe(0);
  });
});

describe('comparePageTextNames', () => {
  const baseRoster = [
    'Board of Supervisors',
    'Chair: Alice One',
    'Supervisor District 1: Bob Two',
    'Supervisor District 2: Carol Three',
    'Updated December 20, 2026 | Copyright 2026',
  ].join('\n');

  it('treats formatting, footer, and date edits with identical names as unchanged_names', () => {
    const footerEdited = [
      'Board of Supervisors — Official Roster',
      'Chair: Alice One',
      'Supervisor District 1: Bob Two',
      'Supervisor District 2: Carol Three',
      'Last modified January 2, 2027 | Copyright 2027 | Accessibility Statement',
    ].join('\n');

    const diff = comparePageTextNames(baseRoster, footerEdited);
    expect(diff).toEqual({
      kind: 'unchanged_names',
      shouldExtract: false,
      vacancySignal: false,
      oldNames: ['alice one', 'bob two', 'carol three'],
      newNames: ['alice one', 'bob two', 'carol three'],
      addedNames: [],
      removedNames: [],
      oldVacancyMentions: 0,
      newVacancyMentions: 0,
    });
  });

  it('detects swapped, added, or removed roster names as names_changed', () => {
    const swapped = [
      'Board of Supervisors',
      'Chair: Alice One',
      'Supervisor District 1: Dana Fox',
      'Supervisor District 2: Carol Three',
    ].join('\n');

    const diff = comparePageTextNames(baseRoster, swapped);
    expect(diff.kind).toBe('names_changed');
    expect(diff.shouldExtract).toBe(true);
    expect(diff.vacancySignal).toBe(false);
    expect(diff.addedNames).toEqual(['dana fox']);
    expect(diff.removedNames).toEqual(['bob two']);
  });

  it('detects a newly vacant seat near an office word as vacancy_changed', () => {
    const vacant = [
      'Board of Supervisors',
      'Chair: Alice One',
      'Supervisor District 1: Vacant',
      'Supervisor District 2: Carol Three',
    ].join('\n');

    const diff = comparePageTextNames(baseRoster, vacant);
    expect(diff.kind).toBe('vacancy_changed');
    expect(diff.shouldExtract).toBe(true);
    expect(diff.vacancySignal).toBe(true);
    expect(diff.removedNames).toEqual(['bob two']);
    expect(diff.oldVacancyMentions).toBe(0);
    expect(diff.newVacancyMentions).toBe(1);
  });

  it('treats losing all names with no vacancy words as layout_loss and never a vacancy', () => {
    const brokenShell = 'Loading site... Please enable JavaScript. Cookie Preferences.';

    const diff = comparePageTextNames(baseRoster, brokenShell);
    expect(diff.kind).toBe('layout_loss');
    expect(diff.shouldExtract).toBe(false);
    expect(diff.vacancySignal).toBe(false);
    expect(diff.halfNamesGone).toBe(true);
    expect(diff.alarm).toBe('half_names_gone');
    expect(diff.oldNames).toEqual(['alice one', 'bob two', 'carol three']);
    expect(diff.newNames).toEqual([]);
  });

  it('flags >=50% name disappearance (oldCount >= 2) as half_names_gone / layout_loss without blocking full replacements', () => {
    const fourMembers = [
      'Board of Trustees',
      'Trustee: Alice One',
      'Trustee: Bob Two',
      'Trustee: Carol Three',
      'Trustee: David Four',
    ].join('\n');
    const twoMembers = ['Board of Trustees', 'Trustee: Alice One', 'Trustee: Bob Two'].join('\n');
    const halfGone = comparePageTextNames(fourMembers, twoMembers);
    expect(halfGone.kind).toBe('layout_loss');
    expect(halfGone.shouldExtract).toBe(false);
    expect(halfGone.halfNamesGone).toBe(true);
    expect(halfGone.alarm).toBe('half_names_gone');
    expect(halfGone.removedNames).toEqual(['carol three', 'david four']);

    // Full turnover replacing all 4 members with 4 new names is a genuine change, not layout loss.
    const fullTurnover = [
      'Board of Trustees',
      'Trustee: Elena Five',
      'Trustee: Frank Six',
      'Trustee: Grace Seven',
      'Trustee: Henry Eight',
    ].join('\n');
    const turnoverDiff = comparePageTextNames(fourMembers, fullTurnover);
    expect(turnoverDiff.kind).toBe('names_changed');
    expect(turnoverDiff.shouldExtract).toBe(true);
    expect(turnoverDiff.halfNamesGone).toBeUndefined();
  });

  it('treats a missing previous text as a normal changed page (no_previous_text)', () => {
    const diff = comparePageTextNames(null, baseRoster);
    expect(diff.kind).toBe('no_previous_text');
    expect(diff.shouldExtract).toBe(true);
    expect(diff.oldNames).toEqual([]);
    expect(diff.newNames).toEqual(['alice one', 'bob two', 'carol three']);
  });
});

describe('evaluateVanishedBoardNames (vanished-name rule)', () => {
  const sitting = [
    { personKey: 'p:1', name: 'Alice One', lastSeenOn: '2027-01-10', termEnd: '2029-01-01' },
    { personKey: 'p:2', name: 'Bob Two', lastSeenOn: '2027-01-10', termEnd: '2029-01-01' },
    { personKey: 'p:3', name: 'Carol Three', lastSeenOn: '2027-01-10', termEnd: '2029-01-01' },
    { personKey: 'p:4', name: 'David Four', lastSeenOn: '2027-01-10', termEnd: '2029-01-01' },
    { personKey: 'p:5', name: 'Elena Five', lastSeenOn: '2027-01-10', termEnd: '2029-01-01' },
  ];

  const fourRemaining = [
    'Town Council',
    'Member: Alice One',
    'Member: Carol Three',
    'Member: David Four',
    'Member: Elena Five',
  ].join('\n');

  const allFive = [
    'Town Council',
    'Member: Alice One',
    'Member: Bob Two',
    'Member: Carol Three',
    'Member: David Four',
    'Member: Elena Five',
  ].join('\n');

  it('flags one open question and zero lost names when one of five vanishes on two distinct days', () => {
    const result = evaluateVanishedBoardNames({
      officeKey: 'zz-sample-town-council',
      sittingHolders: sitting,
      reads: [
        { day: '2027-01-12', ok: true, pageText: fourRemaining },
        { day: '2027-01-13', ok: true, pageText: fourRemaining },
      ],
    });
    expect(result.keptHolders).toHaveLength(5);
    expect(result.layoutFaultReads).toBe(0);
    expect(result.openQuestions).toEqual([
      {
        officeKey: 'zz-sample-town-council',
        personKey: 'p:2',
        normalizedName: 'bob two',
        status: 'unconfirmed',
        unconfirmedSince: '2027-01-13',
        lastSeenOn: '2027-01-10',
        omittedDays: ['2027-01-12', '2027-01-13'],
        remainingKnownRatio: 0.8,
        followUpChannels: VANISHED_NAME_FOLLOW_UP_CHANNELS,
      },
    ]);
  });

  it('requires two distinct days (two reads on the same day or one failed read do not trigger)', () => {
    const sameDay = evaluateVanishedBoardNames({
      officeKey: 'zz-sample-town-council',
      sittingHolders: sitting,
      reads: [
        { day: '2027-01-12', ok: true, pageText: fourRemaining },
        { day: '2027-01-12', ok: true, pageText: fourRemaining },
        { day: '2027-01-13', ok: false, pageText: fourRemaining },
      ],
    });
    expect(sameDay.openQuestions).toEqual([]);
  });

  it('gives zero open questions when a page turns empty or drops more than half of the board', () => {
    const emptyPage = evaluateVanishedBoardNames({
      officeKey: 'zz-sample-town-council',
      sittingHolders: sitting,
      reads: [
        { day: '2027-01-12', ok: true, pageText: 'Town Council\nLoading...' },
        { day: '2027-01-13', ok: true, pageText: 'Town Council\nLoading...' },
      ],
    });
    expect(emptyPage.keptHolders).toHaveLength(5);
    expect(emptyPage.openQuestions).toEqual([]);
    expect(emptyPage.layoutFaultReads).toBe(2);

    // Only 2 of 5 remaining (40% < 50%): treated as redesign/layout fault, not vanished names.
    const twoRemaining = 'Town Council\nAlice One\nCarol Three';
    const redesign = evaluateVanishedBoardNames({
      officeKey: 'zz-sample-town-council',
      sittingHolders: sitting,
      reads: [
        { day: '2027-01-12', ok: true, pageText: twoRemaining },
        { day: '2027-01-13', ok: true, pageText: twoRemaining },
      ],
    });
    expect(redesign.openQuestions).toEqual([]);
    expect(redesign.layoutFaultReads).toBe(2);
  });

  it('clears the omission streak when the sitting member reappears on a later good read', () => {
    const recovered = evaluateVanishedBoardNames({
      officeKey: 'zz-sample-town-council',
      sittingHolders: sitting,
      reads: [
        { day: '2027-01-12', ok: true, pageText: fourRemaining },
        { day: '2027-01-13', ok: true, pageText: fourRemaining },
        { day: '2027-01-14', ok: true, pageText: allFive },
      ],
    });
    expect(recovered.openQuestions).toEqual([]);
  });

  it('keeps the sitting holder visible in holders until a replacement, vacancy, or term end resolves the question', () => {
    const evaluated = evaluateVanishedBoardNames({
      officeKey: 'zz-sample-town-council',
      sittingHolders: sitting,
      reads: [
        { day: '2027-01-12', ok: true, pageText: fourRemaining },
        { day: '2027-01-13', ok: true, pageText: fourRemaining },
      ],
    });
    const holderRows = sitting.map((m) => ({
      office_key: 'zz-sample-town-council',
      person_key: m.personKey,
      term_end: m.termEnd,
      until: null,
    }));

    // Unresolved: all 5 sitting holders stay visible; p:2 is marked unconfirmed with lastSeenOn.
    const unresolved = applyVanishedNameQuestions({
      holders: holderRows,
      questions: evaluated.openQuestions,
      today: '2027-01-14',
    });
    expect(unresolved.holders).toHaveLength(5);
    expect(unresolved.verificationByHolder.get('zz-sample-town-council|p:2')).toEqual({
      officeKey: 'zz-sample-town-council',
      personKey: 'p:2',
      status: 'unconfirmed',
      unconfirmedSince: '2027-01-13',
      lastSeenOn: '2027-01-10',
    });
    expect(unresolved.unconfirmedOffices.get('zz-sample-town-council')).toBe('2027-01-13');
    expect(unresolved.resolvedQuestions).toEqual([]);

    // Resolved by replacement, vacancy notice, or term end.
    const byReplacement = applyVanishedNameQuestions({
      holders: holderRows,
      questions: evaluated.openQuestions,
      today: '2027-01-14',
      replacedHolderKeys: new Set(['zz-sample-town-council|p:2']),
    });
    expect(byReplacement.verificationByHolder.size).toBe(0);
    expect(byReplacement.resolvedQuestions).toEqual([
      { officeKey: 'zz-sample-town-council', personKey: 'p:2', reason: 'replacement_named' },
    ]);

    const byVacancy = applyVanishedNameQuestions({
      holders: holderRows,
      questions: evaluated.openQuestions,
      today: '2027-01-14',
      vacantOffices: new Set(['zz-sample-town-council']),
    });
    expect(byVacancy.resolvedQuestions).toEqual([
      { officeKey: 'zz-sample-town-council', personKey: 'p:2', reason: 'stated_vacant' },
    ]);

    const byTermEnd = applyVanishedNameQuestions({
      holders: holderRows,
      questions: evaluated.openQuestions,
      today: '2029-01-02',
    });
    expect(byTermEnd.resolvedQuestions).toEqual([
      { officeKey: 'zz-sample-town-council', personKey: 'p:2', reason: 'term_ended' },
    ]);
  });
});
