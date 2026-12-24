import type { JSX, ReactNode } from 'react';
import { Trans } from 'react-i18next';

import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';

import { PERSON_TEST_IDS } from './person-test-ids';
import type { PersonLine } from './present-person';
import { usePersonLinkT } from './use-person-t';

/** The office's title in the sentence, a link to its page. The translation places the words. */
function OfficeLink({ href, children }: { href: string; children?: ReactNode }): JSX.Element {
  return (
    <Link href={href} testID={PERSON_TEST_IDS.office}>
      <Text role="body">{children}</Text>
    </Link>
  );
}

/**
 * The line under a person's name: one translated sentence with the office as a link in it, then its
 * place and the party as a word.
 */
export function PersonLineText({ line }: { line: PersonLine }): JSX.Element {
  const t = usePersonLinkT();
  return (
    <Text role="body">
      <Trans
        t={t}
        i18nKey={line.i18nKey}
        values={line.values}
        components={{ office: <OfficeLink href={line.officeHref} /> }}
      />
    </Text>
  );
}
