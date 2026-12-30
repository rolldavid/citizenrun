import { ENGINE_LOOK_KEY, ENGINE_SWITCH_KEY } from '@citizenrun/shared';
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
