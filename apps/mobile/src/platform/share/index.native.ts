import { newId } from '@citizenrun/shared';
import { Platform, Share } from 'react-native';

import type { PreparedShare, ShareModule, ShareOutcome } from './types';

// PM-share on iOS and Android: a link through the system share sheet (D-184). An office request
// prepares as a link until PM-share-image downloads its image (D-541).

function prepare(request: PreparedShare['request']): Promise<PreparedShare> {
  return Promise.resolve({ id: newId(), request, hasImage: false });
}

async function shareLink(prepared: PreparedShare): Promise<ShareOutcome> {
  const { url, title } = prepared.request;
  try {
    const result =
      Platform.OS === 'ios'
        ? await Share.share({ url })
        : await Share.share({ message: url, title });
    // A share the system cannot report is counted as shared (PC6C-26).
    return result.action === Share.dismissedAction ? 'cancelled' : 'shared';
  } catch {
    return 'failed';
  }
}

export const share: ShareModule = {
  nativeSheetSupported: true,
  // The system sheet has its own Copy.
  copySupported: false,
  prepare,
  shareLink,
  copyLink: () => Promise.resolve('unsupported'),
  // A link holds no file.
  release: () => undefined,
};

export type * from './types';
