import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo } from 'react-native';

import type { PostUploadViewModel } from '@/features/post';
import { uploadFailureText } from '@/ui/present/upload-failure';
import { useAnnouncer } from '@/ui/use-announcer';

import { uploadSentence } from './upload-row';

const NAMESPACES = ['post', 'common', 'errors'] as const;

/**
 * Tells a screen reader how the post being sent gets on: each file as it starts, and the end. How
 * much of a file has gone is left to the bar, which says it to whoever asks. It is drawn for as
 * long as Home is, since a live region that comes with its words is not read.
 */
export function UploadSaid({
  upload,
  postedSeq,
}: {
  upload: PostUploadViewModel;
  /** Raised each time a post has been sent. */
  postedSeq: number;
}): JSX.Element {
  const { t: typed } = useTranslation(NAMESPACES);
  // The typed t accepts catalog keys only; the presenter passes each key as a plain string.
  const t = typed as unknown as TFunction;
  const { announce, region } = useAnnouncer('feed.upload-said');
  // A post the server is finishing has been sent, and that is what was said last.
  const going =
    upload === null || upload.status === 'failed' || upload.status === 'finishing'
      ? null
      : uploadSentence(upload, t);
  const failure = upload?.status === 'failed' ? uploadFailureText(upload.failure, t) : null;

  const heard = useRef(postedSeq);
  useEffect(() => {
    if (postedSeq > heard.current) announce(t('post:upload.posted'));
    heard.current = postedSeq;
  }, [postedSeq, announce, t]);
  useEffect(() => {
    if (going !== null) announce(going);
  }, [going, announce]);
  useEffect(() => {
    // The web reads the notice itself, which is an alert there; a phone's reader has to be told.
    if (failure !== null) AccessibilityInfo.announceForAccessibility(failure);
  }, [failure]);
  return region;
}
