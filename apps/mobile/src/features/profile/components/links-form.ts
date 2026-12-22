import { parseSafeUrl } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';

/** The three fields of the links sheet, as typed. */
export type LinksDraft = { website: string; donateUrl: string; volunteerUrl: string };
export type LinksField = keyof LinksDraft;

/** The links the sheet sends: a field left empty takes its link away. */
export type CheckedLinks = {
  website: string | null;
  donateUrl: string | null;
  volunteerUrl: string | null;
};

const FIELDS: readonly LinksField[] = ['website', 'donateUrl', 'volunteerUrl'];

/** The fields' starting text: the pending proposal when one waits, else the live links; '' for null. */
export function initialLinksDraft(person: PersonDetail): LinksDraft {
  const from = person.pendingLinks ?? person;
  return {
    website: from.website ?? '',
    donateUrl: from.donateUrl ?? '',
    volunteerUrl: from.volunteerUrl ?? '',
  };
}

/**
 * Trims each field. An empty one becomes null; anything else must be an https link a person may
 * store (L-links), and is sent as that check writes it.
 */
export function checkLinksDraft(
  draft: LinksDraft,
):
  | { ok: true; links: CheckedLinks }
  | { ok: false; fields: Partial<Record<LinksField, 'link_invalid'>> } {
  const links: CheckedLinks = { website: null, donateUrl: null, volunteerUrl: null };
  const fields: Partial<Record<LinksField, 'link_invalid'>> = {};
  let refused = false;
  for (const field of FIELDS) {
    const text = draft[field].trim();
    if (text === '') {
      continue;
    }
    const parsed = parseSafeUrl(text);
    if (parsed === null) {
      fields[field] = 'link_invalid';
      refused = true;
    } else {
      links[field] = parsed.url;
    }
  }
  return refused ? { ok: false, fields } : { ok: true, links };
}

/** True when a field's text differs from where it started, the space round it aside. */
export function linksDraftChanged(initial: LinksDraft, draft: LinksDraft): boolean {
  return FIELDS.some((field) => initial[field].trim() !== draft[field].trim());
}
