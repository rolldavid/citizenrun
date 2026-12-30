import type { ConsentState, Me } from '@citizenrun/shared';
import { recordConsent } from '@citizenrun/shared/api';
import type { QueryClient } from '@tanstack/react-query';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

import { writeConsentsToCache } from './me';

export type ConsentDocument = 'terms' | 'content_policy' | 'privacy_policy';

const CONSENT_FIELD = {
  terms: 'terms',
  content_policy: 'contentPolicy',
  privacy_policy: 'privacyPolicy',
} as const satisfies Record<ConsentDocument, keyof ConsentState>;

/**
 * E-ME-11, once per document and all at once, each with its current version. One that fails keeps none of
 * the others back, so a retry sends only the documents not yet recorded.
 */
export async function recordAgreements(
  needed: readonly ConsentDocument[],
  me: Me,
  client: QueryClient,
): Promise<Outcome<void>> {
  const answers = await Promise.all(
    needed.map(async (kind) => {
      const version = me.consents[CONSENT_FIELD[kind]].currentVersion;
      return {
        kind,
        outcome: await attempt(() => recordConsent({ kind, version, granted: true })),
      };
    }),
  );
  const recorded = answers.flatMap(({ kind, outcome }) =>
    outcome.ok ? [{ kind, consents: outcome.value }] : [],
  );
  const [first] = recorded;
  if (first !== undefined) {
    writeConsentsToCache(client, recorded.reduce(joined, first).consents);
  }
  const refused = answers.find(({ outcome }) => !outcome.ok)?.outcome;
  return refused === undefined || refused.ok
    ? { ok: true, value: undefined }
    : { ok: false, failure: refused.failure };
}

type Recorded = { kind: ConsentDocument; consents: ConsentState };

/**
 * Two answers as one. They cross on their way, so each is sure of its own document alone: that one is
 * taken from it, and a document waits only where every answer says so.
 */
function joined(all: Recorded, next: Recorded): Recorded {
  const field = CONSENT_FIELD[next.kind];
  return {
    kind: all.kind,
    consents: {
      ...all.consents,
      [field]: next.consents[field],
      needed: all.consents.needed.filter((kind) => next.consents.needed.includes(kind)),
    },
  };
}
