import { BRAND } from '@citizenrun/shared';
import { requireOptionalNativeModule } from 'expo';
import { getRandomValues } from 'expo-crypto';

import { assertionRequestJson, creationRequestJson, toBase64Url } from './request-json';
import type {
  RestoreKey,
  RestoreKeyClearOutcome,
  RestoreKeyCreateOutcome,
  RestoreKeyErrorCode,
  RestoreKeyGetOutcome,
} from './types';

/** The local Expo module of modules/restore-credentials. Its answers are checked, not trusted. */
type NativeRestoreCredentials = {
  readonly supported: boolean;
  create(requestJson: string): Promise<unknown>;
  get(requestJson: string): Promise<unknown>;
  clear(): Promise<unknown>;
  isRegistered(): boolean;
  setRegistered(registered: boolean): void;
  isClearPending(): boolean;
};

type Unavailable = { kind: 'unsupported' } | { kind: 'failed'; code: RestoreKeyErrorCode };

// null on iOS, which has no such module, and in a build made before it.
const native = requireOptionalNativeModule<NativeRestoreCredentials>('RestoreCredentials');
const usable = native?.supported === true ? native : null;

const UNSUPPORTED: Unavailable = { kind: 'unsupported' };
const PROVIDER_ERROR: Unavailable = { kind: 'failed', code: 'restore_key.provider_error' };

const CODES: Readonly<Record<string, RestoreKeyErrorCode>> = {
  invalid_request: 'restore_key.invalid_request',
  clear_pending: 'restore_key.clear_pending',
  timeout: 'restore_key.timeout',
};

function randomBase64Url(): string {
  return toBase64Url(getRandomValues(new Uint8Array(32)));
}

/** Runs one native operation. A rejection, whose text is the library's, becomes the static code. */
async function ask<T>(
  run: (module: NativeRestoreCredentials) => Promise<unknown>,
  read: (answer: Record<string, unknown>) => T | null,
): Promise<T | Unavailable> {
  if (usable === null) {
    return UNSUPPORTED;
  }
  try {
    const answer = await run(usable);
    if (typeof answer !== 'object' || answer === null) {
      return PROVIDER_ERROR;
    }
    const fields = answer as Record<string, unknown>; // an object; every field stays unknown
    if (fields['kind'] === 'unsupported') {
      return UNSUPPORTED;
    }
    if (fields['kind'] === 'failed' && typeof fields['reason'] === 'string') {
      return { kind: 'failed', code: CODES[fields['reason']] ?? 'restore_key.provider_error' };
    }
    return read(fields) ?? PROVIDER_ERROR;
  } catch {
    return PROVIDER_ERROR;
  }
}

/** `challenge` is read inside the guarded call, because making a random one can throw. */
function getWith(rpId: string, challenge: () => string): Promise<RestoreKeyGetOutcome> {
  return ask<RestoreKeyGetOutcome>(
    (module) => module.get(assertionRequestJson({ challenge: challenge(), rpId })),
    ({ kind, responseJson }) => {
      if (kind === 'none') {
        return { kind: 'none' };
      }
      return kind === 'found' && typeof responseJson === 'string'
        ? { kind: 'found', responseJson }
        : null;
    },
  );
}

export const restoreKey: RestoreKey = {
  supported: usable !== null,
  probe: async (rpId) => {
    const outcome = await getWith(rpId, randomBase64Url);
    return outcome.kind === 'found' ? { kind: 'found' } : outcome;
  },
  create: (request) =>
    ask<RestoreKeyCreateOutcome>(
      (module) =>
        module.create(
          creationRequestJson({
            ...request,
            rpName: BRAND.displayName,
            userId: randomBase64Url(),
          }),
        ),
      ({ kind, responseJson, cloudBackup }) =>
        kind === 'created' && typeof responseJson === 'string'
          ? { kind: 'created', responseJson, cloudBackup: cloudBackup === true }
          : null,
    ),
  get: ({ challenge, rpId }) => getWith(rpId, () => challenge),
  clear: () =>
    ask<RestoreKeyClearOutcome>(
      (module) => module.clear(),
      ({ kind }) => (kind === 'cleared' ? { kind: 'cleared' } : null),
    ),
  isRegistered: () => {
    try {
      return usable?.isRegistered() ?? false;
    } catch {
      return false;
    }
  },
  setRegistered: (registered) => {
    try {
      usable?.setRegistered(registered);
    } catch {
      // the mark keeps its old value
    }
  },
  isClearPending: () => {
    try {
      return usable?.isClearPending() ?? false;
    } catch {
      return true; // unknown: never restore
    }
  },
};

export type * from './types';
