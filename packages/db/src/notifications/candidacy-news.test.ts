import type { CandidacyNews } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { candidacyNews } from './candidacy-news.ts';
import type { CandidacyLine } from './candidacy-news.ts';

// The candidacies of one person in one election, by hand. A letter sorts before the next.
const A = '018f0000-0000-7000-8000-00000000000a';
const B = '018f0000-0000-7000-8000-00000000000b';

type Step = string | { absent: string };

function steps(...path: Step[]): unknown[] {
  return path.map((step, day) => ({
    status: typeof step === 'string' ? step : step.absent,
    on: `2027-01-${String(day + 1).padStart(2, '0')}`,
    source_url: 'https://elections.example.gov/list',
    ...(typeof step === 'string' ? {} : { absent: true }),
  }));
}

function line(id: string, ...path: Step[]): CandidacyLine {
  const last = path.at(-1) ?? 'filed';
  return { id, status: typeof last === 'string' ? last : last.absent, history: steps(...path) };
}

/** The news of A, whose history a load found as `before` and which now reads as `now`. */
function newsOf(before: Step[], now: Step[], others: CandidacyLine[] = []) {
  return candidacyNews({ id: A, before: steps(...before) }, [line(A, ...now), ...others]);
}

describe('the news of one candidacy', () => {
  it.each<[string, Step[], Step[], { news: CandidacyNews; step: number }]>([
    ['qualified', ['filed'], ['filed', 'qualified'], { news: 'qualified', step: 1 }],
    ['on the ballot', ['filed'], ['filed', 'on_ballot'], { news: 'on_ballot', step: 1 }],
    [
      'advanced',
      ['filed', 'on_ballot'],
      ['filed', 'on_ballot', 'advanced'],
      { news: 'advanced', step: 1 },
    ],
    ['withdrawn', ['filed'], ['filed', 'withdrawn'], { news: 'withdrawn', step: 1 }],
    ['disqualified', ['filed'], ['filed', 'disqualified'], { news: 'disqualified', step: 1 }],
    [
      'disqualified, not withdrawn as said before',
      ['filed', 'withdrawn'],
      ['filed', 'withdrawn', 'disqualified'],
      { news: 'disqualified', step: 1 },
    ],
    [
      'a candidate again',
      ['filed', 'withdrawn'],
      ['filed', 'withdrawn', 'filed'],
      { news: 'again', step: 1 },
    ],
    [
      'withdrawn a second time',
      ['filed', 'withdrawn', 'filed'],
      ['filed', 'withdrawn', 'filed', 'withdrawn'],
      { news: 'withdrawn', step: 2 },
    ],
    [
      'back a second time, at once further than before',
      ['filed', 'withdrawn', 'filed', 'disqualified'],
      ['filed', 'withdrawn', 'filed', 'disqualified', 'on_ballot'],
      { news: 'again', step: 2 },
    ],
  ])('%s', (_, before, now, news) => {
    expect(newsOf(before, now)).toEqual({ ...news, candidacyId: A, contestId: A });
  });

  it.each<[string, Step[], Step[]]>([
    ['nothing new', ['filed'], ['filed']],
    ['no list has the person any more', ['filed'], ['filed', { absent: 'withdrawn' }]],
    ['seen again after an absence', ['filed', { absent: 'withdrawn' }], ['filed']],
    ['a step back', ['filed', 'qualified'], ['filed', 'qualified', 'filed']],
    [
      'forward again after a step back',
      ['filed', 'qualified', 'filed'],
      ['filed', 'qualified', 'filed', 'qualified'],
    ],
    [
      'the filing of a committee, which has its own notice',
      ['committee_registered'],
      ['committee_registered', 'qualified'],
    ],
    [
      'the end of a committee that never filed',
      ['committee_registered'],
      ['committee_registered', 'withdrawn'],
    ],
    [
      'a committee that comes back',
      ['committee_registered', 'withdrawn'],
      ['committee_registered', 'withdrawn', 'committee_registered'],
    ],
    ['a win, which the result tells', ['on_ballot'], ['on_ballot', 'won']],
    ['a loss, which the result tells', ['on_ballot'], ['on_ballot', 'lost']],
  ])('is none for %s', (_, before, now) => {
    expect(newsOf(before, now)).toBeNull();
  });

  it('a withdrawal by absence that a list then states is one', () => {
    expect(newsOf(['filed', { absent: 'withdrawn' }], ['filed', 'withdrawn'])).toEqual({
      candidacyId: A,
      contestId: A,
      news: 'withdrawn',
      step: 1,
    });
  });

  it('tells what holds now, not a step that a later load has passed', () => {
    expect(newsOf(['filed'], ['filed', 'withdrawn', 'filed'])).toBeNull();
    expect(newsOf(['filed'], ['filed', 'qualified', 'won'])).toBeNull();
    expect(newsOf(['filed'], ['filed', 'qualified', { absent: 'withdrawn' }])).toBeNull();
  });

  it('is none for a candidacy that is gone, or whose history cannot be read', () => {
    expect(candidacyNews({ id: A, before: steps('filed') }, [])).toBeNull();
    expect(
      candidacyNews({ id: A, before: 'filed' }, [{ id: A, status: 'withdrawn', history: null }]),
    ).toBeNull();
    // The status and its last step disagree: a value a hand has set.
    expect(
      candidacyNews({ id: A, before: steps('filed') }, [
        { id: A, status: 'filed', history: steps('filed', 'withdrawn') },
      ]),
    ).toBeNull();
  });
});

