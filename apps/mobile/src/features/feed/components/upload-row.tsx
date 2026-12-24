import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PostUploadViewModel } from '@/features/post';
import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { UploadProgress } from '@/ui/components/upload-progress';
import { uploadFailureText } from '@/ui/present/upload-failure';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

const NAMESPACES = ['post', 'common', 'errors'] as const;

const TEST_IDS = {
  row: 'feed.upload',
  retry: 'feed.upload-retry',
  discard: 'feed.upload-discard',
} as const;

const FAILED: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x3, gap: space.x2 };
const DISCARD: ViewStyle = { alignSelf: 'flex-start' };

type Upload = NonNullable<PostUploadViewModel>;

/** What is being done to the post on its way. */
export function uploadSentence(
  upload: Exclude<Upload, { status: 'failed' }>,
  t: TFunction,
): string {
  return upload.status === 'preparing'
    ? t('common:device.upload.preparingVideo')
    : t('post:upload.progress', { current: upload.current, total: upload.total });
}

/** The post that was not sent: why, a way to send it again where one can succeed, and a way out. */
function UploadFailed({
  upload,
  t,
}: {
  upload: Extract<Upload, { status: 'failed' }>;
  t: TFunction;
}): JSX.Element {
  const layout = useBreakpoint();
  const { onRetry } = upload;
  return (
    <View
      // The feed column runs to the edges on a phone, where the words keep the gutter.
      style={[
        FAILED,
        layout.breakpoint === 'compact' ? { paddingHorizontal: layout.gutter } : null,
      ]}
      testID={TEST_IDS.row}
    >
      <Notice
        kind="error"
        text={uploadFailureText(upload.failure, t)}
        {...(onRetry === null
          ? {}
          : { action: { label: t('common:ui.retry'), onPress: onRetry, testID: TEST_IDS.retry } })}
      />
      {/* A notice carries one action, so the way out stands under it. */}
      <View style={DISCARD}>
        <Button
          variant="quiet"
          size="sm"
          label={t('post:upload.discard')}
          onPress={upload.onDiscard}
          testID={TEST_IDS.discard}
        />
      </View>
    </View>
  );
}

/**
 * The post that is being sent, at the top of Home: how far its video has been prepared, how many
 * of its files have gone, or why it was not sent. It covers nothing, so Home stays in use. With
 * no post on its way it draws nothing.
 */
export function UploadRow({ upload }: { upload: PostUploadViewModel }): JSX.Element | null {
  const { t: typed } = useTranslation(NAMESPACES);
  // The typed t accepts catalog keys only; the presenter passes each key as a plain string.
  const t = typed as unknown as TFunction;
  if (upload === null) {
    return null;
  }
  switch (upload.status) {
    case 'preparing':
      return (
        <View testID={TEST_IDS.row}>
          <UploadProgress value={upload.fraction} max={1} text={uploadSentence(upload, t)} />
        </View>
      );
    case 'uploading':
      return (
        <View testID={TEST_IDS.row}>
          <UploadProgress
            value={upload.sentBytes}
            max={upload.totalBytes}
            text={uploadSentence(upload, t)}
          />
        </View>
      );
    case 'failed':
      return <UploadFailed upload={upload} t={t} />;
    default:
      return assertNever(upload);
  }
}
