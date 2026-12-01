import { createI18n } from '@citizenrun/shared';
import { loadKeyRing, verifyToken } from '@citizenrun/shared/crypto';
import { describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import {
  UNSUBSCRIBE_TOKEN_TTL_S,
  optOutFooterLines,
  unsubscribeHeaders,
  unsubscribeUrl,
} from './unsubscribe.ts';

const t = createI18n({ lng: 'en' }).t;
const PUBLIC_URL = 'https://app.example.test';
const USER_ID = '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e07';
const NOW = new Date('2027-03-18T16:05:00.000Z');
const PREFIX = `${PUBLIC_URL}/unsubscribe?token=`;

function keys(): ReturnType<typeof loadKeyRing> {
  const env = testWorkerEnv();
  return loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
}

function tokenOf(url: string): string {
  expect(url.startsWith(PREFIX)).toBe(true);
  return decodeURIComponent(url.slice(PREFIX.length));
}

describe('the unsubscribe link', () => {
  it('the unsubscribe token verifies to the user and type', () => {
    const ring = keys();
    for (const type of ['deadline_reminder', 'deadline_changed', 'account_notice'] as const) {
      const token = tokenOf(unsubscribeUrl(ring, PUBLIC_URL, USER_ID, type, NOW));
      expect(verifyToken(ring, 'unsubscribe', token, NOW)).toEqual({ u: USER_ID, t: type });
      // It is a token of the unsubscribe purpose only.
      expect(verifyToken(ring, 'search', token, NOW)).toBeNull();
    }
    const token = tokenOf(unsubscribeUrl(ring, PUBLIC_URL, USER_ID, 'deadline_reminder', NOW));
    const lastSecond = new Date(NOW.getTime() + (UNSUBSCRIBE_TOKEN_TTL_S - 1) * 1000);
    expect(verifyToken(ring, 'unsubscribe', token, lastSecond)).not.toBeNull();
    const after = new Date(NOW.getTime() + (365 * 86_400 + 1) * 1000);
    expect(verifyToken(ring, 'unsubscribe', token, after)).toBeNull();
    expect(UNSUBSCRIBE_TOKEN_TTL_S).toBe(365 * 86_400);
  });

  it('the URL carries the token encoded for a query', () => {
    const url = unsubscribeUrl(keys(), PUBLIC_URL, USER_ID, 'deadline_changed', NOW);
    expect(url).toMatch(/^https:\/\/app\.example\.test\/unsubscribe\?token=[A-Za-z0-9_.%-]+$/);
  });

  it('the headers are the one-click pair', () => {
    const url = `${PREFIX}abc`;
    const headers = unsubscribeHeaders(url);
    expect(headers).toEqual({
      'List-Unsubscribe': `<${url}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('the footer carries the address, why, unsubscribe and settings, in order', () => {
    const contacts = {
      supportEmail: 'support@example.test',
      postalAddress: 'Fixture Address, Fixture City, ZZ 00000',
    };
    const unsubscribe = `${PREFIX}abc`;
    const lines = optOutFooterLines(
      { contacts, publicUrl: PUBLIC_URL, unsubscribeUrl: unsubscribe },
      'Fixture why.',
      t,
    );
    expect(lines).toEqual([
      { text: expect.stringContaining('Fixture Address, Fixture City, ZZ 00000'), url: null },
      { text: 'Fixture why.', url: null },
      { text: 'Unsubscribe from these emails', url: unsubscribe },
      { text: 'Manage notifications in Settings', url: `${PUBLIC_URL}/settings/notifications` },
    ]);
    // Without the postal address the address line is left out.
    const without = optOutFooterLines(
      {
        contacts: { ...contacts, postalAddress: null },
        publicUrl: PUBLIC_URL,
        unsubscribeUrl: unsubscribe,
      },
      'Fixture why.',
      t,
    );
    expect(without.map((line) => line.text)).toEqual([
      'Fixture why.',
      'Unsubscribe from these emails',
      'Manage notifications in Settings',
    ]);
  });
});