describe('one person on two party lines', () => {
  it('a line withdrawn while the other stands is no withdrawal from the race', () => {
    expect(newsOf(['filed'], ['filed', 'withdrawn'], [line(B, 'filed')])).toBeNull();
    expect(newsOf(['filed'], ['filed', 'disqualified'], [line(B, 'on_ballot')])).toBeNull();
  });

  it('is one once no line stands, the same whichever line is read', () => {
    const lines = [line(A, 'filed', 'withdrawn'), line(B, 'filed', 'withdrawn')];
    const told = { candidacyId: A, contestId: A, news: 'withdrawn', step: 1 };
    expect(candidacyNews({ id: A, before: steps('filed') }, lines)).toEqual(told);
    expect(candidacyNews({ id: B, before: steps('filed') }, lines)).toEqual(told);
  });

  it('names the line it is true of', () => {
    const lines = [line(A, 'filed', 'disqualified'), line(B, 'filed', 'withdrawn')];
    expect(candidacyNews({ id: B, before: steps('filed') }, lines)).toEqual({
      candidacyId: B,
      contestId: A,
      news: 'withdrawn',
      step: 1,
    });
  });

  it('the second line reaching the same status is told as the first was', () => {
    const lines = [line(A, 'filed', 'qualified'), line(B, 'filed', 'qualified')];
    const told = { candidacyId: A, contestId: A, news: 'qualified', step: 1 };
    expect(candidacyNews({ id: A, before: steps('filed') }, lines)).toEqual(told);
    expect(candidacyNews({ id: B, before: steps('filed') }, lines)).toEqual(told);
  });

  it('the second line reaching it later has the same name', () => {
    const first = [line(A, 'filed'), line(B, 'filed', 'qualified')];
    const then = [line(A, 'filed', 'qualified'), line(B, 'filed', 'qualified')];
    const told = { contestId: A, news: 'qualified', step: 1 };
    expect(candidacyNews({ id: B, before: steps('filed') }, first)).toMatchObject(told);
    expect(candidacyNews({ id: A, before: steps('filed') }, then)).toMatchObject(told);
  });

  it('a line that comes back while the other always stood is no return', () => {
    const lines = [line(A, 'filed'), line(B, 'filed', 'withdrawn', 'filed')];
    expect(candidacyNews({ id: B, before: steps('filed', 'withdrawn') }, lines)).toBeNull();
  });

  it('a second withdrawal after a return on one line is its own', () => {
    const lines = [
      line(A, 'filed', 'withdrawn'),
      line(B, 'filed', 'withdrawn', 'filed', 'withdrawn'),
    ];
    expect(
      candidacyNews({ id: B, before: steps('filed', 'withdrawn', 'filed') }, lines),
    ).toMatchObject({ news: 'withdrawn', step: 2 });
  });
});
