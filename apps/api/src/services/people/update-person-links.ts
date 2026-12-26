import { ApiError, parseSafeUrl } from '@citizenrun/shared';
import type { PersonDetail, UpdatePersonLinksBody } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { candidateToolsOn } from '../help/candidate-tools.ts';
import { loadPersonDetail } from './get-person.ts';
import { personRowOf } from './person-row.ts';
import type { PersonRow } from './person-row.ts';
import { personToolsState } from './tools-state.ts';

// E-PPL-06: the claimed owner proposes Website, Donate and Volunteer links; they wait in
// `pending_links` until an admin approves them, and the live columns do not change (PB-50).
// This route has the owner path only: an admin edits a person's links in the admin service
// (D-801). The API never fetches a link.

const LINK_KEYS = ['website', 'donateUrl', 'volunteerUrl'] as const;

type LinkKey = (typeof LINK_KEYS)[number];

type Links = Record<LinkKey, string | null>;

// The stored keys of people.pending_links.
const STORED_KEY: Record<LinkKey, string> = {
  website: 'website',
  donateUrl: 'donate_url',
  volunteerUrl: 'volunteer_url',
};

/** The body's links as stored (`parseSafeUrl`'s `url`); undefined for a key not sent; 422 `link_invalid` for one that fails. */
function checkedLinks(body: UpdatePersonLinksBody): Partial<Links> {
  const out: Partial<Links> = {};
  for (const key of LINK_KEYS) {
    const value = body[key];
    if (value === undefined) {
      continue;
    }
    if (value === null) {
      out[key] = null;
      continue;
    }
    const parsed = parseSafeUrl(value);
    if (parsed === null) {
      throw new ApiError('link_invalid', { fields: { [key]: 'invalid_format' } });
    }
    out[key] = parsed.url;
  }
  return out;
}

function storedLink(stored: unknown, key: LinkKey): string | null | undefined {
  if (typeof stored !== 'object' || stored === null) {
    return undefined;
  }
  const value: unknown = (stored as Record<string, unknown>)[STORED_KEY[key]]; // jsonb read by its fixed keys
  return typeof value === 'string' || value === null ? value : undefined;
}

/** Each link: the body's when sent, else the pending set's while one waits, else the live column. */
function proposedLinks(person: PersonRow, sent: Partial<Links>): Links {
  const live: Links = {
    website: person.website,
    donateUrl: person.donateUrl,
    volunteerUrl: person.volunteerUrl,
  };
  const pending = person.pendingLinks;
  const out = { ...live };
  for (const key of LINK_KEYS) {
    const value = sent[key];
    if (value !== undefined) {
      out[key] = value;
    } else if (pending !== null) {
      // A pending null clears the link; only a malformed entry falls back to the live value.
      const waiting = storedLink(pending, key);
      out[key] = waiting === undefined ? live[key] : waiting;
    }
  }
  return out;
}

/** E-PPL-06: sets the owner's pending links and answers the viewer's PersonDetail. */
export async function updatePersonLinks(
  deps: Deps,
  input: { viewerId: string; personId: string; body: UpdatePersonLinksBody; now: Date },
): Promise<PersonDetail> {
  const { viewerId, now } = input;
  const sent = checkedLinks(input.body);
  const flags = await flagsOf(deps).readAhead();
  const personId = await deps.db.transaction(async (tx) => {
    const person = await personRowOf(tx, input.personId, { lock: true });
    if (person.claimedBy !== viewerId) {
      throw new ApiError('forbidden');
    }
    if (!(await candidateToolsOn(flags, await personToolsState(tx, person.id, now)))) {
      throw new ApiError('candidate_tools_off');
    }
    const links = proposedLinks(person, sent);
    const stored = {
      website: links.website,
      donate_url: links.donateUrl,
      volunteer_url: links.volunteerUrl,
      requested_at: now.toISOString(),
    };
    // index: people_pkey
    await tx.execute(
      sql`update people set pending_links = ${JSON.stringify(stored)}::jsonb
          where id = ${person.id}::uuid`,
    );
    return person.id;
  });
  const detail = await loadPersonDetail(deps, { idOrSlug: personId, viewerId, now });
  if (detail === null) {
    throw new ApiError('not_found');
  }
  return detail;
}
