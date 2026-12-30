import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_LOOK_KEY, ENGINE_SWITCH_KEY, EngineLookFileSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { VALVE_STATE_KEY } from '../pipeline/engine/files.ts';
import { LOOK_KEYS, lookAt, signed } from './engine-look.ts';

const NOW = new Date('2026-12-30T12:00:00.000Z');
const CHANGED = '2026-12-30T08:00:00.000Z';
const setting = (on: unknown, changed: unknown = CHANGED): string =>
  JSON.stringify({ version: 1, on, changed_at: changed });
const state = (on: boolean, again: string, changed = CHANGED): string =>
  JSON.stringify({ version: 1, on, switch_changed_at: changed, look_again_at: again });
const LATER = '2026-12-30T14:00:00.000Z';

describe('the quick look', () => {
  it('reads and writes the files the valve and the worker use', () => {
    expect(LOOK_KEYS).toEqual({
      switch: ENGINE_SWITCH_KEY,
      state: VALVE_STATE_KEY,
      look: ENGINE_LOOK_KEY,
    });
  });

  it('has nothing to do while the switch is as the valve left it', () => {
    expect(lookAt(setting(true), state(true, LATER), NOW)).toEqual({ on: true, work: false });
    expect(lookAt(setting(false), state(false, LATER), NOW)).toEqual({ on: false, work: false });
    expect(lookAt(null, null, NOW)).toEqual({ on: null, work: false });
  });

  it('calls the valve for a change, the first time and when its time has come', () => {
    expect(lookAt(setting(false), state(true, LATER), NOW).work).toBe(true);
    expect(lookAt(setting(true, '2026-12-30T11:00:00.000Z'), state(true, LATER), NOW).work).toBe(
      true,
    );
    expect(lookAt(setting(true), null, NOW).work).toBe(true);
    expect(lookAt(setting(true), state(true, '2026-12-30T12:00:00.000Z'), NOW).work).toBe(true);
    expect(lookAt(setting(true), state(true, 'never'), NOW).work).toBe(true);
  });

  it('calls the valve when it cannot read what the valve remembers: there is a second copy', () => {
    expect(lookAt(setting(true), '{"on":tr', NOW)).toEqual({ on: true, work: true });
    expect(lookAt(setting(false), 'null', NOW)).toEqual({ on: false, work: true });
  });

  it('refuses a switch it does not understand', () => {
    expect(() => lookAt(setting('no'), null, NOW)).toThrow('not understood');
    expect(() => lookAt('null', null, NOW)).toThrow('not understood');
    expect(() => lookAt('<html>', null, NOW)).toThrow();
  });

  it('signs a request as the documentation of Signature Version 4 works it out', () => {
    // The key pair and the moment are those of the documentation's examples.
    const { url, headers } = signed(
      {
        bucket: 'examplebucket',
        endpoint: 'https://s3.amazonaws.com',
        region: 'us-east-1',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        forcePathStyle: false,
      },
      'GET',
      'test.txt',
      '',
      new Date('2013-05-24T00:00:00.000Z'),
    );
    expect(url).toBe('https://examplebucket.s3.amazonaws.com/test.txt');
    expect(headers['x-amz-date']).toBe('20130524T000000Z');
    expect(headers.authorization).toContain(
      'Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request',
    );
  });
});

/** Runs the look as its workflow does, against a small bucket with these files. */
async function run(
  files: Readonly<Record<string, string>>,
  args: readonly string[] = [],
  env: Readonly<Record<string, string>> = {},
) {
  const written = new Map<string, string>();
  const server = createServer((request, response) => {
    const key = (request.url ?? '').replace('/data/', '');
    let body = '';
    request.on('data', (part: Buffer) => (body += part.toString()));
    request.on('end', () => {
      if (request.method === 'PUT') {
        written.set(key, body);
        response.end();
        return;
      }
      response.statusCode = files[key] === undefined ? 404 : 200;
      response.end(files[key] ?? '');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const output = join(mkdtempSync(join(tmpdir(), 'look-')), 'output');
  writeFileSync(output, '');
  const { port } = server.address() as AddressInfo;
  const code = await new Promise<number>((resolve) => {
    execFile(
      process.execPath,
      [fileURLToPath(new URL('./engine-look.ts', import.meta.url)), ...args],
      {
        env: {
          DATA_BUCKET: 'data',
          DATA_ENDPOINT: `http://127.0.0.1:${String(port)}`,
          DATA_REGION: 'auto',
          DATA_ACCESS_KEY_ID: 'a',
          DATA_SECRET_ACCESS_KEY: 'b',
          S3_FORCE_PATH_STYLE: 'true',
          GITHUB_OUTPUT: output,
          ...env,
        },
      },
      (error) => {
        resolve(error === null ? 0 : Number(error.code));
      },
    );
  });
  server.close();
  const look = written.get(ENGINE_LOOK_KEY);
  return {
    code,
    output: readFileSync(output, 'utf8'),
    look: look === undefined ? null : EngineLookFileSchema.parse(JSON.parse(look)),
    keys: [...written.keys()],
  };
}

describe('the quick look, run as a command', () => {
  it('writes down that it looked', async () => {
    const files = {
      [ENGINE_SWITCH_KEY]: setting(true),
      [VALVE_STATE_KEY]: state(true, '2100-01-01T00:00:00.000Z'),
    };
    expect(await run(files)).toMatchObject({
      code: 0,
      output: 'work=false\n',
      look: { switch_on: true, problem: null },
    });
  });

  it('writes down that it failed, but not in a trial', async () => {
    const files = { [ENGINE_SWITCH_KEY]: '<html>' };
    expect(await run(files)).toMatchObject({
      code: 1,
      output: '',
      look: { switch_on: null, problem: 'failed' },
    });
    expect(await run(files, [], { DRY_RUN: 'true' })).toMatchObject({ code: 1, keys: [] });
  });

  it('writes down that the valve could not be started', async () => {
    const files = { [ENGINE_SWITCH_KEY]: setting(false) };
    expect(await run(files, ['--failed'])).toMatchObject({
      code: 0,
      output: '',
      look: { switch_on: null, problem: 'failed' },
    });
    expect(await run(files, ['--failed'], { DRY_RUN: 'true' })).toMatchObject({ keys: [] });
  });
});
