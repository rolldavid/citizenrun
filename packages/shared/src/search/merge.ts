import { assertNever } from '../errors.ts';
import { startsWithQuestionWord } from './normalize.ts';
import { POWER_FIRST_SCORE, SCORE_EPSILON } from './powers.ts';

export type SearchType = 'all' | 'office' | 'person' | 'user';
export type SearchHit = {
  type: 'office' | 'person' | 'user';
  id: string;
  branch: 'power' | 'name';
};

/** The ordered, de-duplicated hits of one search; a null best power score never puts power first. */
export function mergeSearch(input: {
  type: SearchType;
  normalized: string;
  bestPowerScore: number | null;
  powerOffices: readonly string[];
  nameOffices: readonly string[];
  people: readonly string[];
  users: readonly string[];
}): { hits: SearchHit[]; powerFirst: boolean } {
  const question = startsWithQuestionWord(input.normalized);
  // D-292
  const powerFirst =
    (input.bestPowerScore !== null && input.bestPowerScore >= POWER_FIRST_SCORE - SCORE_EPSILON) ||
    question;
  const powerOffices = input.powerOffices.map((id): SearchHit => ({
    type: 'office',
    id,
    branch: 'power',
  }));
  const nameOffices = input.nameOffices.map((id): SearchHit => ({
    type: 'office',
    id,
    branch: 'name',
  }));
  const people = input.people.map((id): SearchHit => ({ type: 'person', id, branch: 'name' }));
  // L-search-merge: users are left out of `all` when the query starts with a question word.
  const users = input.users.map((id): SearchHit => ({ type: 'user', id, branch: 'name' }));
  let ordered: SearchHit[];
  switch (input.type) {
    case 'office':
      ordered = powerFirst ? [...powerOffices, ...nameOffices] : [...nameOffices, ...powerOffices];
      break;
    case 'person':
      ordered = people;
      break;
    case 'user':
      ordered = users;
      break;
    case 'all': {
      const allUsers = question ? [] : users;
      ordered = powerFirst
        ? [...powerOffices, ...nameOffices, ...people, ...allUsers]
        : [...nameOffices, ...people, ...powerOffices, ...allUsers];
      break;
    }
    default:
      return assertNever(input.type);
  }
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  for (const hit of ordered) {
    const key = `${hit.type}:${hit.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      hits.push(hit);
    }
  }
  return { hits, powerFirst };
}
