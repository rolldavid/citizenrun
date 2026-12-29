import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { video } from '@/platform/video';
import { AttachmentPreview } from '@/ui/components/attachment-preview';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { Progress } from '@/ui/components/progress';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { ChatAttachmentKind, ChosenAttachment } from '../view-models/thread.types';

import { fileSizeText } from './file-size';
import { useInboxT } from './inbox-t';
import { clipLength, fileWord, kindWord, problemText } from './present-attachment';

const CARD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  borderWidth: rule.hairline,
  borderRadius: radius.control,
  padding: space.x3,
  marginBottom: space.x2,
};
const WORDS: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 2 * size.target, minWidth: 0 };
// A sentence that says why takes a line of its own, so the button goes under it on a phone.
const REASON: ViewStyle = { ...WORDS, flexBasis: 4 * size.target };
const SIGN: ViewStyle = {
  width: size.attachmentPreview,
  height: size.attachmentPreview,
  borderRadius: radius.tile,
  alignItems: 'center',
  justifyContent: 'center',
};
// Beside the words where there is room, and under them where there is not.
const NEWS: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
const PROGRESS: ViewStyle = { marginTop: space.x1 };

const SIGNS: Readonly<Record<ChatAttachmentKind, IconName>> = {
  file: 'doc',
  photo: 'image',
  video: 'play',
};
const PER_CENT = 100;
const BETWEEN = ' · ';

/** The name of the button that takes an attachment off, or stops it while it is on its way. */
function removeWord({ kind, status }: ChosenAttachment, t: TFunction): string {
  if (status === 'preparing' || status === 'uploading' || status === 'waiting') {
    return t('messages:attachment.stop');
  }
  switch (kind) {
    case 'file':
      return t('messages:attachment.removeFile');
    case 'photo':
      return t('messages:attachment.remove');
    case 'video':
      return t('messages:attachment.removeVideo');
  }
}

/** The still of a chosen video: its first picture, at rest and without a sound. */
function ChosenVideo({ uri }: { uri: string }): JSX.Element {
  return (
    <video.Surface
      itemId="messages.chosen"
      source={{ uri, cacheKey: null }}
      muted={true}
      playing={false}
      contentFit="cover"
      testID="messages.attachment-video"
    />
  );
}

/** The card over the row a message is written in, with what takes it off at its end. */
function Frame({
  removeLabel,
  onRemove,
  children,
}: {
  removeLabel: string;
  onRemove: () => void;
  children: ReactNode;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, { backgroundColor: theme.color.surface, borderColor: theme.color.ruleSoft }]}
      testID="messages.attachment"
    >
      {children}
      <IconButton
        icon="close"
        label={removeLabel}
        onPress={onRemove}
        testID="messages.attachment-remove"
      />
    </View>
  );
}

