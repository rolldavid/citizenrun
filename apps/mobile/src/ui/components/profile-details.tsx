import { createContext, useContext } from 'react';
import type { JSX, ReactNode } from 'react';

import { Disclosure } from './disclosure';

type Labels = { open: string; close: string };
/** An inline profile may start with summaries. Standalone records always open in full. */
export const ProfileDetails = createContext<{ record: Labels; funding: Labels } | null>(null);

export function ProfileDisclosure({
  kind,
  children,
}: {
  kind: 'record' | 'funding';
  children: ReactNode;
}): JSX.Element {
  const labels = useContext(ProfileDetails)?.[kind];
  if (labels === undefined) return <>{children}</>;
  return (
    <Disclosure
      labels={labels}
      testID={`person.${kind}-details`}
      icon={kind === 'record' ? 'layers' : 'coins'}
    >
      {children}
    </Disclosure>
  );
}
