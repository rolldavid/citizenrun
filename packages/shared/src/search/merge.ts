import { assertNever } from '../errors.ts';
import { startsWithQuestionWord } from './normalize.ts';
import { POWER_FIRST_SCORE, SCORE_EPSILON } from './powers.ts';

export type SearchType = 'all' | 'office' | 'person' | 'user';
export type SearchHit = {
  type: 'office' | 'person' | 'user';
  id: string;
  branch: 'power' | 'name';
};

/** The seats of one body among so many offices of the powers in a row. */
const BODY_WINDOW = 10;
const BODY_SEATS = 2;

/**
 * The ids in their order, but ten by ten with at most two of one body: the seats left out wait for the
 * next ten. When too few others are left, they fill the ten.
 */
function mixBodies(ids: readonly string[], bodyOf: (id: string) => string): string[] {
  const mixed: string[] = [];
  let left = [...ids];
  while (left.length > 0) {
    const seats = new Map<string, number>();
    const taken: string[] = [];
    const waiting: string[] = [];
    for (const id of left) {
      const seat = (seats.get(bodyOf(id)) ?? 0) + 1;
      if (taken.length < BODY_WINDOW && seat <= BODY_SEATS) {
        seats.set(bodyOf(id), seat);
        taken.push(id);
      } else {
        waiting.push(id);
      }
    }
    const filling = waiting.splice(0, BODY_WINDOW - taken.length);
    mixed.push(...taken, ...filling);
    left = waiting;
  }
  return mixed;
}

/**
 * The ordered, de-duplicated hits of one search; a null best power score never puts power first. The
 * offices of `exactOffices`, whose whole title is the query, come before every other hit and keep
 * the order the branches give them. Those of `guessedOffices`, found by a corrected word or by some
 * of the words, come after the offices of the powers.
 *
 * `placedOffices` hold every word of a text that names their place by a state's name and one word
 * more, as "ohio county sheriff": they come next after the exact ones. `titledOffices`, of either
 * branch, are those whose title holds every word of a text that may be a title: they come after
 * those. `stateOffices` is given when the query names a state, and holds the offices of
 * `nameOffices` that are what it asks for in that state: they come before the other names, which
 * then follow the offices of the powers.
 *
 * `powersElsewhere`: the query names a place and no office there holds a power, so `powerOffices` are
 * the others of its state: they come after the offices named like the place, whatever the best score.
 *
 * `officeBodies` tells which body each office of a power is a seat of. In any ten of them at most two
 * are of one body, as long as there are others. `guessedPeople`, whose name shares no word with the
 * text and is only a little like it, come after the offices of the powers.
 */
export function mergeSearch(input: {
  type: SearchType;
  normalized: string;
  bestPowerScore: number | null;
  powerOffices: readonly string[];
  nameOffices: readonly string[];
  exactOffices?: ReadonlySet<string>;
  guessedOffices?: ReadonlySet<string>;
  placedOffices?: ReadonlySet<string>;
  titledOffices?: ReadonlySet<string>;
  stateOffices?: ReadonlySet<string>;
  powersElsewhere?: boolean;
  officeBodies?: ReadonlyMap<string, string>;
  guessedPeople?: ReadonlySet<string>;
  people: readonly string[];
  users: readonly string[];
}): { hits: SearchHit[]; powerFirst: boolean } {
  const question = startsWithQuestionWord(input.normalized);
  // D-292
  const powerFirst =
    (input.bestPowerScore !== null && input.bestPowerScore >= POWER_FIRST_SCORE - SCORE_EPSILON) ||
    question;
  const hasTitle = (id: string): boolean => input.titledOffices?.has(id) === true;
  const bodyOf = (id: string): string => input.officeBodies?.get(id) ?? id;
  const powerOffices = [
    ...mixBodies(input.powerOffices.filter(hasTitle), bodyOf),
    ...mixBodies(
      input.powerOffices.filter((id) => !hasTitle(id)),
      bodyOf,
    ),
  ].map((id): SearchHit => ({ type: 'office', id, branch: 'power' }));
  const isElsewhere = (id: string): boolean => input.stateOffices?.has(id) === false;
  const nameOffices = [
    ...input.nameOffices.filter((id) => !isElsewhere(id)),
    ...input.nameOffices.filter(isElsewhere),
  ].map((id): SearchHit => ({ type: 'office', id, branch: 'name' }));
  const elsewhere = input.powersElsewhere === true;
  const isLate = (hit: SearchHit): boolean =>
    powerOffices.length > 0 &&
    ((input.guessedOffices?.has(hit.id) === true && !elsewhere) || isElsewhere(hit.id));
  const namedOffices = nameOffices.filter((hit) => !isLate(hit));
  const lateOffices = nameOffices.filter(isLate);
  const people = input.people.map((id): SearchHit => ({ type: 'person', id, branch: 'name' }));
  const isLatePerson = (hit: SearchHit): boolean =>
    powerOffices.length > 0 && (input.guessedPeople?.has(hit.id) === true || powerFirst);
  // L-search-merge: users are left out of `all` when the query starts with a question word.
  const users = input.users.map((id): SearchHit => ({ type: 'user', id, branch: 'name' }));
  const topicFirst = powerFirst && !elsewhere;
  let ordered: SearchHit[];
  switch (input.type) {
    case 'office':
      ordered = topicFirst
        ? [...powerOffices, ...nameOffices]
        : [...namedOffices, ...powerOffices, ...lateOffices];
      break;
    case 'person':
      ordered = people;
      break;
    case 'user':
      ordered = users;
      break;
    case 'all': {
      const allUsers = question ? [] : users;
      ordered = topicFirst
        ? [...powerOffices, ...nameOffices, ...people, ...allUsers]
        : [
            ...namedOffices,
            ...people.filter((hit) => !isLatePerson(hit)),
            ...powerOffices,
            ...lateOffices,
            ...people.filter(isLatePerson),
            ...allUsers,
          ];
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
  const rank = (hit: SearchHit): number => {
    if (hit.type !== 'office') {
      return 4;
    }
    if (input.exactOffices?.has(hit.id) === true) {
      return 0;
    }
    if (input.placedOffices?.has(hit.id) === true) {
      return 1;
    }
    if (input.titledOffices?.has(hit.id) !== true) {
      return 4;
    }
    return hit.branch === 'power' ? 2 : 3;
  };
  return { hits: [...hits].sort((a, b) => rank(a) - rank(b)), powerFirst };
}
