import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import {
  IndivFieldCountError,
  finishIndivState,
  foldIndivLine,
  foldIndivLines,
  indivSource,
  newIndivState,
} from './indiv-stream.ts';
import type { IndivStreamResult } from './indiv-stream.ts';

const FIXTURES = join(repoRoot(), 'pipeline', 'money', '__fixtures__', 'conduits');
const SYNTHETIC = readFileSync(join(FIXTURES, 'zz-indiv-synthetic.txt'), 'utf8');
const REDACTED = readFileSync(join(FIXTURES, 'indiv-redacted.txt'), 'utf8');

// Committee ids of the links excerpt: two campaigns, a PAC named as conduit and a super PAC.
const CORNYN_CAMPAIGN = 'C00369033';
const SESSIONS_CAMPAIGN = 'C00303305';
const CONDUIT = 'C00363770';
const SUPER_PAC = 'C00843003';
const JOSH_FOR_JERSEY = 'C00573949';
const AIPAC_PAC = 'C00797670';

async function fold(
  text: string,
  superPacIds: ReadonlySet<string> = new Set([SUPER_PAC]),
  listedOrRuleMIds: ReadonlySet<string> = new Set(),
): Promise<IndivStreamResult> {
  const { index } = await indivSource();
  const state = newIndivState({ superPacIds, listedOrRuleMIds });
  await foldIndivLines(state, Readable.from([Buffer.from(text, 'utf8')]), index);
  return finishIndivState(state);
}

function linesOf(text: string): string[] {
  return text.split('\n').filter((line) => line !== '');
}

