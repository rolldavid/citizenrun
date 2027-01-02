import type { SignatureChecks } from '@citizenrun/messaging/server/protected';
import * as built from '@citizenrun/messaging-checks';
import { createHash } from 'node:crypto';

// The signatures on lists of devices, checked by the module that the devices' own code is built from: the
// same as the API's. It holds no key.

export const signatureChecks: SignatureChecks = {
  hashOf: (bytes) => createHash('sha384').update(bytes).digest('hex'),
  checkList: built.checkList,
  checkNext: built.checkNext,
  checkProof: built.checkProof,
  checkPackage: built.checkPackage,
  checkSealed: built.checkSealed,
  readRoster: built.readRoster,
};
