import { useEffect, useRef } from 'react';

import { lendSignIn } from '@/lib/sign-in-first';

import type { ReauthViewModel } from './reauth.types';
import type { Reauth } from './use-reauth';

/** Lends the page's sheet to what asks for a new sign-in without a page of its own. */
export function useLentReauth({ vm, openFor }: Reauth): ReauthViewModel {
  const answer = useRef<((isSignedIn: boolean) => void) | null>(null);
  const open = useRef(openFor);
  useEffect(() => {
    open.current = openFor;
  });
  useEffect(
    () =>
      lendSignIn((done) => {
        answer.current = done;
        open.current(() => {
          answer.current = null;
          done(true);
        });
      }),
    [],
  );
  return {
    ...vm,
    onClose: () => {
      vm.onClose();
      answer.current?.(false);
      answer.current = null;
    },
  };
}
