import { describe, expect, it } from 'vitest';
import {
  AGREED_TEXT,
  ATTENDANCE,
  MOTION,
  OPTIONS,
  OUTCOME,
  TITLE,
  VOTES,
  answer,
  item,
  minutesText,
} from './__fixtures__/minutes/zz-minutes.ts';
import { QUOTE_JOIN, assembleMinutes } from './minutes-assemble.ts';
import {
  linkDate,
  minutesMotionKind,
  monthsBefore,
  ocrSuspect,
  statedTally,
} from './minutes-validity.ts';

describe('assembleMinutes', () => {
  it('agreed roll call', () => {
    const out = assembleMinutes(AGREED_TEXT, answer([item()]), answer([item()]), OPTIONS);
    expect(out.dropped).toEqual({});
    expect(out.agreed).toBe(true);
    expect(out.items).toHaveLength(1);
    const [kept] = out.items;
    expect(kept?.voteBasis).toBe('named');
    expect(kept?.votes.map((vote) => vote.option)).toEqual(['yes', 'yes', 'yes', 'no']);
    expect(kept?.votes.every((vote) => vote.voteBasis === 'named')).toBe(true);
    expect(kept?.sourceQuote).toBe(VOTES);
    expect(kept?.meetingDate).toBe('2026-01-13');
    expect(kept?.title).toBe(TITLE);
    expect(kept?.paragraph).toBe([TITLE, MOTION, OUTCOME].join('\n'));
  });

  it('a pass disagrees on one member', () => {
    const b = item({
      votes: [
        { name: 'Fixture Member 1', option: 'yes' },
        { name: 'Fixture Member 2', option: 'yes' },
        { name: 'Fixture Member 3', option: 'yes' },
        { name: 'Fixture Member 4', option: 'abstain' },
      ],
    });
    const out = assembleMinutes(AGREED_TEXT, answer([item()]), answer([b]), OPTIONS);
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ pass_disagreement: 1 });
    expect(out.agreed).toBe(false);
  });

  it('a no on a motion to deny', () => {
    const motion = 'Motion to deny the appeal';
    const text = minutesText([TITLE, `${motion}.`, VOTES, OUTCOME]);
    const denied = item({ motion_quote: motion });
    const out = assembleMinutes(text, answer([denied]), answer([denied]), OPTIONS);
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ not_final: 1 });
  });

  it('unanimous without attendance', () => {
    const outcome = 'Motion carried unanimously.';
    const text = minutesText([TITLE, `${MOTION}.`, outcome]);
    const unanimous = item({
      unanimous: true,
      votes: [],
      votes_quote: null,
      outcome_quote: outcome,
    });
    const out = assembleMinutes(text, answer([unanimous]), answer([unanimous]), OPTIONS);
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ unanimous_without_attendance: 1 });
  });

  it('unanimous with attendance', () => {
    const outcome = 'Motion carried unanimously.';
    const text = minutesText([ATTENDANCE, TITLE, `${MOTION}.`, outcome]);
    const attendance = {
      present: ['Fixture Member 1', 'Fixture Member 2', 'Fixture Member 3'],
      absent: ['Fixture Member 4'],
      quote: ATTENDANCE,
    };
    const unanimous = item({
      unanimous: true,
      votes: [],
      votes_quote: null,
      outcome_quote: outcome,
    });
    const out = assembleMinutes(
      text,
      answer([unanimous], { attendance }),
      answer([unanimous], { attendance }),
      OPTIONS,
    );
    expect(out.dropped).toEqual({});
    expect(out.items[0]?.voteBasis).toBe('tally_derived');
    expect(out.items[0]?.votes).toEqual([
      { name: 'Fixture Member 1', option: 'yes', voteBasis: 'tally_derived' },
      { name: 'Fixture Member 2', option: 'yes', voteBasis: 'tally_derived' },
      { name: 'Fixture Member 3', option: 'yes', voteBasis: 'tally_derived' },
      { name: 'Fixture Member 4', option: 'absent', voteBasis: 'tally_derived' },
    ]);
    expect(out.items[0]?.sourceQuote).toBe(`${outcome}${QUOTE_JOIN}${ATTENDANCE}`);
  });

  it('keeps an explicitly named abstainer distinct from attendance-derived yes votes', () => {
    const outcome = 'Motion carried unanimously with Fixture Member 3 abstaining.';
    const text = minutesText([ATTENDANCE, TITLE, `${MOTION}.`, outcome]);
    const attendance = {
      present: ['Fixture Member 1', 'Fixture Member 2', 'Fixture Member 3'],
      absent: ['Fixture Member 4'],
      quote: ATTENDANCE,
    };
    const unanimous = item({
      unanimous: true,
      votes: [{ name: 'Fixture Member 3', option: 'abstain' }],
      votes_quote: null,
      outcome_quote: outcome,
    });
    const out = assembleMinutes(
      text,
      answer([unanimous], { attendance }),
      answer([unanimous], { attendance }),
      OPTIONS,
    );
    expect(out.dropped).toEqual({});
    expect(out.items[0]?.voteBasis).toBe('tally_derived');
    expect(out.items[0]?.votes).toEqual([
      { name: 'Fixture Member 1', option: 'yes', voteBasis: 'tally_derived' },
      { name: 'Fixture Member 2', option: 'yes', voteBasis: 'tally_derived' },
      { name: 'Fixture Member 3', option: 'abstain', voteBasis: 'named' },
      { name: 'Fixture Member 4', option: 'absent', voteBasis: 'tally_derived' },
    ]);
  });

  it('a unanimous item whose attendance only one pass lists is dropped', () => {
    const outcome = 'Motion carried unanimously.';
    const text = minutesText([ATTENDANCE, TITLE, `${MOTION}.`, outcome]);
    const attendance = { present: ['Fixture Member 1'], absent: [], quote: ATTENDANCE };
    const unanimous = item({
      unanimous: true,
      votes: [],
      votes_quote: null,
      outcome_quote: outcome,
    });
    const out = assembleMinutes(
      text,
      answer([unanimous], { attendance }),
      answer([unanimous]),
      OPTIONS,
    );
    expect(out.dropped).toEqual({ unanimous_without_attendance: 1 });
    expect(out.counts).toEqual({ attendance_one_pass: 1 });
  });

  it('tally mismatch', () => {
    const outcome = 'Motion carried 4-1.';
    const text = minutesText([TITLE, `${MOTION}.`, VOTES, outcome]);
    const mismatch = item({ outcome_quote: outcome });
    const out = assembleMinutes(text, answer([mismatch]), answer([mismatch]), OPTIONS);
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ tally_mismatch: 1 });
  });

  it('ungrounded votes quote', () => {
    const ungrounded = item({ votes_quote: 'Ayes: Fixture Member 1, Fixture Member 9.' });
    const out = assembleMinutes(AGREED_TEXT, answer([ungrounded]), answer([ungrounded]), OPTIONS);
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ ungrounded: 1 });
  });

  it('duplicate name', () => {
    const twice = item({
      votes: [
        { name: 'Fixture Member 1', option: 'yes' },
        { name: 'Fixture Member 1', option: 'yes' },
        { name: 'Fixture Member 2', option: 'yes' },
        { name: 'Fixture Member 4', option: 'no' },
      ],
    });
    const out = assembleMinutes(AGREED_TEXT, answer([twice]), answer([twice]), OPTIONS);
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ duplicate_name: 1 });
  });

  it('too many voters', () => {
    const out = assembleMinutes(AGREED_TEXT, answer([item()]), answer([item()]), {
      ...OPTIONS,
      seats: 3,
    });
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ too_many_voters: 1 });
  });

  it('ocr suspect text', () => {
    const scrambled = '|| ~~ ;; l1|, ., ~~ -- // ** ## ^^ Ayes: ~~ ;; ||'.repeat(5);
    const out = assembleMinutes(scrambled, answer([item()]), answer([item()]), OPTIONS);
    expect(out.items).toEqual([]);
    expect(out.dropped).toEqual({ ocr_suspect: 1 });
  });

  it('an item only one pass returns is dropped', () => {
    const out = assembleMinutes(AGREED_TEXT, answer([item()]), answer([]), OPTIONS);
    expect(out.dropped).toEqual({ one_pass: 1 });
    expect(out.agreed).toBe(false);
  });

  it('a meeting date out of the window falls back to the link date, else the item is dropped', () => {
    const late = answer([item()], { meeting_date: '2026-04-01' });
    expect(assembleMinutes(AGREED_TEXT, late, late, OPTIONS).dropped).toEqual({ no_date: 1 });
    const linked = assembleMinutes(AGREED_TEXT, late, late, {
      ...OPTIONS,
      documentDate: '2026-01-12',
    });
    expect(linked.items[0]?.meetingDate).toBe('2026-01-12');
  });

  it('a long title is cut and counted', () => {
    const title = `Item 5. ${'Fixture words of the resurfacing contract '.repeat(60)}`;
    const text = minutesText([title, `${MOTION}.`, VOTES, OUTCOME]);
    const long = item({ title_quote: title });
    const out = assembleMinutes(text, answer([long]), answer([long]), OPTIONS);
    expect(out.counts).toEqual({ title_cut: 1 });
    expect(out.items[0]?.title.endsWith('…')).toBe(true);
    expect(Array.from(out.items[0]?.title ?? '').length).toBeLessThanOrEqual(2000);
    expect(out.items[0]?.titleWhole).toBe(title);
  });
});