describe('the indiv stream fold', () => {
  it('the field list is the verified 21 fields of fec-indiv', async () => {
    const { index } = await indivSource();
    expect(index.count).toBe(21);
  });

  it('the synthetic excerpt streams to the hand-worked pair sums', async () => {
    const result = await fold(SYNTHETIC);
    expect(result.pairs15e).toEqual([
      { recipient: SESSIONS_CAMPAIGN, conduit: CONDUIT, cents: 100_000, rows: 1 },
      { recipient: CORNYN_CAMPAIGN, conduit: CONDUIT, cents: 75_000, rows: 2 },
    ]);
    expect(result.pairs24).toEqual([
      { conduit: CONDUIT, recipient: SESSIONS_CAMPAIGN, cents: 20_000, rows: 1 },
      { conduit: CONDUIT, recipient: CORNYN_CAMPAIGN, cents: 30_000, rows: 1 },
    ]);
    expect(result.recipientCounts).toEqual([{ conduit: CONDUIT, recipients: 2 }]);
    expect(result.orgPairs).toEqual([
      { recipient: SUPER_PAC, orgName: 'FIXTURE CIVIC ORG', cents: 1_500_000 },
    ]);
    expect(result.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: true }]);
    expect(result.counts).toEqual({ lines: 17, memoSkipped: 2, no15eConduitId: 1 });
  });

  it('no output field holds a name', async () => {
    const result = await fold(SYNTHETIC);
    const text = JSON.stringify(result);
    expect(text).not.toContain('Fixture Person');
    expect(text).not.toContain('Testville');
    expect(text).not.toContain('FIXTURE-');
    expect(text).not.toContain('EARMARK');
    for (const line of linesOf(SYNTHETIC)) {
      const fields = line.split('|');
      // Every NAME of an individual or a candidate; an organisation's name as filed is kept by design.
      if (fields[6] === 'IND' || fields[6] === 'CAN') {
        expect(text).not.toContain(fields[7]);
      }
    }
  });

  it('five distinct contributors to a super PAC set fiveOrMore and four do not', async () => {
    const lines = linesOf(SYNTHETIC).filter(
      (line) => line.startsWith(`${SUPER_PAC}|`) && line.split('|')[6] === 'IND',
    );
    expect(lines).toHaveLength(6); // five people, one of them twice
    const five = await fold(lines.join('\n'));
    expect(five.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: true }]);
    const four = await fold(lines.filter((line) => !line.includes('Fixture Person 5')).join('\n'));
    expect(four.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: false }]);
  });

  it('a memo 15E row is skipped', async () => {
    const memo = linesOf(SYNTHETIC).filter((line) => line.split('|')[18] === 'X');
    const result = await fold(memo.join('\n'));
    expect(result.pairs15e).toEqual([]);
    expect(result.orgPairs).toEqual([]);
    expect(result.recipientCounts).toEqual([]);
    expect(result.counts).toEqual({ lines: 2, memoSkipped: 2, no15eConduitId: 0 });
  });

  it('a CAN entity never becomes an organisation pair', async () => {
    const can = linesOf(SYNTHETIC).filter((line) => line.split('|')[6] === 'CAN');
    expect(can).toHaveLength(1);
    const result = await fold(can.join('\n'));
    expect(result.orgPairs).toEqual([]);
    expect(result.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: false }]);
  });

  it('an ORG contributor to a super PAC becomes an organisation pair under its filed name', async () => {
    const org = linesOf(SYNTHETIC).filter((line) => line.split('|')[6] === 'ORG');
    expect((await fold(org.join('\n'))).orgPairs).toEqual([
      { recipient: SUPER_PAC, orgName: 'FIXTURE CIVIC ORG', cents: 1_500_000 },
    ]);
    // Not a super PAC and not listed or rule-M: no pair.
    expect((await fold(org.join('\n'), new Set())).orgPairs).toEqual([]);
    // A rule-M committee's organisation contributors are paired too.
    expect((await fold(org.join('\n'), new Set(), new Set([SUPER_PAC]))).orgPairs).toHaveLength(1);
  });

  it('the redacted real excerpt parses with the verified field count and sums its 15E rows', async () => {
    const lines = linesOf(REDACTED);
    expect(lines).toHaveLength(30);
    for (const line of lines) {
      expect(line.split('|')).toHaveLength(21);
    }
    const result = await fold(REDACTED, new Set());
    expect(result.pairs15e).toEqual([
      { recipient: JOSH_FOR_JERSEY, conduit: AIPAC_PAC, cents: 4_410_000, rows: 30 },
    ]);
    expect(result.pairs24).toEqual([]);
    expect(result.recipientCounts).toEqual([{ conduit: AIPAC_PAC, recipients: 1 }]);
    expect(result.counts).toEqual({ lines: 30, memoSkipped: 0, no15eConduitId: 0 });
  });

  it('a line with one field fewer fails', async () => {
    const { index } = await indivSource();
    const state = newIndivState({ superPacIds: new Set(), listedOrRuleMIds: new Set() });
    const fields = (linesOf(SYNTHETIC)[0] ?? '').split('|');
    expect(() => {
      foldIndivLine(state, fields.slice(0, -1), index);
    }).toThrow(IndivFieldCountError);
    await expect(
      fold(`${linesOf(SYNTHETIC).slice(0, 2).join('\n')}\n${fields.slice(0, -1).join('|')}\n`),
    ).rejects.toBeInstanceOf(IndivFieldCountError);
  });

  it('a malformed conduit or recipient id makes no pair, and a 15E row with one counts as having no conduit id', async () => {
    const { index } = await indivSource();
    const line15e = linesOf(SYNTHETIC).find(
      (line) =>
        line.split('|')[5] === '15E' &&
        line.split('|')[15] === CONDUIT &&
        line.split('|')[18] !== 'X',
    );
    const line24 = linesOf(SYNTHETIC).find((line) =>
      ['24T', '24I'].includes(line.split('|')[5] ?? ''),
    );
    expect(line15e).toBeDefined();
    expect(line24).toBeDefined();
    const withOther = (line: string, other: string): string[] => {
      const fields = line.split('|');
      fields[15] = other;
      return fields;
    };
    const state = newIndivState({ superPacIds: new Set(), listedOrRuleMIds: new Set() });
    for (const other of ['C0036377', 'CO0363770', 'C003637700', '0363770']) {
      foldIndivLine(state, withOther(line15e ?? '', other), index);
      foldIndivLine(state, withOther(line24 ?? '', other), index);
    }
    const result = finishIndivState(state);
    expect(result.pairs15e).toEqual([]);
    expect(result.pairs24).toEqual([]);
    expect(result.recipientCounts).toEqual([]);
    expect(result.counts).toEqual({ lines: 8, memoSkipped: 0, no15eConduitId: 4 });
  });

  it('finishing drops every pair map and set of the state', async () => {
    const { index } = await indivSource();
    const state = newIndivState({ superPacIds: new Set([SUPER_PAC]), listedOrRuleMIds: new Set() });
    for (const line of linesOf(SYNTHETIC)) {
      foldIndivLine(state, line.split('|'), index);
    }
    finishIndivState(state);
    expect(state.contributors.size).toBe(0);
    expect(state.recipients.size).toBe(0);
    expect(state.pairs15e.size + state.pairs24.size + state.orgPairs.size).toBe(0);
  });
});
