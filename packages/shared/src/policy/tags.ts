// Who may be tagged in a post (L-tag-policy, C-43, D-484).
import { assertNever } from '../errors.ts';
import type { TagPolicy } from '../schemas/me.ts';
import { LIMITS } from './limits.ts';

export const MAX_TAGS_PER_POST = LIMITS.tagsPerPost; // L-tag-policy

export type TagUserInput = {
  blockedEitherWay: boolean;
  targetTagPolicy: TagPolicy;
  targetFollowsAuthor: boolean;
  targetActive: boolean;
  self: boolean;
};

/** Whether the author may tag a user; offices and people are not decided here. */
export function canTagUser(input: TagUserInput): boolean {
  if (input.blockedEitherWay || !input.targetActive) {
    return false;
  }
  if (input.self) {
    return true;
  }
  switch (input.targetTagPolicy) {
    case 'none':
      return false;
    case 'following':
      return input.targetFollowsAuthor;
    case 'everyone':
      return true;
    default:
      return assertNever(input.targetTagPolicy);
  }
}
