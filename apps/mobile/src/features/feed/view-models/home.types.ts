import type { PostUploadViewModel } from '@/features/post';
import type {
  ConfirmDelete,
  Href,
  Notice,
  OfficeEntry,
  Paged,
  PostEntry,
  ShareMenuViewModel,
} from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-home, milestones 2 to 5 (PC6B-20)
export type HomeOfficesData = {
  kind: 'offices';
  scope: 'mine' | 'nation';
  offices: Paged<OfficeEntry>;
  viewerIssueIds: readonly string[];
  setLocationHref: Href;
  onRefresh: () => void;
  upload: PostUploadViewModel; // SCR-home: the upload row under the app bar
  ownPosts: readonly PostEntry[]; // SCR-home: the posts E-POST-01 created in this app session, newest first
  postedSeq: number; // SCR-home: raised by one at each 201 of E-POST-01, for the success haptic
  shareMenu: ShareMenuViewModel; // SCR-home: the menu an own post's Share opens
  confirmDelete: ConfirmDelete; // SCR-home: the delete dialog of an own post
  notice: Notice<'error'>; // SCR-home: shown once per seq as the error toast
  onRetryMedia: (postId: string) => void; // SCR-home: a failed own post's "Try again", as on SCR-p-id
};
export type HomeOfficesViewModel = ViewState<HomeOfficesData>;
