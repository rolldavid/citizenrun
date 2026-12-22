import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type {
  PersonPhotoFailure,
  PersonReadyData,
} from '@/features/profile/view-models/person.types';
import { Notice } from '@/ui/components/notice';
import { Progress } from '@/ui/components/progress';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { HelpNotice } from './help-button';
import { PERSON_TEST_IDS } from './person-test-ids';

export type PersonNoticesProps = {
  data: PersonReadyData;
  /** Chooses the photo again after an upload that failed. */
  onTryPhotoAgain: () => void;
  t: TFunction;
};

// A step under the header, each notice a short step from the next.
const STACK: ViewStyle = { paddingTop: space.x4, gap: space.x2 };
const PROGRESS: ViewStyle = { gap: space.x1 };

/** What the page says of a photo that did not go up, as the upload's own contract words it. */
function photoFailureText(failure: PersonPhotoFailure, t: TFunction): string {
  switch (failure) {
    case 'photos_blocked':
      return t('common:device.photos.blocked');
    case 'unsupported_format':
      return t('common:device.upload.unsupportedFormat');
    case 'photo_too_large':
      return t('common:device.upload.photoTooLarge');
    case 'prepare_failed':
      return t('common:device.upload.prepareFailed');
    case 'upload_failed':
      return t('common:device.upload.failed');
    case 'rate_limited':
      return t('errors:rate_limited');
    case 'generic':
      return t('errors:generic');
    default:
      return assertNever(failure);
  }
}

/** Where the viewer's own claim stands; nothing for a profile with no claim of theirs. */
function claimNotice(data: PersonReadyData, t: TFunction): ReactElement | null {
  const { claim } = data;
  if (claim === null) {
    return null;
  }
  if (claim.status === 'pending') {
    const text =
      claim.pending === null
        ? t('profile:claim.pending')
        : t('profile:claim.pendingSend', {
            from: claim.pending.senderEmail,
            to: claim.pending.sendTo,
            code: claim.pending.code,
          });
    return <Notice key="claim" kind="info" text={text} testID={PERSON_TEST_IDS.claimNotice} />;
  }
  if (claim.status === 'rejected' || claim.status === 'revoked') {
    return (
      <Notice
        key="claim"
        kind="info"
        text={t('profile:claim.rejected')}
        testID={PERSON_TEST_IDS.claimNotice}
      />
    );
  }
  return null;
}

/** The owner's photo on its way, or why it did not go up, with another try where one can help. */
function photoNotice(
  data: PersonReadyData,
  onTryPhotoAgain: () => void,
  t: TFunction,
): ReactElement | null {
  const upload = data.owner?.photoUpload ?? null;
  if (upload === null || upload.status === 'idle') {
    return null;
  }
  if (upload.status === 'uploading') {
    const label = t('profile:own.photoUploading');
    return (
      <View key="photo" style={PROGRESS} testID={PERSON_TEST_IDS.photoProgress}>
        <Progress kind="amount" value={upload.sentBytes} max={upload.totalBytes} label={label} />
        <Text role="caption" tone="secondary">
          {label}
        </Text>
      </View>
    );
  }
  const text = photoFailureText(upload.failure, t);
  // Photo access is turned on in the phone's settings: choosing again would fail the same way.
  return upload.failure === 'photos_blocked' ? (
    <Notice key="photo" kind="error" text={text} testID={PERSON_TEST_IDS.photoNotice} />
  ) : (
    <Notice
      key="photo"
      kind="error"
      text={text}
      action={{
        label: t('common:ui.retry'),
        onPress: onTryPhotoAgain,
        testID: PERSON_TEST_IDS.photoRetry,
      }}
      testID={PERSON_TEST_IDS.photoNotice}
    />
  );
}

/**
 * The notices under a person's header, in order: that the profile is no longer listed, and then
 * nothing else; or where the viewer's claim stands, why an offer of help did not go in, and the
 * owner's photo on its way or refused. Nothing is drawn, and no room kept, when none applies.
 */
export function PersonNotices({
  data,
  onTryPhotoAgain,
  t,
}: PersonNoticesProps): JSX.Element | null {
  if (data.person.retiredAt !== null) {
    return (
      <View style={STACK}>
        <Notice
          kind="warning"
          text={t('profile:person.retired')}
          testID={PERSON_TEST_IDS.retiredNotice}
        />
      </View>
    );
  }
  const helpCode = data.help?.errorCode ?? null;
  const notices = [
    claimNotice(data, t),
    helpCode === null ? null : <HelpNotice key="help" code={helpCode} t={t} />,
    photoNotice(data, onTryPhotoAgain, t),
  ].filter((notice) => notice !== null);
  return notices.length === 0 ? null : <View style={STACK}>{notices}</View>;
}
