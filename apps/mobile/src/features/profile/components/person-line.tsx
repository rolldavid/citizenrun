import type { JSX, ReactNode } from 'react';
import { Trans } from 'react-i18next';
import { View } from 'react-native';

import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';

import { PERSON_TEST_IDS } from './person-test-ids';
import type { PersonLine } from './present-person';
import { usePersonLinkT } from './use-person-t';

/** The office's title in the sentence, a link to its page. The translation places the words. */
function OfficeLink({
  href,
  testID,
  children,
}: {
  href: string;
  testID: string;
  children?: ReactNode;
}): JSX.Element {
  return (
    <Link href={href} testID={testID}>
      <Text role="body">{children}</Text>
    </Link>
  );
}

/**
 * The office a person holds or the race they are in: one translated sentence with the office as a
 * link in it, then what they do inside its body where that is known, and how long they hold it or how
 * far the race is.
 */
export function PersonLineText({
  line,
  duty,
}: {
  line: PersonLine;
  /** "Mayor pro tem · Chairs Finance"; null for a race, and where nothing is known. */
  duty: string | null;
}): JSX.Element {
  const t = usePersonLinkT();
  return (
    <View>
      <Text role="body">
        <Trans
          t={t}
          i18nKey={line.i18nKey}
          values={line.values}
          components={{
            office: (
              <OfficeLink
                href={line.officeHref}
                testID={line.id === 'race' ? PERSON_TEST_IDS.race : PERSON_TEST_IDS.office}
              />
            ),
          }}
        />
      </Text>
      {duty === null ? null : (
        <Text role="caption" testID={PERSON_TEST_IDS.duty}>
          {duty}
        </Text>
      )}
      {line.under === null ? null : (
        <Text role="caption" tone="secondary" testID={`${PERSON_TEST_IDS.under}-${line.id}`}>
          {line.under}
        </Text>
      )}
    </View>
  );
}
