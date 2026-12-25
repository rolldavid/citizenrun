import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  closeRollCalls,
  parseListedRollCalls,
  parseRollCallsFromText,
  parseSegmentNames,
  stripRollCallTitle,
  tallyCountAgrees,
} from './roll-call-text.ts';

describe('printed roll-call text parser', () => {
  it('parses labeled roll calls with stated counts, Representative titles, and multiple buckets', () => {
    const minutes = `
      Item 12. Ordinance amending transit fare zones.
      Motion carried by the following vote:
      Ayes (5): Mayor Rowan Fairweather, Representative Maya Lin, Representative Carlos Vega, Councilman Theo Okonkwo, and Ward 4 Priya Ramaswamy.
      Nays (1): Representative Elena Novak.
      Absent (1): Dr. Elias Brandt-Suarez.
      Recused (0): None.
    `;

    const rolls = parseRollCallsFromText(minutes);
    expect(rolls).toHaveLength(1);
    const [roll] = rolls;
    expect(roll?.yes).toEqual([
      'Rowan Fairweather',
      'Maya Lin',
      'Carlos Vega',
      'Theo Okonkwo',
      'Priya Ramaswamy',
    ]);
    expect(roll?.no).toEqual(['Elena Novak']);
    expect(roll?.absent).toEqual(['Elias Brandt-Suarez']);
    expect(roll?.recused).toEqual([]);
    expect(roll?.stated).toEqual({ yes: 5, no: 1, absent: 1, recused: 0 });
    expect(roll === undefined ? null : tallyCountAgrees(roll)).toBe(true);
  });

  it('drops roll calls with only one member name', () => {
    const minutes = `
      Ayes (1): Maya Lin.
      Nays (0): None.
    `;
    expect(parseRollCallsFromText(minutes)).toEqual([]);
  });

  it('flags tally count mismatches and returns null when no counts are printed', () => {
    const mismatched = `
      Ayes (4): Fairweather, Lin, Vega.
      Nays (0): None.
    `;
    const uncounted = `
      Ayes: Fairweather, Lin, Vega.
      Nays: Novak.
    `;
    const [r1] = parseRollCallsFromText(mismatched);
    const [r2] = parseRollCallsFromText(uncounted);
    expect(r1 === undefined ? null : tallyCountAgrees(r1)).toBe(false);
    expect(r2 === undefined ? null : tallyCountAgrees(r2)).toBeNull();
    expect(r2?.yes).toEqual(['Fairweather', 'Lin', 'Vega']);
    expect(r2?.no).toEqual(['Novak']);
  });

  it('parses line-by-line listed roll calls ("Name: Aye") including Representatives', () => {
    const text = `
      Representative Maya Lin: Aye
      Representative Carlos Vega: Aye
      Representative Elena Novak: Nay
      Mayor Rowan Fairweather: Aye
      Councilmember Theo Okonkwo: Absent
    `;
    const rolls = parseListedRollCalls(text);
    expect(rolls).toHaveLength(1);
    expect(rolls[0]).toMatchObject({
      yes: ['Maya Lin', 'Carlos Vega', 'Rowan Fairweather'],
      no: ['Elena Novak'],
      absent: ['Theo Okonkwo'],
    });
  });

  it('closes meeting roster and drops single-occurrence non-roster noise', () => {
    const text = `
      Item 1. Ayes: Fairweather, Lin, Vega, Novak. Nays: None.
      Item 2. Ayes: Fairweather, Lin, Vega. Nays: Novak.
      Item 3. Ayes: Fairweather, Lin, Novak. Nays: Vega.
      Item 4. Ayes: Fairweather, Lin, Vega, Novak, Guest Speaker. Nays: None.
    `;
    const parsed = parseRollCallsFromText(text);
    const { roster, rolls, dropped } = closeRollCalls(parsed);
    expect(roster).toEqual(['Fairweather', 'Lin', 'Novak', 'Vega']);
    expect(dropped).toEqual(['Guest Speaker']);
    expect(rolls).toHaveLength(4);
    expect(rolls[3]?.yes).toEqual(['Fairweather', 'Lin', 'Vega', 'Novak']);
  });

  it('strips Representative / Representatives titles cleanly', () => {
    expect(stripRollCallTitle('Representative Maya Lin')).toBe('Maya Lin');
    expect(stripRollCallTitle('Representatives Carlos Vega')).toBe('Carlos Vega');
    expect(stripRollCallTitle('Rep. Elena Novak')).toBe('Elena Novak');
  });

  it('refuses personal contact data (emails, phone numbers, street addresses)', () => {
    const poisoned = `
      Ayes: Maya Lin, resident@example.org, 555-201-9988, 742 Evergreen Terrace, Carlos Vega.
      Nays: Elena Novak.
    `;
    const names = parseSegmentNames(
      'Maya Lin, resident@example.org, 555-201-9988, 742 Evergreen Terrace, Carlos Vega',
    );
    expect(names).toEqual(['Maya Lin', 'Carlos Vega']);
    const rolls = parseRollCallsFromText(poisoned);
    for (const roll of rolls) {
      for (const list of [roll.yes, roll.no, roll.absent, roll.abstain, roll.recused]) {
        for (const name of list) {
          expect(looksPersonal(name), name).toBe(false);
          expect(name).not.toMatch(/example\.org|555-201|Evergreen/);
        }
      }
    }
  });
});
