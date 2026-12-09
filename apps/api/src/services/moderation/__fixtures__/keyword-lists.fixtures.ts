// Made-up terms that stand in for the keyword lists in tests, so no test holds a real term.

export const FIXTURE_KEYWORD_LISTS = {
  slurs: ['zzslurword', 'zz slur phrase'],
  threats: ['zz threat phrase'],
} as const satisfies { slurs: readonly string[]; threats: readonly string[] };

export const FIXTURE_SLUR = 'zzslurword';

export const FIXTURE_THREAT = 'zz threat phrase';
