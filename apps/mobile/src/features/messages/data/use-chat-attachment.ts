import { useEffect, useState, useSyncExternalStore } from 'react';

import { createAttachmentUpload } from './attachment-upload';
import type { AttachmentNotice, AttachmentUpload, ChosenAttachment } from './attachment-upload';

/**
 * What a person chose to send besides words, for the bar of one chat. It goes with that bar: a chat
 * that closes, or a session that ends, stops the upload and frees its files.
 */
export function useChatAttachment(
  isRoom: boolean,
  onNotice: (notice: AttachmentNotice) => void,
): { chosen: ChosenAttachment | null; attachment: AttachmentUpload } {
  const [attachment] = useState(() => createAttachmentUpload(isRoom));
  useEffect(() => {
    attachment.tell(onNotice);
  }, [attachment, onNotice]);
  useEffect(() => attachment.begin(), [attachment]);
  const chosen = useSyncExternalStore(attachment.subscribe, attachment.get, attachment.get);
  return { chosen, attachment };
}
