import { describe, expect, it } from 'vitest';

import { toWsOrigin } from './ws-origin';

describe('toWsOrigin', () => {
  it('https becomes wss and keeps the port', () => {
    expect(toWsOrigin('https://a.test:8443')).toBe('wss://a.test:8443');
    expect(toWsOrigin('https://api.example.test')).toBe('wss://api.example.test');
  });

  it('http becomes ws', () => {
    expect(toWsOrigin('http://192.168.1.20:8080')).toBe('ws://192.168.1.20:8080');
    expect(toWsOrigin('http://localhost')).toBe('ws://localhost');
  });

  it('a string without an http scheme is unchanged', () => {
    for (const value of [
      '',
      'ws://a.test',
      'wss://a.test:8443',
      'ftp://a.test',
      'a.test',
      'HTTPS://a.test',
    ]) {
      expect(toWsOrigin(value)).toBe(value);
    }
  });
});
