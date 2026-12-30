import { containsLink } from '../policy/links.ts';
import { codePointLength } from '../messages/content.ts';
import { GROUP_NAME_MAX } from './limits.ts';

// The name of a group reaches people who did not ask for it, in an invitation. So it is one line of
// visible characters and never a link.

export type GroupNameResult =
  | { ok: true; name: string }
  | { ok: false; code: 'required' | 'too_long' | 'invalid_format' | 'links_not_allowed' };

// Control and format characters, also those that turn the direction of text, and unassigned ones.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}]/u;
// The joiner and the variation selector that emoji are made with.
const EMOJI_PARTS = /\u200D|\uFE0F/gu;

/** The stored name of a group, or why it is refused. */
export function groupNameOf(raw: string): GroupNameResult {
  const name = raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (name === '' || !/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) {
    return { ok: false, code: 'required' };
  }
  if (HIDDEN.test(name.replace(EMOJI_PARTS, ''))) {
    return { ok: false, code: 'invalid_format' };
  }
  if (codePointLength(name) > GROUP_NAME_MAX) {
    return { ok: false, code: 'too_long' };
  }
  return containsLink(name) ? { ok: false, code: 'links_not_allowed' } : { ok: true, name };
}
