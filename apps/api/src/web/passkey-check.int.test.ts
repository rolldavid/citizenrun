import { DOCUMENT_PAGE_CSS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { sha256Source } from '../config/csp.ts';
import { createTestApp } from '../testing/app.ts';
import {
  PASSKEY_CHECK_HANDLE,
  PASSKEY_CHECK_JS,
  PASSKEY_CHECK_PATH,
  buildPasskeyCheckPage,
} from './passkey-check.ts';

const DEPLOYED_FIXTURE_VALUES = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
  ADMIN_EMAILS: 'admin@example.test',
};

describe('the passkey test page', () => {
  it('is served on staging, asks not to be indexed and may send nothing', async () => {
    const testApp = await createTestApp({
      env: { APP_ENV: 'staging', ...DEPLOYED_FIXTURE_VALUES },
    });
    const response = await testApp.request.get(PASSKEY_CHECK_PATH);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    expect(response.headers.getSetCookie()).toEqual([]);
    const policy = response.headers.get('content-security-policy') ?? '';
    for (const directive of [
      "default-src 'none'",
      `script-src ${sha256Source(PASSKEY_CHECK_JS)}`,
      `style-src ${sha256Source(DOCUMENT_PAGE_CSS)}`,
      "connect-src 'none'",
      "form-action 'none'",
    ]) {
      expect(policy.split('; ')).toContain(directive);
    }
    // The script runs only when the policy names its exact bytes.
    const html = await response.text();
    expect(/<script>([\s\S]*?)<\/script>/.exec(html)?.[1]).toBe(PASSKEY_CHECK_JS);
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it('is no page of production', async () => {
    const testApp = await createTestApp({
      env: { APP_ENV: 'production', ...DEPLOYED_FIXTURE_VALUES },
    });
    const response = await testApp.request.get(PASSKEY_CHECK_PATH);
    const unknown = await testApp.request.get('/no-such-page');
    expect(response.status).toBe(404);
    expect(response.status).toBe(unknown.status);
    expect(await response.text()).toBe(await unknown.text());
  });

  it('marks its passkeys, and shuts out no password manager', () => {
    expect(PASSKEY_CHECK_JS).toContain(`var HANDLE = '${PASSKEY_CHECK_HANDLE}'`);
    // ES256, then RS256, nothing else.
    expect([...PASSKEY_CHECK_JS.matchAll(/alg: (-?\d+)/g)].map((match) => match[1])).toEqual([
      '-7',
      '-257',
    ]);
    // The secret belongs to a checked touch, so both requests ask for one.
    expect(PASSKEY_CHECK_JS.match(/userVerification: 'required'/g)).toHaveLength(2);
    for (const word of ['authenticatorAttachment', 'attestation:', 'hints', 'excludeCredentials']) {
      expect(PASSKEY_CHECK_JS, word).not.toContain(word);
    }
    for (const word of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'console.']) {
      expect(PASSKEY_CHECK_JS, word).not.toContain(word);
    }
    expect(buildPasskeyCheckPage('Fixture <App>')).toContain('Fixture &lt;App&gt;');
  });
});
