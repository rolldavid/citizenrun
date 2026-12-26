import { describe, expect, it } from 'vitest';
import { capitalized, firstSentence } from './sentence.ts';

const BOARD = 'the county board of elections.';

describe('capitalized', () => {
  it('begins a text with a capital, and leaves a name as its owner writes it', () => {
    expect(capitalized(BOARD)).toBe('The county board of elections.');
    expect(capitalized('a clerk')).toBe('A clerk');
    expect(capitalized("élu's office")).toBe("Élu's office");
    for (const text of ['The clerk', 'eFiling portal', '14 Fixture Lane', '']) {
      expect(capitalized(text)).toBe(text);
    }
  });
});

describe('firstSentence', () => {
  it('ends where the next sentence begins', () => {
    expect(firstSentence(`${BOARD} Its office is open on weekdays.`)).toBe(BOARD);
    // A word that only holds one of the words of a condition is none.
    expect(firstSentence(`${BOARD} Notices are sent to Clifford Whenley.`)).toBe(BOARD);
    expect(firstSentence('Is it "here?" Yes. No.')).toBe('Is it "here?"');
  });

  it('goes on after a short form, an initial and a number', () => {
    for (const text of [
      'The clerk at 14 St. Fixture Road',
      'The office of the U.S. Attorney',
      'The clerk under Rev. Stat. No. 12.5',
      'The desk of J. Fixture',
      'Open until 5 p.m. Monday',
      'Effective Jan. 1, 2099, council members are paid $900 a month',
      'Set on Aug. 3, 2026, by the council',
      'Under Ord. 2024-15 and Res. 12 of the council',
      'The clerk of Fixture Twp. Board',
      'The Atty. Gen. Office and the Lt. Gov. Office',
      'Set by Minn. Stat. 204B.06',
      'Eff. Jan. 1, 2099, council member pay will increase',
      'The Mun. Clerk, the Elec. Board and the Comp. Office',
      'The mbr. Fixture and the supv. Fixture',
      'Set by the Zzq. Board',
      'Ask the Clerk. Bring two copies',
      'The desk of Sept. Fixture Dist. No. 4',
      '1. A petition 2) A fee',
    ]) {
      expect(firstSentence(text)).toBe(text);
    }
    expect(firstSentence(BOARD)).toBe(BOARD);
    expect(firstSentence('Effective Jan. 1, 2099, pay rises. The council voted on it.')).toBe(
      'Effective Jan. 1, 2099, pay rises.',
    );
    expect(firstSentence('the board, etc. or the clerk')).toBe('the board, etc. or the clerk');
  });

  it('is the whole text where the rest puts a condition on it', () => {
    for (const rest of [
      'For a district spanning counties, use the largest.',
      'For an open seat, file with the state.',
      'Unless the seat is new, file by mail.',
      'Mail is taken, except on the last day.',
      'If the office is closed, file the next day.',
      'However, judges file with the state.',
      'Only paper forms are taken.',
      'For judges, the state.',
      'In a county with no board, the clerk.',
      'Where there is no board, the clerk.',
      'Or the clerk.',
      'Candidates of a party go to its chair.',
      'Judges file with the state.',
      'It opens at 8. In an open seat, the state.',
      'Judges do not file here.',
      'It opens at 8. Bring a copy unless you file online.',
    ]) {
      const text = `${BOARD} ${rest}`;
      expect(firstSentence(text), rest).toBe(text);
    }
  });
});
