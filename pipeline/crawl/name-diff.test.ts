import { describe, expect, it } from 'vitest';
import {
  comparePageTextNames,
  countOfficeVacancyMentions,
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
    expect(diff.oldNames).toEqual(['alice one', 'bob two', 'carol three']);
    expect(diff.newNames).toEqual([]);
  });

  it('treats a missing previous text as a normal changed page (no_previous_text)', () => {
    const diff = comparePageTextNames(null, baseRoster);
    expect(diff.kind).toBe('no_previous_text');
    expect(diff.shouldExtract).toBe(true);
    expect(diff.oldNames).toEqual([]);
    expect(diff.newNames).toEqual(['alice one', 'bob two', 'carol three']);
  });
});
