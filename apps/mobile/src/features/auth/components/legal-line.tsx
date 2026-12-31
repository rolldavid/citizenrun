import { Children } from 'react';
import type { JSX, ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';

import { AUTH_NAMESPACES } from './auth-translation';

type LegalLinkProps = {
  href: string;
  testID: string;
  /** The words between the tags of the sentence, placed by the translation. */
  children?: ReactNode;
};

const OUTSIDE = 'https://';

/** The words a translated tag holds. */
function wordsOf(children: ReactNode): string {
  return Children.toArray(children)
    .filter((child) => typeof child === 'string')
    .join('');
}

/**
 * One linked word of the sentence. It is a link only to an address outside the app that is safe to
 * open; to anything else it is the same words as plain text, in the sentence's own tone.
 */
function LegalLink({ href, testID, children }: LegalLinkProps): JSX.Element {
  const words = wordsOf(children);
  if (!href.startsWith(OUTSIDE)) {
    return <Text role="caption">{words}</Text>;
  }
  return (
    <Link href={href} external={true} label={words} testID={testID}>
      <Text role="caption" tone="primary">
        {words}
      </Text>
    </Link>
  );
}

export type LegalLineProps = {
  links: { terms: string; privacyPolicy: string };
  testIDs: { terms: string; privacy: string };
};

/** The one small sentence under the ways in: going on is agreeing to the terms and the privacy policy. */
export function LegalLine({ links, testIDs }: LegalLineProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  return (
    <Text role="caption" tone="secondary" align="center">
      <Trans
        t={t}
        i18nKey="auth:methods.legal"
        components={{
          terms: <LegalLink href={links.terms} testID={testIDs.terms} />,
          privacy: <LegalLink href={links.privacyPolicy} testID={testIDs.privacy} />,
        }}
      />
    </Text>
  );
}
