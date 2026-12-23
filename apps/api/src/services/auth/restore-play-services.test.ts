import {
  CreateRestoreKeyBodySchema,
  RestoreSessionBodySchema,
  createLogger,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { apkOrigin } from '../../testing/fakes/restore-key.ts';
import { verifyNewRestoreKey, verifyRestoreSignature } from './restore.ts';
import type { RestoreKeyConfig } from './restore.ts';

// A key that Google Play services 26.45 made on an Android 14 emulator for the reserved domain
// example.org, and its signature, in an app signed with the public debug certificate of the React
// Native template. The user handle is left out: the server never reads it.
const PLAY_SERVICES: RestoreKeyConfig = {
  rpId: 'example.org',
  origins: [
    apkOrigin(
      'FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C',
    ),
  ],
};
const ID = 'y1Dou1FVMIyVb3qioaixP3K4-Fdfhq49Qkx4HHEWlFM';

const log = createLogger({ service: 'api', level: 'error', sink: () => undefined });

const CREATED = {
  nonce: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
  credential: {
    id: ID,
    rawId: ID,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: {
      clientDataJSON:
        'eyJ0eXBlIjoid2ViYXV0aG4uY3JlYXRlIiwiY2hhbGxlbmdlIjoiQUFFQ0F3UUZCZ2NJQ1FvTERBME9EeEFSRWhNVUZSWVhHQmthR3h3ZEhoOCIsIm9yaWdpbiI6ImFuZHJvaWQ6YXBrLWtleS1oYXNoOi1zWVhSZHdKQTNodnVlM21LcFlyT1o5elNQQzdiNG1iZ3pKbWRaRURPNXciLCJhbmRyb2lkUGFja2FnZU5hbWUiOiJvcmcuY2l0aXplbnJ1bi5hcHAuZGV2In0',
      attestationObject:
        'o2NmbXRkbm9uZWdhdHRTdG10oGhhdXRoRGF0YVikv6vDdDKViwYzYNOtZGHJxHNa5_jt1GWSpeDwFFKy5LVJAAAAAAAAAAAAAAAAAAAAAAAAAAAAIMtQ6LtRVTCMlW96oqGosT9yuPhXX4auPUJMeBxxFpRTpQECAyYgASFYIMhVQbx21qn6cU0B8eEMKuRKvd-Cv_AvntpTtgU-ljO7IlggWO-VgL8gGlypGwxNmSw2ISfZri7rxBfP3m4tdjMdXYw',
      transports: ['internal', 'hybrid'],
      publicKeyAlgorithm: -7,
    },
    clientExtensionResults: {},
  },
};

const SIGNED = {
  nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8',
  credential: {
    id: ID,
    rawId: ID,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: {
      clientDataJSON:
        'eyJ0eXBlIjoid2ViYXV0aG4uZ2V0IiwiY2hhbGxlbmdlIjoiSUNFaUl5UWxKaWNvS1NvckxDMHVMekF4TWpNME5UWTNPRGs2T3p3OVBqOCIsIm9yaWdpbiI6ImFuZHJvaWQ6YXBrLWtleS1oYXNoOi1zWVhSZHdKQTNodnVlM21LcFlyT1o5elNQQzdiNG1iZ3pKbWRaRURPNXcifQ',
      authenticatorData: 'v6vDdDKViwYzYNOtZGHJxHNa5_jt1GWSpeDwFFKy5LUJAAAAAA',
      signature:
        'MEUCIGyaJUpCBwq578acz0xXvbFkaId33o0yLHNMilGCp2KkAiEA6wRXyEN6wumjVgD_2CXqnmbcBlJxZ0DBujmNk6kdkKE',
    },
    clientExtensionResults: {},
  },
};

describe('the answers of Play services', () => {
  it('pass the schemas and the checks of both routes', async () => {
    const created = CreateRestoreKeyBodySchema.parse(CREATED);
    const signed = RestoreSessionBodySchema.parse(SIGNED);
    const key = await verifyNewRestoreKey(PLAY_SERVICES, created.credential, created.nonce, log);
    expect(key.credentialId).toBe(ID);
    await expect(
      verifyRestoreSignature(PLAY_SERVICES, signed.credential, signed.nonce, key.publicKey, log),
    ).resolves.toBeUndefined();
  });

  it('are refused for another relying party or another certificate', async () => {
    const { credential, nonce } = CreateRestoreKeyBodySchema.parse(CREATED);
    const otherParty = { ...PLAY_SERVICES, rpId: 'example.test' };
    await expect(verifyNewRestoreKey(otherParty, credential, nonce, log)).rejects.toMatchObject({
      code: 'identity_token_invalid',
    });
    const otherApp = { ...PLAY_SERVICES, origins: [apkOrigin('A1'.repeat(32))] };
    await expect(verifyNewRestoreKey(otherApp, credential, nonce, log)).rejects.toMatchObject({
      code: 'provider_not_configured',
    });
  });
});
