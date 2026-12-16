import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_CTX,
  NO_PHOTO_OPTIONS,
  OFFICE_HERO_FIXTURES,
  RUN_AGAINST_FIXTURES,
} from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { buildOfficeHeroModel } from '../model/office-hero.ts';
import { runForApplies } from '../model/office-text.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { kickerFitProblems, officeTopFitProblems, runAgainstFitProblems } from './fit.ts';
import { modelOf, t } from './testing/support.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const known = modelOf(RUN_AGAINST_FIXTURES.known);

describe('fit problems', () => {
  it('fixtures keep to their slots', () => {
    // A kicker that names the office holds data, which the region may cut; a catalog label may not be.
    for (const [name, data] of Object.entries(RUN_AGAINST_FIXTURES)) {
      expect(
        runAgainstFitProblems(modelOf(data), { kickerHoldsData: runForApplies(data) }),
        name,
      ).toEqual([]);
    }
    for (const [name, data] of Object.entries(OFFICE_HERO_FIXTURES)) {
      expect(
        officeTopFitProblems(buildOfficeHeroModel(data, t, FIXTURE_CTX, NO_PHOTO_OPTIONS), {
          kickerHoldsData: runForApplies(data),
        }),
        name,
      ).toEqual([]);
    }
  });

  it('a data title may be cut', () => {
    const model = modelOf(RUN_AGAINST_FIXTURES.runForLongTitle);
    const capitals = 'RUN FOR FIXTURE REGIONAL WATER AND SANITATION DISTRICT BOARD MEMBERS';
    expect(runAgainstFitProblems(model, { kickerHoldsData: true })).toEqual([]);
    expect(officeTopFitProblems(model.top, { kickerHoldsData: true })).toEqual([]);
    // The checks are still made for a catalog label, and by default.
    const over = [`kicker label "${capitals}" is over 30 characters`];
    expect(runAgainstFitProblems(model, { kickerHoldsData: false })).toEqual(over);
    expect(runAgainstFitProblems(model)).toEqual(over);
    expect(officeTopFitProblems(model.top)).toEqual(over);

    // Within the 30 characters and still too wide for the row: the cut is named, unless it is data.
    const wide: RunAgainstModel = {
      ...known,
      top: { ...known.top, kicker: { issueId: 'property-taxes', label: 'W'.repeat(30) } },
    };
    expect(runAgainstFitProblems(wide)).toEqual([`kicker label "${'W'.repeat(30)}" is cut`]);
    expect(runAgainstFitProblems(wide, { kickerHoldsData: true })).toEqual([]);

    // Only the kicker's checks are left out: every other line is checked as before.
    const caption = 'a'.repeat(45);
    expect(
      runAgainstFitProblems(
        { ...model, big: { ...model.big, caption } },
        { kickerHoldsData: true },
      ),
    ).toEqual([`caption "${caption}" is over 40 characters`]);
    expect(
      officeTopFitProblems(
        { ...model.top, sticker: 'Nobody ran in 2022.' },
        { kickerHoldsData: true },
      ),
    ).toEqual(['sticker "NOBODY RAN IN 2022." is over 18 characters']);
  });

  it('a problem is found', () => {
    const caption = 'a'.repeat(45);
    const longCaption: RunAgainstModel = { ...known, big: { ...known.big, caption } };
    expect(runAgainstFitProblems(longCaption)).toEqual([
      `caption "${caption}" is over 40 characters`,
    ]);

    const label = 'Votes left to win.';
    expect(label.length).toBe(18);
    const longLabel: RunAgainstModel = {
      ...known,
      facts: [{ ...known.facts[0], label }, known.facts[1]],
    };
    expect(runAgainstFitProblems(longLabel)).toEqual([
      'fact label "Votes left to win." is over 17 characters',
    ]);

    const line = 'Pay: fixture-county-records.example, Nov';
    expect(line.length).toBe(40);
    const longSource: RunAgainstModel = { ...known, sources: [known.sources[0] ?? '', line] };
    expect(runAgainstFitProblems(longSource)).toEqual([
      `source line "${line}" is over 39 characters`,
    ]);
  });

  it('names each kind of line that leaves its slot', () => {
    const problems = runAgainstFitProblems({
      top: { ...known.top, kicker: { issueId: null, label: 'x'.repeat(31) } },
      big: { kind: 'figure', value: '$123,456,789,012', aboutWord: 'roughly', caption: 'a year' },
      facts: [
        { kind: 'phrase', phrase: 'not known as of yet', label: 'Pay', dateLine: null },
        {
          kind: 'figure',
          value: '1,234,567,890',
          aboutWord: null,
          label: 'Days left to file',
          flag: true,
          dateLine: 'closes Wednesday, Nov 25',
        },
      ],
      sources: [],
    });
    expect(problems).toEqual([
      `kicker label "${'X'.repeat(31)}" is over 30 characters`,
      'big number "$123,456,789,012" does not fit its tile',
      'estimate word "roughly" is over 6 characters',
      'fact phrase "not known as of yet" is over 18 characters',
      'fact figure "1,234,567,890" does not fit its tile',
      'fact label "Days left to file" is over 16 characters',
      'date line "closes Wednesday, Nov 25" is over 20 characters',
    ]);
  });

  it('a kicker has less room on a poster, where it stops short of the glow', () => {
    const label = 'x'.repeat(27);
    expect(kickerFitProblems({ issueId: null, label }, 'paper')).toEqual([]);
    expect(kickerFitProblems({ issueId: null, label }, 'poster')).toEqual([
      `kicker label "${'X'.repeat(27)}" is over 26 characters`,
    ]);
    // Within its budget and still too wide for the pill: the label is cut, and the cut is named.
    const wide = { issueId: 'property-taxes', label: 'W'.repeat(26) };
    expect(kickerFitProblems(wide, 'poster')).toEqual([`kicker label "${'W'.repeat(26)}" is cut`]);
  });

  it('a sticker keeps to its budget and to the holder column', () => {
    const withSticker = (sticker: string): RunAgainstModel => ({
      ...known,
      top: { ...known.top, sticker },
    });
    expect(runAgainstFitProblems(withSticker('Open seat'))).toEqual([]);
    expect(runAgainstFitProblems(withSticker('Nobody ran in 2022'))).toEqual([]);
    expect(runAgainstFitProblems(withSticker('Nobody ran in 2022.'))).toEqual([
      'sticker "NOBODY RAN IN 2022." is over 18 characters',
    ]);
    expect(runAgainstFitProblems(withSticker('W'.repeat(18)))).toEqual([
      `sticker "${'W'.repeat(18)}" is wider than the holder column`,
    ]);
  });
});
