import { describe, expect, it } from 'vitest';
import type { SearchHit } from './merge.ts';
import { mergeSearch } from './merge.ts';

const LISTS = {
  powerOffices: ['p1', 'p2'],
  nameOffices: ['n1'],
  people: ['h1'],
  users: ['u1'],
} as const;

function order(hits: readonly SearchHit[]): string[] {
  return hits.map((hit) => `${hit.type}:${hit.id}:${hit.branch}`);
}

describe('mergeSearch', () => {
  it('puts power first by score', () => {
    const result = mergeSearch({
      type: 'all',
      normalized: 'electric rates',
      bestPowerScore: 0.45,
      ...LISTS,
    });
    expect(result.powerFirst).toBe(true);
    expect(order(result.hits)).toEqual([
      'office:p1:power',
      'office:p2:power',
      'office:n1:name',
      'person:h1:name',
      'user:u1:name',
    ]);
  });

  it('puts power first by question word and leaves users out', () => {
    const result = mergeSearch({
      type: 'all',
      normalized: 'who runs the jail',
      bestPowerScore: 0.1,
      ...LISTS,
    });
    expect(result.powerFirst).toBe(true);
    expect(order(result.hits)).toEqual([
      'office:p1:power',
      'office:p2:power',
      'office:n1:name',
      'person:h1:name',
    ]);
  });

  it('puts the names of the place first when no office there holds the power', () => {
    const result = mergeSearch({
      type: 'all',
      normalized: 'zoning alder',
      bestPowerScore: 0.9,
      ...LISTS,
      nameOffices: ['n1', 'n2'],
      guessedOffices: new Set(['n1']),
      stateOffices: new Set(['n1']),
      powersElsewhere: true,
    });
    expect(result.powerFirst).toBe(true);
    expect(order(result.hits)).toEqual([
      'office:n1:name',
      'office:p1:power',
      'office:p2:power',
      'office:n2:name',
      'person:h1:name',
      'user:u1:name',
    ]);
  });

  it('puts names first under the threshold', () => {
    const result = mergeSearch({
      type: 'all',
      normalized: 'wake county sheriff',
      bestPowerScore: 0.44,
      ...LISTS,
    });
    expect(result.powerFirst).toBe(false);
    expect(order(result.hits)).toEqual([
      'office:n1:name',
      'office:p1:power',
      'office:p2:power',
      'person:h1:name',
      'user:u1:name',
    ]);
  });

  it('puts names first for a null best score and no question word', () => {
    const result = mergeSearch({
      type: 'all',
      normalized: 'sheriff',
      bestPowerScore: null,
      ...LISTS,
    });
    expect(result.powerFirst).toBe(false);
    expect(order(result.hits)[0]).toBe('office:n1:name');
  });

  it('puts power first for a null best score with a question word', () => {
    const result = mergeSearch({
      type: 'office',
      normalized: 'how do i vote',
      bestPowerScore: null,
      ...LISTS,
    });
    expect(result.powerFirst).toBe(true);
  });

  it('gives offices only for type office, in both orders', () => {
    const power = mergeSearch({
      type: 'office',
      normalized: 'electric rates',
      bestPowerScore: 0.6,
      ...LISTS,
    });
    expect(order(power.hits)).toEqual(['office:p1:power', 'office:p2:power', 'office:n1:name']);
    const name = mergeSearch({
      type: 'office',
      normalized: 'wake county sheriff',
      bestPowerScore: 0.2,
      ...LISTS,
    });
    expect(order(name.hits)).toEqual(['office:n1:name', 'office:p1:power', 'office:p2:power']);
  });

  it('gives people only for type person and users only for type user', () => {
    expect(
      order(
        mergeSearch({ type: 'person', normalized: 'smith', bestPowerScore: 0.9, ...LISTS }).hits,
      ),
    ).toEqual(['person:h1:name']);
    expect(
      order(
        mergeSearch({ type: 'user', normalized: 'who is smith', bestPowerScore: 0.9, ...LISTS })
          .hits,
      ),
    ).toEqual(['user:u1:name']);
  });

  it('de-duplicates keeping the first branch', () => {
    const powerFirst = mergeSearch({
      type: 'all',
      normalized: 'who sets rates',
      bestPowerScore: 0.8,
      powerOffices: ['a', 'b'],
      nameOffices: ['b', 'c'],
      people: [],
      users: [],
    });
    expect(order(powerFirst.hits)).toEqual(['office:a:power', 'office:b:power', 'office:c:name']);
    const nameFirst = mergeSearch({
      type: 'office',
      normalized: 'fixture county',
      bestPowerScore: 0.1,
      powerOffices: ['a', 'b'],
      nameOffices: ['b', 'c'],
      people: [],
      users: [],
    });
    expect(order(nameFirst.hits)).toEqual(['office:b:name', 'office:c:name', 'office:a:power']);
  });

  it('puts the offices named by the whole query first, in the order of the branches', () => {
    const input = {
      type: 'all',
      normalized: 'fixture county board',
      powerOffices: ['p1', 'x2', 'p2'],
      nameOffices: ['x1', 'n1', 'x2'],
      exactOffices: new Set(['x1', 'x2', 'h1']),
      people: ['h1'],
      users: [],
    } as const;
    const powerFirst = mergeSearch({ ...input, bestPowerScore: 0.7 });
    expect(powerFirst.powerFirst).toBe(true);
    expect(order(powerFirst.hits)).toEqual([
      'office:x2:power',
      'office:x1:name',
      'office:p1:power',
      'office:p2:power',
      'office:n1:name',
      'person:h1:name',
    ]);
    expect(order(mergeSearch({ ...input, bestPowerScore: 0.1 }).hits).slice(0, 3)).toEqual([
      'office:x1:name',
      'office:x2:name',
      'office:n1:name',
    ]);
  });

  it('keeps an office and a person with the same id apart', () => {
    const result = mergeSearch({
      type: 'all',
      normalized: 'smith',
      bestPowerScore: null,
      powerOffices: [],
      nameOffices: ['x'],
      people: ['x'],
      users: [],
    });
    expect(order(result.hits)).toEqual(['office:x:name', 'person:x:name']);
  });

  it('puts a guessed name after the offices of the powers, and changes nothing without them', () => {
    const lists = {
      ...LISTS,
      nameOffices: ['g1', 'n1', 'g2'],
      guessedOffices: new Set(['g1', 'g2']),
    };
    const low = { normalized: 'marijuana laws', bestPowerScore: 0.3, ...lists };
    expect(order(mergeSearch({ type: 'all', ...low }).hits)).toEqual([
      'office:n1:name',
      'office:p1:power',
      'office:p2:power',
      'office:g1:name',
      'office:g2:name',
      'person:h1:name',
      'user:u1:name',
    ]);
    expect(order(mergeSearch({ type: 'office', ...low }).hits)).toEqual([
      'office:n1:name',
      'office:p1:power',
      'office:p2:power',
      'office:g1:name',
      'office:g2:name',
    ]);
    const none = mergeSearch({ type: 'all', ...low, powerOffices: [], bestPowerScore: null });
    expect(order(none.hits)).toEqual([
      'office:g1:name',
      'office:n1:name',
      'office:g2:name',
      'person:h1:name',
      'user:u1:name',
    ]);
    // An office that is guessed by its name and holds the power stands where the power puts it.
    const both = mergeSearch({ type: 'office', ...low, powerOffices: ['g2'] });
    expect(order(both.hits)).toEqual(['office:n1:name', 'office:g2:power', 'office:g1:name']);
  });

  it('puts the offices whose title is the text first, those that hold its power before the others', () => {
    const lists = {
      ...LISTS,
      powerOffices: ['p1', 'p2'],
      nameOffices: ['n1', 'n2', 'n3'],
      titledOffices: new Set(['p2', 'n1', 'n3']),
    };
    const board = { normalized: 'school board', bestPowerScore: 0.8, ...lists };
    const result = mergeSearch({ type: 'office', ...board });
    expect(result.powerFirst).toBe(true);
    expect(order(result.hits)).toEqual([
      'office:p2:power',
      'office:n1:name',
      'office:n3:name',
      'office:p1:power',
      'office:n2:name',
    ]);
    // One named by its whole title stays before them.
    const exact = mergeSearch({ type: 'office', ...board, exactOffices: new Set(['n3']) });
    expect(order(exact.hits).slice(0, 3)).toEqual([
      'office:n3:name',
      'office:p2:power',
      'office:n1:name',
    ]);
    expect(order(mergeSearch({ type: 'person', ...board }).hits)).toEqual(['person:h1:name']);
  });

  it('puts the offices of the place named before those that have only the title', () => {
    const { hits } = mergeSearch({
      type: 'office',
      normalized: 'ohio city council',
      bestPowerScore: 0.8,
      ...LISTS,
      powerOffices: ['p1', 'p2'],
      nameOffices: ['n1', 'n2', 'n3'],
      exactOffices: new Set(['n3']),
      placedOffices: new Set(['n2', 'p2', 'n3']),
      titledOffices: new Set(['p1', 'n1', 'n2']),
    });
    expect(order(hits)).toEqual([
      'office:n3:name',
      'office:p2:power',
      'office:n2:name',
      'office:p1:power',
      'office:n1:name',
    ]);
  });

  it('puts the offices of the state named before the others, whatever order the lists have', () => {
    const lists = {
      ...LISTS,
      nameOffices: ['x1', 's1', 'g1', 's2'],
      guessedOffices: new Set(['g1']),
      stateOffices: new Set(['s1', 's2', 'g1']),
    };
    const input = { type: 'office' as const, normalized: 'snow removal ohio', ...lists };
    expect(order(mergeSearch({ ...input, bestPowerScore: 0.3 }).hits)).toEqual([
      'office:s1:name',
      'office:s2:name',
      'office:p1:power',
      'office:p2:power',
      'office:g1:name',
      'office:x1:name',
    ]);
    expect(order(mergeSearch({ ...input, bestPowerScore: 0.8 }).hits)).toEqual([
      'office:p1:power',
      'office:p2:power',
      'office:s1:name',
      'office:g1:name',
      'office:s2:name',
      'office:x1:name',
    ]);
    const none = mergeSearch({ ...input, bestPowerScore: null, powerOffices: [] });
    expect(order(none.hits)).toEqual([
      'office:s1:name',
      'office:g1:name',
      'office:s2:name',
      'office:x1:name',
    ]);
  });

  it('shows at most two seats of one body in any ten offices of the powers', () => {
    const seats = [
      'a1',
      'a2',
      'a3',
      'a4',
      'b1',
      'b2',
      'b3',
      'c1',
      'd1',
      'e1',
      'f1',
      'g1',
      'h1',
      'i1',
    ];
    const input = {
      type: 'office' as const,
      normalized: 'property taxes',
      bestPowerScore: 0.8,
      nameOffices: ['n1'],
      people: [],
      users: [],
      officeBodies: new Map(seats.map((id) => [id, id.charAt(0)])),
    };
    const ids = (powerOffices: readonly string[], titled: readonly string[] = []) =>
      mergeSearch({ ...input, powerOffices, titledOffices: new Set(titled) }).hits.map(
        (hit) => hit.id,
      );
    expect(ids(seats)).toEqual([
      ...['a1', 'a2', 'b1', 'b2', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1'],
      ...['a3', 'a4', 'b3', 'i1', 'n1'],
    ]);
    // Nothing is left out when there is no other body.
    expect(ids(['a1', 'a2', 'a3', 'b1'])).toEqual(['a1', 'a2', 'b1', 'a3', 'n1']);
    // The offices of the title stay before the others.
    expect(ids(['a1', 'a2', 'a3', 'b1', 'c1'], ['a1', 'a2', 'a3', 'b1'])).toEqual([
      ...['a1', 'a2', 'b1', 'a3', 'c1', 'n1'],
    ]);
  });

  describe('people and offices', () => {
    const NAMES = {
      type: 'all' as const,
      normalized: 'marla quist',
      bestPowerScore: null,
      powerOffices: [],
      nameOffices: ['o1', 'o2', 'o3', 'o4', 'o5'],
      people: ['a', 'b', 'c', 'd', 'e'],
      users: ['u1'],
    };
    const ids = (input: Partial<Parameters<typeof mergeSearch>[0]>): string =>
      mergeSearch({ ...NAMES, ...input })
        .hits.map((hit) => hit.id)
        .join(' ');

    it('puts a person whose name holds every word before offices that hold only some', () => {
      const namedPeople = new Set(['a', 'c']);
      expect(ids({ namedPeople })).toBe('a c o1 o2 o3 o4 o5 b d e u1');
      // Also where the text is a topic, or starts as a question does: "will quist".
      const topic = { namedPeople, powerOffices: ['p1'], bestPowerScore: 0.9 };
      expect(ids(topic)).toBe('a c p1 o1 o2 o3 o4 o5 b d e u1');
      expect(ids({ namedPeople, normalized: 'will quist' })).toBe('a c o1 o2 o3 o4 o5 b d e');
    });

    it('puts people whose name holds only some of the words after every office', () => {
      expect(ids({})).toBe('o1 o2 o3 o4 o5 a b c d e u1');
      const topic = { powerOffices: ['p1'], guessedOffices: new Set(['o5']), bestPowerScore: 0.3 };
      expect(ids(topic)).toBe('o1 o2 o3 o4 p1 o5 a b c d e u1');
    });

    it('mixes a few of each where offices and people hold every word alike', () => {
      const both = {
        normalized: 'quist',
        wholeOffices: new Set(['o1', 'o2', 'o3', 'o4', 'o5']),
        namedPeople: new Set(['a', 'b', 'c', 'd']),
      };
      expect(ids(both)).toBe('o1 o2 o3 a b c o4 o5 d e u1');
      expect(ids({ ...both, normalized: 'quist county' })).toBe('o1 o2 o3 a b c o4 o5 d e u1');
      // An office that holds only some of the words comes after them.
      expect(ids({ ...both, wholeOffices: new Set(['o2']) })).toBe('o2 a b c o1 o3 o4 o5 d e u1');
      // One word that is a topic stays one.
      const topic = { ...both, powerOffices: ['p1'], bestPowerScore: 0.9 };
      expect(ids(topic)).toBe('p1 o1 o2 o3 o4 o5 a b c d e u1');
    });

    it('puts a person whose whole name is the text first, after the offices of that title', () => {
      const both = {
        wholeOffices: new Set(['o1', 'o2']),
        namedPeople: new Set(['a', 'b']),
        wholePeople: new Set(['b']),
      };
      expect(ids(both)).toBe('b o1 o2 o3 o4 o5 a c d e u1');
      expect(ids({ ...both, exactOffices: new Set(['o2']) })).toBe('o2 b o1 o3 o4 o5 a c d e u1');
      expect(ids({ ...both, titledOffices: new Set(['o1']) })).toBe('o1 b o2 o3 o4 o5 a c d e u1');
      // One word is a name in part only.
      expect(ids({ ...both, normalized: 'quist' })).toBe('o1 o2 a b o3 o4 o5 c d e u1');
    });

    it('puts people with a word that is only begun after those who have it', () => {
      const named = { namedPeople: new Set(['a', 'b', 'c']), begunPeople: new Set(['a', 'b']) };
      expect(ids(named)).toBe('c a b o1 o2 o3 o4 o5 d e u1');
      expect(ids({ ...named, normalized: 'quist', wholeOffices: new Set(['o1']) })).toBe(
        'o1 c a b o2 o3 o4 o5 d e u1',
      );
    });

    it('takes a whole name beside other words as named, after an office that holds them all', () => {
      const named = {
        normalized: 'mayor marla quist',
        namedPeople: new Set(['b']),
        withinPeople: new Set(['b']),
      };
      expect(ids(named)).toBe('b o1 o2 o3 o4 o5 a c d e u1');
      expect(ids({ ...named, wholeOffices: new Set(['o2']) })).toBe('o2 b o1 o3 o4 o5 a c d e u1');
      const titledOffices = new Set(['o3']);
      expect(ids({ ...named, titledOffices })).toBe('o3 b o1 o2 o4 o5 a c d e u1');
      // Also where the other words are a topic.
      const topic = { ...named, powerOffices: ['p1'], bestPowerScore: 0.9 };
      expect(ids(topic)).toBe('b p1 o1 o2 o3 o4 o5 a c d e u1');
      expect(ids({ ...topic, wholeOffices: new Set(['o2']) })).toBe(
        'o2 b p1 o1 o3 o4 o5 a c d e u1',
      );
    });
  });
});
