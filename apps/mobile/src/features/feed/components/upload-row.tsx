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
  edit: 'feed.upload-edit',
  discard: 'feed.upload-discard',
} as const;

const FAILED: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x3, gap: space.x2 };
const WAYS_OUT: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const SENDING_WAY_OUT: ViewStyle = { flexDirection: 'row', paddingBottom: space.x2 };

type Upload = NonNullable<PostUploadViewModel>;

/** What is being done to the post on its way. */
export function uploadSentence(
  upload: Exclude<Upload, { status: 'failed' }>,
  t: TFunction,
): string {
  switch (upload.status) {
    case 'preparing':
      return t('common:device.upload.preparingVideo');
    case 'uploading':
      return t('post:upload.progress', { current: upload.current, total: upload.total });
    case 'finishing':
      return t('post:upload.finishing');
    default:
      return assertNever(upload);
  }
}

function DiscardButton({ onPress, t }: { onPress: () => void; t: TFunction }): JSX.Element {
  return (
    <Button
      variant="quiet"
      size="sm"
      label={t('post:upload.discard')}
      onPress={onPress}
      testID={TEST_IDS.discard}
    />
  );
}

/** The post on its way: how far it has come, and the way out, which a slow connection may need. */
function UploadGoing({
  upload,
  value,
  max,
  t,
}: {
  upload: Exclude<Upload, { status: 'failed' }>;
  value: number;
  max: number;
  t: TFunction;
}): JSX.Element {
  const { gutter } = useBreakpoint();
  return (
    <View testID={TEST_IDS.row}>
      <UploadProgress value={value} max={max} text={uploadSentence(upload, t)} />
      {/* The button's words stand under the sentence: its own side goes into the gutter. */}
      <View style={[SENDING_WAY_OUT, { paddingLeft: gutter - space.x2, paddingRight: gutter }]}>
        <DiscardButton onPress={upload.onDiscard} t={t} />
      </View>
    </View>
  );
}

/**
 * The post that was not sent: why, a way to send it again or to change it where one can succeed,
 * and a way out.
 */
function UploadFailed({
  upload,
  t,
}: {
  upload: Extract<Upload, { status: 'failed' }>;
  t: TFunction;
}): JSX.Element {
  const layout = useBreakpoint();
  const { onRetry, onEdit } = upload;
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
      <View style={WAYS_OUT}>
        {onEdit === null ? null : (
          <Button
            variant="secondary"
            size="sm"
            label={t('post:upload.edit')}
            onPress={onEdit}
            testID={TEST_IDS.edit}
          />
        )}
        <DiscardButton onPress={upload.onDiscard} t={t} />
      </View>
    </View>
  );
}

/**
 * The post that is being sent, at the top of Home: how far its video has been prepared, how many
 * of its files have gone, that the server is finishing it, or why it was not sent. It covers nothing, so Home stays in use. With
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
      return <UploadGoing upload={upload} value={upload.fraction} max={1} t={t} />;
    case 'uploading':
      return <UploadGoing upload={upload} value={upload.sentBytes} max={upload.totalBytes} t={t} />;
    case 'finishing':
      return <UploadGoing upload={upload} value={1} max={1} t={t} />;
    case 'failed':
      return <UploadFailed upload={upload} t={t} />;
    default:
      return assertNever(upload);
  }
}
