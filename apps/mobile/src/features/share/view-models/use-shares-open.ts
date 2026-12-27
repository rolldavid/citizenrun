import { useMe } from '@/features/system';

/**
 * Whether the controls that share stand on the page: not for a person whose account says that sharing
 * is off. A visitor, and one whose account is not read yet, keeps them, and the window says it.
 */
export function useSharesOpen(): boolean {
  return useMe().me?.flags.sharesOpen.enabled ?? true;
}
