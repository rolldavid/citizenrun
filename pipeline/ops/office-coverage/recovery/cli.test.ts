import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { dataDir } from '../../../lib/paths.ts';
import { parseYamlWith } from '../../../lib/yaml.ts';
import {
  AS_OF,
  capture,
  edition,
  seat,
  supervisorRef,
} from './__fixtures__/zz-recovery.fixtures.ts';
import { parseCapture } from './capture.ts';
import {
  RecoveryArgsError,
  parseRecoveryArgs,
  parseRefs,
  runQueue,
  runReplay,
  runTrace,
} from './cli.ts';
import { BlockedFileSchema } from './queue.ts';

const dirs: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'recovery-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const HERE = new URL('./', import.meta.url);

describe('parseRecoveryArgs', () => {
  it('needs one command, a date and each command its files', () => {
    expect(() => parseRecoveryArgs([])).toThrow(RecoveryArgsError);
    expect(() => parseRecoveryArgs(['trace', '--capture', 'c'])).toThrow(/as-of/);
    expect(() => parseRecoveryArgs(['trace', '--as-of', AS_OF])).toThrow(/capture/);
    expect(() => parseRecoveryArgs(['replay', '--capture', 'c', '--as-of', AS_OF])).toThrow(/refs/);
    expect(() =>
      parseRecoveryArgs(['queue', '--state', 'ca', '--refs', 'r', '--as-of', AS_OF]),
    ).toThrow(/out/);
    expect(() => parseRecoveryArgs(['nope', '--as-of', AS_OF])).toThrow(RecoveryArgsError);
    const args = parseRecoveryArgs([
      'queue',
      '--state',
      'ca',
      '--refs',
      'r',
      '--out',
      'o',
      '--as-of',
      AS_OF,
    ]);
    expect(args).toMatchObject({ command: 'queue', state: 'CA', write: false, dataDir: dataDir() });
  });
});

describe('parseRefs', () => {
  it('reads plain and gzip NDJSON and names a bad line by number', () => {
    const text = `${JSON.stringify(supervisorRef(1))}\n\n${JSON.stringify(supervisorRef(2))}\n`;
    expect(parseRefs(Buffer.from(text), false)).toHaveLength(2);
    expect(parseRefs(gzipSync(Buffer.from(text)), true)).toHaveLength(2);
    expect(() => parseRefs(Buffer.from('{"slug":"x"}\n'), false)).toThrow(/line 1 /);
  });
});

describe('the committed captures', () => {
  it("trace to rows the state's file already holds, unchanged", async () => {
    const files = ['captures/ca-alameda-county-commission.yaml'];
    for (const name of files) {
      const parsed = parseCapture(await readFile(new URL(name, HERE), 'utf8'), name);
      const args = parseRecoveryArgs(['trace', '--capture', name, '--as-of', AS_OF]);
      const result = await runTrace(args, parsed);
      expect(result.after).toBe(result.before);
      expect(result.outcomes.every((item) => item.outcome === 'unchanged')).toBe(true);
      expect(result.trace.seats.every((item) => item.status === 'settled')).toBe(true);
      expect(result.trace.editions.every((item) => item.use === 'current')).toBe(true);
    }
  });

  it('list each blocked unit once', async () => {
    const file = parseYamlWith(
      await readFile(new URL('blocked.yaml', HERE), 'utf8'),
      'blocked.yaml',
      BlockedFileSchema,
    );
    const keys = file.sources.map(
      (item) => `${item.state}|${item.unit_key}|${item.office_type_id}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('runTrace, runReplay and runQueue', () => {
  it('write the rows once, replay stably and queue what is left', async () => {
    const dir = await scratch();
    await mkdir(join(dir, 'local-cycles'));
    const fixture = capture([
      edition('2020-03-03', [seat(1)]),
      edition('2022-06-07', [seat(2)]),
      edition('2024-03-05', [seat(1)]),
      edition('2026-06-02', [seat(2)]),
    ]);
    const refs = join(dir, 'refs.ndjson.gz');
    const lines = [1, 2, 3].map((n) => JSON.stringify(supervisorRef(n))).join('\n');
    await writeFile(refs, gzipSync(Buffer.from(lines)));
    const checks = join(dir, 'checks.json');
    await writeFile(
      checks,
      JSON.stringify({
        schema_version: 1,
        state: 'CA',
        written_at: '2026-12-14T00:00:00.000Z',
        rows: {},
      }),
    );
    const base = ['--as-of', AS_OF, '--data-dir', dir];
    const replay = await runReplay(
      parseRecoveryArgs(['replay', '--capture', 'c', '--refs', refs, '--checks', checks, ...base]),
      fixture,
    );
    // Ungrounded rows gain nothing, and the replay is stable.
    expect(replay).toMatchObject({ stable: true, delta: { offices_gaining: [] } });
    const written = await runTrace(
      parseRecoveryArgs(['trace', '--capture', 'c', '--write', ...base]),
      fixture,
    );
    expect(written.outcomes.map((item) => item.outcome)).toEqual(['added', 'added']);
    const file = await readFile(join(dir, 'local-cycles', 'ca.yaml'), 'utf8');
    expect(file).toBe(written.after);
    const again = await runTrace(
      parseRecoveryArgs(['trace', '--capture', 'c', '--write', ...base]),
      fixture,
    );
    expect(again.after).toBe(file);
    const out = join(dir, 'queue.ndjson');
    const summary = await runQueue(
      parseRecoveryArgs([
        'queue',
        '--state',
        'CA',
        '--refs',
        refs,
        '--checks',
        checks,
        '--out',
        out,
        ...base,
      ]),
    );
    expect(summary).toMatchObject({ groups: 1, seats: 3, ready: 1, blocked: 0 });
    const rows = (await readFile(out, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { seats: { gap: string }[] });
    expect(rows[0]?.seats.map((item) => item.gap)).toEqual([
      'row_ungrounded',
      'row_ungrounded',
      'no_row',
    ]);
  });
});