describe('the validity rules', () => {
  it('only a passage motion is final', () => {
    expect(minutesMotionKind('Motion to approve the contract')).toBe('passage');
    expect(minutesMotionKind('Motion to adopt Resolution 26-4')).toBe('passage');
    expect(minutesMotionKind('Motion to deny the appeal')).toBe('not_final');
    expect(minutesMotionKind('Motion to table the ordinance')).toBe('not_final');
    expect(minutesMotionKind('Motion to approve the amendment')).toBe('not_final');
    expect(minutesMotionKind('Motion carried')).toBe('not_final');
  });

  it('a stated tally', () => {
    expect(statedTally('Motion carried 4-1.')).toEqual({ yes: 4, no: 1 });
    expect(statedTally('carried 5 to 0')).toEqual({ yes: 5, no: 0 });
    expect(statedTally('carried unanimously')).toBeNull();
  });

  it('a scrambled layer is suspect and prose is not', () => {
    expect(ocrSuspect(AGREED_TEXT)).toBe(false);
    expect(ocrSuspect('|| ~~ ;; l1|, ., ~~ -- // **')).toBe(true);
    expect(ocrSuspect('')).toBe(true);
  });

  it('the date a link names', () => {
    expect(linkDate('Council Minutes January 13, 2026')).toBe('2026-01-13');
    expect(linkDate('/minutes/2026-01-13-council-minutes.html')).toBe('2026-01-13');
    expect(linkDate('Minutes 1/13/2026')).toBe('2026-01-13');
    expect(linkDate('minutes_20260113.pdf')).toBe('2026-01-13');
    expect(linkDate('13 January 2026')).toBe('2026-01-13');
    expect(linkDate('Minutes 2/30/2026')).toBeNull();
    expect(linkDate('Parks')).toBeNull();
  });

  it('the window starts 24 months back', () => {
    expect(monthsBefore('2026-03-01', 24)).toBe('2024-03-01');
    expect(monthsBefore('2026-03-31', 1)).toBe('2026-02-28');
  });
});
