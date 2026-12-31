import type { DataExportStatus, ErrorCode } from '@citizenrun/shared';

import type { ReauthViewModel } from '@/features/auth';
import type { OwnExport } from '@/features/sealed';
import type { ViewState } from '@/lib/view-state';

// SCR-settings-export
export type SettingsExportViewModel = ViewState<{
  status: DataExportStatus;
  requesting: boolean;
  downloading: boolean;
  errorCode: ErrorCode | 'generic' | null; // SCR-settings-export
  reauth: ReauthViewModel;
  onRequest: () => void;
  onDownload: () => void;
  /** Private messages are not in the file: only a device can write them down, and none offers it yet. */
  isWithoutPrivate?: boolean;
  /** The private messages, which this device puts into a file of their own; without it nothing is said. */
  own?: OwnExport;
}>;