/** An office, a post or an account that goes with the message: what it is, and it opens nothing. */
export function SharedCard({
  item,
  onRemove,
}: {
  item: SharedItemCardProps;
  onRemove: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const { leading, title, lines, unavailableText = null } = item;
  return (
    <Frame removeLabel={t('messages:attachment.removeShared')} onRemove={onRemove}>
      {unavailableText === null ? leading : null}
      <View style={NEWS}>
        <View style={WORDS}>
          {unavailableText === null ? (
            <Text role="label" numberOfLines={2}>
              {title}
            </Text>
          ) : null}
          {(unavailableText === null ? lines : [unavailableText]).map((line) => (
            <Text key={line} role="caption" tone="secondary" numberOfLines={2}>
              {line}
            </Text>
          ))}
        </View>
      </View>
    </Frame>
  );
}

/**
 * What is about to be sent, over the row a message is written in: its picture or a sign of what it is,
 * its name or kind, its size, and a way to take it off. While it is made ready and goes up, the size
 * gives its place to how far it has come and the button at the end stops it. What was stopped or did
 * not go up can be tried again; what cannot be sent at all says why and only goes. The arrow of the bar
 * sends it.
 */
export function AttachmentCard({
  attachment,
  onRetry,
  onRemove,
}: {
  attachment: ChosenAttachment;
  onRetry: () => void;
  onRemove: () => void;
}): JSX.Element {
  const theme = useTheme();
  const { t, locale } = useInboxT();
  const { kind, previewUri, name, status, progress, problem } = attachment;
  const word = kindWord(kind, t);
  const size = attachment.size === null ? null : fileSizeText(attachment.size, locale, t);
  const length = kind === 'video' ? clipLength(attachment.durationMs) : null;
  const detail =
    length !== null && size !== null
      ? t('messages:attachment.clip', { length, size })
      : [
          kind === 'file' && attachment.contentType !== null
            ? fileWord(attachment.contentType, t)
            : null,
          length,
          size,
        ]
          .filter((part) => part !== null)
          .join(BETWEEN);
  const share = Math.min(Math.max(progress ?? 0, 0), 1);
  const n = Math.round(share * PER_CENT);

  /** How far it has come, over a bar that keeps the same height in every step. */
  const step = (words: string, label: string): ReactElement => (
    <>
      <Text role="caption" tone="secondary" tabular={true} testID="messages.attachment-status">
        {words}
      </Text>
      <View style={PROGRESS}>
        <Progress kind="amount" value={share} max={1} label={label} />
      </View>
    </>
  );
  const sentence = (words: string, tone: 'danger' | 'secondary'): ReactElement => (
    <Text role="caption" tone={tone} testID="messages.attachment-status">
      {words}
    </Text>
  );
  let line: ReactElement | null;
  switch (status) {
    case 'preparing':
      line = step(
        progress === null
          ? t('messages:attachment.preparing')
          : t('messages:attachment.preparingShare', { n }),
        t('messages:attachment.preparing'),
      );
      break;
    case 'uploading':
      line = step(
        progress === null
          ? t('messages:attachment.uploading')
          : t('messages:attachment.uploadingShare', { n }),
        t('messages:attachment.uploading'),
      );
      break;
    case 'waiting':
      line = sentence(t('messages:attachment.waiting'), 'secondary');
      break;
    case 'stopped':
      line = sentence(t('messages:attachment.stopped'), 'secondary');
      break;
    case 'failed':
    case 'refused':
      line = sentence(problemText(kind, problem, t), 'danger');
      break;
    case 'ready':
      line =
        detail === '' ? null : (
          <Text role="caption" tone="secondary" tabular={true} testID="messages.attachment-size">
            {detail}
          </Text>
        );
  }

  return (
    <Frame removeLabel={removeWord(attachment, t)} onRemove={onRemove}>
      {previewUri === null ? (
        <View style={[SIGN, { backgroundColor: theme.color.tintBlue }]}>
          <Icon name={SIGNS[kind]} tone="onTintBlue" />
        </View>
      ) : (
        <AttachmentPreview
          media={
            kind === 'video'
              ? { kind: 'video', surface: <ChosenVideo uri={previewUri} /> }
              : { kind: 'photo', uri: previewUri }
          }
          testID="messages.attachment-preview"
        />
      )}
      <View style={NEWS}>
        <View style={status === 'failed' ? REASON : WORDS}>
          <Text role="label" numberOfLines={2} testID="messages.attachment-name">
            {name ?? word}
          </Text>
          {line}
        </View>
        {status === 'failed' || status === 'stopped' ? (
          <Button
            variant="secondary"
            size="sm"
            label={t('common:ui.retry')}
            onPress={onRetry}
            testID="messages.attachment-retry"
          />
        ) : null}
      </View>
    </Frame>
  );
}

/** The message that is being answered, over the row the answer is written in. */
export function QuoteCard({
  title,
  text,
  onRemove,
}: {
  title: string;
  text: string;
  onRemove: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  return (
    <Frame removeLabel={t('messages:room.replyEnd')} onRemove={onRemove}>
      <View style={WORDS} testID="messages.replying">
        <Text role="label" numberOfLines={1}>
          {title}
        </Text>
        <Text role="caption" tone="secondary" numberOfLines={1}>
          {text}
        </Text>
      </View>
    </Frame>
  );
}
