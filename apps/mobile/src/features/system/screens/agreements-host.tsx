import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useAgreementsNeeded } from '@/features/system/view-models/use-agreements-needed';
import { onDemand } from '@/lib/on-demand';
import { Button } from '@/ui/components/button';
import { Link } from '@/ui/components/link';
import { Sheet } from '@/ui/components/sheet';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

// Few people ever see the sheet, so its code stays off every route's first load (D-448).
const agreementsCode = onDemand(() => import('./agreements-screen'));

const LEAVE: ViewStyle = { marginTop: space.x3 };

/** The sheet is answered, never closed. */
function stay(): void {
  // nothing to do
}

/**
 * The way out for a person who does not agree (D-351), which the sheet itself has too. Its sentence
 * names the link by a tag; what reads such tags comes with the sheet's code, which is not here.
 */
function Leave({ sentence }: { sentence: string }): JSX.Element {
  const [before, words = '', after] = sentence.split(/<\/?delete>/);
  return (
    <View style={LEAVE}>
      <Text role="caption" tone="secondary">
        {before}
        <Link href="/settings/delete-account" testID="system.agreements-delete">
          {words}
        </Link>
        {after}
      </Text>
    </View>
  );
}

/**
 * SCR-system-agreements for as long as an answer is needed. A sheet that cannot be closed stands from
 * the first frame, so nobody goes on without the answer (CTL-77): in the sheet's own shape until its
 * code is here, and with another try where it does not come.
 */
export function AgreementsHost(): JSX.Element {
  const { t } = useTranslation(['system', 'common', 'errors']);
  const { parts, failed, retry } = agreementsCode.useParts();
  const [waited] = useState(parts === null);
  const needed = useAgreementsNeeded();
  if (parts !== null) return <parts.AgreementsScreen takesOver={waited} />;
  const isPrivacyOnly = needed.length === 1 && needed[0] === 'privacy_policy';
  const agree = isPrivacyOnly ? t('common:ok') : t('system:agreements.agree');
  const title = isPrivacyOnly ? t('system:agreements.privacyTitle') : t('system:agreements.title');
  return (
    <Sheet
      open={true}
      onClose={stay}
      dismissible={false}
      title={failed ? t('common:states.errorTitle') : title}
      footer={
        <Button
          variant="primary"
          fullWidth={true}
          label={failed ? t('common:ui.retry') : agree}
          busy={!failed}
          onPress={retry}
          testID={failed ? 'system.agreements-retry' : 'system.agreements-loading'}
        />
      }
      testID={failed ? 'system.agreements-failed' : 'system.agreements-waiting'}
    >
      {failed ? (
        <>
          <Text role="body">{t('errors:generic')}</Text>
          <Leave sentence={t('system:agreements.leave')} />
        </>
      ) : (
        <Skeleton shape="line" lines={3} />
      )}
    </Sheet>
  );
}
