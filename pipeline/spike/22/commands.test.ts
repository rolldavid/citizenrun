import { describe, expect, it } from 'vitest';
import { parseArgs } from '../../lib/args.ts';
import { parseSpikeLabelsArgs, spikeLabelsCommand } from './commands.ts';

const parse = (words: string[]) => parseSpikeLabelsArgs(parseArgs(['spike-labels', ...words]));

describe('spike-labels', () => {
  it('takes --part, and --run and --draw where they apply', () => {
    expect(parse(['--part', 'select'])).toEqual({ part: 'select', draw: 1 });
    expect(parse(['--part', 'submit', '--run', 'local-abc'])).toEqual({
      part: 'submit',
      run: 'local-abc',
      draw: 1,
    });
    expect(parse(['--part', 'report', '--draw', '2'])).toEqual({ part: 'report', draw: 2 });
  });

  it('anything else is a usage error', () => {
    expect(parse([])).toBeNull();
    expect(parse(['--part', 'collect'])).toBeNull();
    expect(parse(['--part', 'submit', '--draw', '2'])).toBeNull();
    expect(parse(['--part', 'report', '--draw', '0'])).toBeNull();
    expect(parse(['--part', 'select', '--run', 'local-abc'])).toBeNull();
    expect(parse(['--part', 'report', '--state', 'WA'])).toBeNull();
    expect(parse(['--part', 'report', '--other', 'x'])).toBeNull();
  });

  it('select and report need the fetcher, submit does not', () => {
    const command = spikeLabelsCommand({ aiFor: () => null });
    const needs = (part: string) =>
      command.needsFetcher(parseArgs(['spike-labels', '--part', part]));
    expect(needs('select')).toBe(true);
    expect(needs('report')).toBe(true);
    expect(needs('submit')).toBe(false);
    expect(command.name).toBe('spike-labels');
  });
});
