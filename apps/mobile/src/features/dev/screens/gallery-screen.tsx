import {
  cloneElement,
  isValidElement,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ComponentType, JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { HostInstance, TextInstance, ViewStyle } from 'react-native';

import { video } from '@/platform/video';
import { ActionRow } from '@/ui/components/action-row';
import { AddressField } from '@/ui/components/address-field';
import { AttachmentPreview } from '@/ui/components/attachment-preview';
import { AccountMenu } from '@/ui/components/account-menu';
import { Avatar } from '@/ui/components/avatar';
import { AvatarStack } from '@/ui/components/avatar-stack';
import { Banner } from '@/ui/components/banner';
import { BasisSheet } from '@/ui/components/basis-sheet';
import { BigNumber } from '@/ui/components/big-number';
import { Button } from '@/ui/components/button';
import { CalendarList } from '@/ui/components/calendar-list';
import { CardShell } from '@/ui/components/card-shell';
import { Checkbox } from '@/ui/components/checkbox';
import { ChecklistStep } from '@/ui/components/checklist-step';
import { Chip } from '@/ui/components/chip';
import { ChipRow } from '@/ui/components/chip-row';
import { CodeField } from '@/ui/components/code-field';
import { CommentRow } from '@/ui/components/comment-row';
import { ConfidenceBadge } from '@/ui/components/confidence-badge';
import { ConversationRow } from '@/ui/components/conversation-row';
import { CommitteeFacts } from '@/ui/components/committee-facts';
import { CommitteeHeader } from '@/ui/components/committee-header';
import { CommitteeTotals } from '@/ui/components/committee-totals';
import { CountBadge } from '@/ui/components/count-badge';
import { DeadlineBlock } from '@/ui/components/deadline-block';
import { DeadlineCard } from '@/ui/components/deadline-card';
import { DeadlineLedger } from '@/ui/components/deadline-ledger';
import { DeadlineLine } from '@/ui/components/deadline-line';
import { DeadlineRing } from '@/ui/components/deadline-ring';
import { DealLine } from '@/ui/components/deal-line';
import { Dialog } from '@/ui/components/dialog';
import { ElectionOfficeRow } from '@/ui/components/election-office-row';
import { EligibilityRow } from '@/ui/components/eligibility-row';
import { DropZone } from '@/ui/components/drop-zone';
import { EmptyChair } from '@/ui/components/empty-chair';
import { EmptyState } from '@/ui/components/empty-state';
import { FactRow } from '@/ui/components/fact-row';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { FamilyLines } from '@/ui/components/family-lines';
import { FieldProofSheet } from '@/ui/components/field-proof-sheet';
import type { FieldProofSheetProps } from '@/ui/components/field-proof-sheet';
import { FeaturedCard } from '@/ui/components/featured-card';
import { FeedEnd } from '@/ui/components/feed-end';
import { FeedRule } from '@/ui/components/feed-rule';
import { FilingCard } from '@/ui/components/filing-card';
import { FilingTimeline } from '@/ui/components/filing-timeline';
import { FilterSheet } from '@/ui/components/filter-sheet';
import { Flag } from '@/ui/components/flag';
import { FollowButton } from '@/ui/components/follow-button';
import { GetAppBar } from '@/ui/components/get-app-bar';
import { GetAppCard } from '@/ui/components/get-app-card';
import { Nudge } from '@/ui/components/nudge';
import type { QrCodeProps } from '@/ui/components/qr-code';
import { QrPopover } from '@/ui/components/qr-popover';
import { StoreBadges } from '@/ui/components/store-badges';
import { NewPostsPill } from '@/ui/components/new-posts-pill';
import { useGestureParts } from '@/ui/components/gesture-parts-loader';
import { FormField } from '@/ui/components/form-field';
import { FundingFooter } from '@/ui/components/funding-footer';
import { FundingPeriod } from '@/ui/components/funding-period';
import { FundingPointer } from '@/ui/components/funding-pointer';
import { FundingSection } from '@/ui/components/funding-section';
import { GradientSurface } from '@/ui/components/gradient-surface';
import { GroupCard } from '@/ui/components/group-card';
import { HandleField } from '@/ui/components/handle-field';
import { HeldMedia } from '@/ui/components/held-media';
import { Hero } from '@/ui/components/hero';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { IssueChip } from '@/ui/components/issue-chip';
import { IssueGrid } from '@/ui/components/issue-grid';
import { IssueTile } from '@/ui/components/issue-tile';
import { LeanBar } from '@/ui/components/lean-bar';
import { LabelChangeRow } from '@/ui/components/label-change-row';
import { LargerBills } from '@/ui/components/larger-bills';
import { LazyComposer, LazyCropper } from '@/ui/components/lazy-media-input';
import { Link } from '@/ui/components/link';
import { List } from '@/ui/components/list';
import { ListRow } from '@/ui/components/list-row';
import { MediaCarousel } from '@/ui/components/media-carousel';
import { MediaGrid } from '@/ui/components/media-grid';
import { MediaStrip } from '@/ui/components/media-strip';
import { Menu } from '@/ui/components/menu';
import { MessageBubble, ThreadStamp } from '@/ui/components/message-bubble';
import { MethodSection } from '@/ui/components/method-section';
import { MethodTable } from '@/ui/components/method-table';
import { Meter } from '@/ui/components/meter';
import { MeterInputs } from '@/ui/components/meter-inputs';
import { MoneyGroupHeading } from '@/ui/components/money-group-heading';
import { CampaignMoney } from '@/ui/components/campaign-money';
import { CampaignTotals } from '@/ui/components/campaign-totals';
import { GiftFigures } from '@/ui/components/gift-figures';
import { MoneyHistory } from '@/ui/components/money-history';
import { OutsideTotals } from '@/ui/components/outside-totals';
import { RaceMoney } from '@/ui/components/race-money';
import { SeatMoney } from '@/ui/components/seat-money';
import { RaceOutside } from '@/ui/components/race-outside';
import { TrackRecord } from '@/ui/components/track-record';
import { MoneyRow } from '@/ui/components/money-row';
import { MoneyRowDetail } from '@/ui/components/money-row-detail';
import { Notice } from '@/ui/components/notice';
import { NotificationRow } from '@/ui/components/notification-row';
import { OfficeCard } from '@/ui/components/office-card';
import { OfficeRow } from '@/ui/components/office-row';
import { OfficeTile } from '@/ui/components/office-tile';
import { OwnWords } from '@/ui/components/own-words';
import { PartyTallies } from '@/ui/components/party-tallies';
import { PendingActionRow } from '@/ui/components/pending-action-row';
import { PersonRow } from '@/ui/components/person-row';
import { QuietRow } from '@/ui/components/quiet-row';
import { PetitionTracker } from '@/ui/components/petition-tracker';
import { PhotoCredit } from '@/ui/components/photo-credit';
import { Pill } from '@/ui/components/pill';
import { Popover } from '@/ui/components/popover';
import { PositionSummary } from '@/ui/components/position-summary';
import type { PositionSummaryProps } from '@/ui/components/position-summary';
import { PostCard } from '@/ui/components/post-card';
import { PostStateBlock } from '@/ui/components/post-state-block';
import type { PostStateBlockProps } from '@/ui/components/post-state-block';
import { InteractionPreview, Pressable } from '@/ui/components/pressable';
import { CandidateHeader } from '@/ui/components/candidate-header';
import { LeavePopover } from '@/ui/components/leave-popover';
import type { LeavePopoverProps } from '@/ui/components/leave-popover';
import { MapCard } from '@/ui/components/map-card';
import { ProfileHeader } from '@/ui/components/profile-header';
import { Progress } from '@/ui/components/progress';
import { PromptCard } from '@/ui/components/prompt-card';
import { ProgressCard } from '@/ui/components/progress-card';
import { ProgressRing } from '@/ui/components/progress-ring';
import { Prose } from '@/ui/components/prose';
import { Radio } from '@/ui/components/radio';
import { RadioGroup } from '@/ui/components/radio-group';
import { ReceiptLinks } from '@/ui/components/receipt-links';
import { RecordReportSheet } from '@/ui/components/record-report-sheet';
import { RecordSection } from '@/ui/components/record-section';
import { RecordSummary } from '@/ui/components/record-summary';
import { RecordTopic } from '@/ui/components/record-topic';
import { RecordCoverage } from '@/ui/components/record-coverage';
import { RecordFooters } from '@/ui/components/record-footers';
import { RecordPointer } from '@/ui/components/record-pointer';
import { CompositionLine } from '@/ui/components/composition-line';
import { PageDots } from '@/ui/components/page-dots';
import { TopicMoneyLine } from '@/ui/components/topic-money-line';
import { ReplyEditor } from '@/ui/components/reply-editor';
import { ReplyBlock } from '@/ui/components/reply-block';
import { RepostHeader } from '@/ui/components/repost-header';
import { ReportSheet } from '@/ui/components/report-sheet';
import { Rule } from '@/ui/components/rule';
import { Screen } from '@/ui/components/screen';
import { SearchField } from '@/ui/components/search-field';
import { SectionHeader } from '@/ui/components/section-header';
import { SuggestedFollows } from '@/ui/components/suggested-follows';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Select } from '@/ui/components/select';
import { SharedItemCard } from '@/ui/components/shared-item-card';
import { Sheet } from '@/ui/components/sheet';
import { RunCelebration } from '@/ui/components/run-celebration';
import type { RunCelebrationProps } from '@/ui/components/run-celebration';
import { RunQuestion } from '@/ui/components/run-question';
import type { RunQuestionProps } from '@/ui/components/run-question';
import { SignUpPrompt } from '@/ui/components/sign-up-prompt';
import type { SignUpPromptProps } from '@/ui/components/sign-up-prompt';
import { Skeleton } from '@/ui/components/skeleton';
import { Slider } from '@/ui/components/slider';
import { SourceLink } from '@/ui/components/source-link';
import { SpotlightCarousel } from '@/ui/components/spotlight-carousel';
import { SourcesSheet } from '@/ui/components/sources-sheet';
import { StatRow } from '@/ui/components/stat-row';
import { StickyFooter } from '@/ui/components/sticky-footer';
import { SwipeRow } from '@/ui/components/swipe-row';
import { Switch } from '@/ui/components/switch';
import { SystemScreen } from '@/ui/components/system-screen';
import { Table } from '@/ui/components/table';
import { Tabs } from '@/ui/components/tabs';
import { Tag } from '@/ui/components/tag';
import { TagPicker } from '@/ui/components/tag-picker';
import { Text } from '@/ui/components/text';
import { TextField } from '@/ui/components/text-field';
import { showToast, ToastOutlet } from '@/ui/components/toast';
import { Tooltip } from '@/ui/components/tooltip';
import { UnderReview } from '@/ui/components/under-review';
import { UploadProgress } from '@/ui/components/upload-progress';
import { VideoPlayer } from '@/ui/components/video-player';
import { VoteRow } from '@/ui/components/vote-row';
import { VoteRowDetail } from '@/ui/components/vote-row-detail';
import { WinPath } from '@/ui/components/win-path';
import type { WinPathProps } from '@/ui/components/win-path';
import { Wordmark } from '@/ui/components/wordmark';
import { useElevation } from '@/ui/elevation';
import { CompactShell } from '@/ui/shells/compact-shell';
import { ExpandedShell } from '@/ui/shells/expanded-shell';
import { MediumShell } from '@/ui/shells/medium-shell';
import { Rail } from '@/ui/shells/rail';
import { RightColumn } from '@/ui/shells/right-column';
import { TabBar } from '@/ui/shells/tab-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import type {
  ActionRowProps,
  AddressFieldProps,
  BasisSheetProps,
  CardShellProps,
  CheckboxProps,
  ChipProps,
  ChipRowProps,
  CodeFieldProps,
  ComposerProps,
  CropperProps,
  DeadlineCardProps,
  DialogProps,
  ElevationStep,
  FactTileProps,
  FilingCardProps,
  FilterSheetProps,
  FollowButtonProps,
  GetAppBarProps,
  GradientSurfaceProps,
  HandleFieldProps,
  HeldMediaProps,
  InteractionPreviewState,
  IssueChipProps,
  IssueGridProps,
  IssueTileProps,
  ListProps,
  MapSheetProps,
  MediaCarouselProps,
  MediaGridProps,
  MenuProps,
  MessageBubbleProps,
  MoneyRowDetailProps,
  MoneyRowProps,
  NamedShadow,
  NudgeProps,
  OfficeCardProps,
  PopoverProps,
  PostCardProps,
  PromptCardProps,
  PullToRefreshProps,
  QrPopoverProps,
  RadioGroupProps,
  ReplyEditorProps,
  RadioProps,
  RecordReportSheetProps,
  ReportSheetProps,
  RightColumnProps,
  SearchFieldProps,
  SegmentedControlProps,
  SharedItemCardProps,
  SelectProps,
  SheetProps,
  SourcesSheetProps,
  SpotlightCarouselProps,
  TableProps,
  StickyFooterProps,
  SuggestedFollowsProps,
  SwitchProps,
  TabsProps,
  TagPickerProps,
  TextFieldProps,
  ThreadStampProps,
  VideoPlayerProps,
  VoteRowDetailProps,
  VoteRowProps,
} from '@/ui';
import * as actionRowFixtures from '@/ui/components/action-row.fixtures';
import * as addressFieldFixtures from '@/ui/components/address-field.fixtures';
import * as attachmentPreviewFixtures from '@/ui/components/attachment-preview.fixtures';
import * as avatarStackFixtures from '@/ui/components/avatar-stack.fixtures';
import * as accountMenuFixtures from '@/ui/components/account-menu.fixtures';
import * as avatarFixtures from '@/ui/components/avatar.fixtures';
import * as bannerFixtures from '@/ui/components/banner.fixtures';
import * as basisSheetFixtures from '@/ui/components/basis-sheet.fixtures';
import * as bigNumberFixtures from '@/ui/components/big-number.fixtures';
import * as buttonFixtures from '@/ui/components/button.fixtures';
import * as calendarListFixtures from '@/ui/components/calendar-list.fixtures';
import * as cardShellFixtures from '@/ui/components/card-shell.fixtures';
import * as checkboxFixtures from '@/ui/components/checkbox.fixtures';
import * as checklistStepFixtures from '@/ui/components/checklist-step.fixtures';
import * as chipRowFixtures from '@/ui/components/chip-row.fixtures';
import * as chipFixtures from '@/ui/components/chip.fixtures';
import * as codeFieldFixtures from '@/ui/components/code-field.fixtures';
import * as commentRowFixtures from '@/ui/components/comment-row.fixtures';
import * as composerFixtures from '@/ui/components/composer.fixtures';
import * as cropperFixtures from '@/ui/components/cropper.fixtures';
import * as confidenceBadgeFixtures from '@/ui/components/confidence-badge.fixtures';
import * as conversationRowFixtures from '@/ui/components/conversation-row.fixtures';
import * as committeeFactsFixtures from '@/ui/components/committee-facts.fixtures';
import * as committeeHeaderFixtures from '@/ui/components/committee-header.fixtures';
import * as committeeTotalsFixtures from '@/ui/components/committee-totals.fixtures';
import * as countBadgeFixtures from '@/ui/components/count-badge.fixtures';
import * as deadlineBlockFixtures from '@/ui/components/deadline-block.fixtures';
import * as deadlineCardFixtures from '@/ui/components/deadline-card.fixtures';
import * as deadlineLedgerFixtures from '@/ui/components/deadline-ledger.fixtures';
import * as deadlineLineFixtures from '@/ui/components/deadline-line.fixtures';
import * as deadlineRingFixtures from '@/ui/components/deadline-ring.fixtures';
import * as dealLineFixtures from '@/ui/components/deal-line.fixtures';
import * as dialogFixtures from '@/ui/components/dialog.fixtures';
import * as electionOfficeRowFixtures from '@/ui/components/election-office-row.fixtures';
import * as eligibilityRowFixtures from '@/ui/components/eligibility-row.fixtures';
import * as dropZoneFixtures from '@/ui/components/drop-zone.fixtures';
import * as emptyChairFixtures from '@/ui/components/empty-chair.fixtures';
import * as emptyStateFixtures from '@/ui/components/empty-state.fixtures';
import * as factRowFixtures from '@/ui/components/fact-row.fixtures';
import * as factTileFixtures from '@/ui/components/fact-tile.fixtures';
import * as familyLinesFixtures from '@/ui/components/family-lines.fixtures';
import * as featuredCardFixtures from '@/ui/components/featured-card.fixtures';
import * as feedEndFixtures from '@/ui/components/feed-end.fixtures';
import * as feedRuleFixtures from '@/ui/components/feed-rule.fixtures';
import * as fieldProofSheetFixtures from '@/ui/components/field-proof-sheet.fixtures';
import * as filingCardFixtures from '@/ui/components/filing-card.fixtures';
import * as filingTimelineFixtures from '@/ui/components/filing-timeline.fixtures';
import * as filterSheetFixtures from '@/ui/components/filter-sheet.fixtures';
import * as flagFixtures from '@/ui/components/flag.fixtures';
import * as followButtonFixtures from '@/ui/components/follow-button.fixtures';
import * as getAppBarFixtures from '@/ui/components/get-app-bar.fixtures';
import * as getAppCardFixtures from '@/ui/components/get-app-card.fixtures';
import * as nudgeFixtures from '@/ui/components/nudge.fixtures';
import * as qrCodeFixtures from '@/ui/components/qr-code.fixtures';
import * as qrPopoverFixtures from '@/ui/components/qr-popover.fixtures';
import * as storeBadgesFixtures from '@/ui/components/store-badges.fixtures';
import * as newPostsPillFixtures from '@/ui/components/new-posts-pill.fixtures';
import * as formFieldFixtures from '@/ui/components/form-field.fixtures';
import * as fundingFooterFixtures from '@/ui/components/funding-footer.fixtures';
import * as fundingPeriodFixtures from '@/ui/components/funding-period.fixtures';
import * as fundingPointerFixtures from '@/ui/components/funding-pointer.fixtures';
import * as fundingSectionFixtures from '@/ui/components/funding-section.fixtures';
import * as gradientSurfaceFixtures from '@/ui/components/gradient-surface.fixtures';
import * as groupCardFixtures from '@/ui/components/group-card.fixtures';
import * as handleFieldFixtures from '@/ui/components/handle-field.fixtures';
import * as heldMediaFixtures from '@/ui/components/held-media.fixtures';
import * as heroFixtures from '@/ui/components/hero.fixtures';
import * as iconButtonFixtures from '@/ui/components/icon-button.fixtures';
import * as iconFixtures from '@/ui/components/icon.fixtures';
import * as issueChipFixtures from '@/ui/components/issue-chip.fixtures';
import * as issueGridFixtures from '@/ui/components/issue-grid.fixtures';
import * as issueTileFixtures from '@/ui/components/issue-tile.fixtures';
import * as leanBarFixtures from '@/ui/components/lean-bar.fixtures';
import * as labelChangeRowFixtures from '@/ui/components/label-change-row.fixtures';
import * as largerBillsFixtures from '@/ui/components/larger-bills.fixtures';
import * as linkFixtures from '@/ui/components/link.fixtures';
import * as listRowFixtures from '@/ui/components/list-row.fixtures';
import * as listFixtures from '@/ui/components/list.fixtures';
import * as meterInputsFixtures from '@/ui/components/meter-inputs.fixtures';
import * as methodSectionFixtures from '@/ui/components/method-section.fixtures';
import * as methodTableFixtures from '@/ui/components/method-table.fixtures';
import * as meterFixtures from '@/ui/components/meter.fixtures';
import * as mapSheetFixtures from '@/ui/components/map-sheet.fixtures';
import * as mediaCarouselFixtures from '@/ui/components/media-carousel.fixtures';
import * as mediaGridFixtures from '@/ui/components/media-grid.fixtures';
import * as mediaStripFixtures from '@/ui/components/media-strip.fixtures';
import * as menuFixtures from '@/ui/components/menu.fixtures';
import * as messageBubbleFixtures from '@/ui/components/message-bubble.fixtures';
import * as moneyGroupHeadingFixtures from '@/ui/components/money-group-heading.fixtures';
import * as moneyRowDetailFixtures from '@/ui/components/money-row-detail.fixtures';
import * as campaignMoneyFixtures from '@/ui/components/campaign-money.fixtures';
import * as campaignTotalsFixtures from '@/ui/components/campaign-totals.fixtures';
import * as giftFiguresFixtures from '@/ui/components/gift-figures.fixtures';
import * as moneyHistoryFixtures from '@/ui/components/money-history.fixtures';
import * as outsideTotalsFixtures from '@/ui/components/outside-totals.fixtures';
import * as raceMoneyFixtures from '@/ui/components/race-money.fixtures';
import * as seatMoneyFixtures from '@/ui/components/seat-money.fixtures';
import * as raceOutsideFixtures from '@/ui/components/race-outside.fixtures';
import * as trackRecordFixtures from '@/ui/components/track-record.fixtures';
import * as moneyRowFixtures from '@/ui/components/money-row.fixtures';
import * as noticeFixtures from '@/ui/components/notice.fixtures';
import * as notificationRowFixtures from '@/ui/components/notification-row.fixtures';
import * as officeCardFixtures from '@/ui/components/office-card.fixtures';
import * as officeRowFixtures from '@/ui/components/office-row.fixtures';
import * as officeTileFixtures from '@/ui/components/office-tile.fixtures';
import * as ownWordsFixtures from '@/ui/components/own-words.fixtures';
import * as partyTalliesFixtures from '@/ui/components/party-tallies.fixtures';
import * as pendingActionRowFixtures from '@/ui/components/pending-action-row.fixtures';
import * as personRowFixtures from '@/ui/components/person-row.fixtures';
import * as quietRowFixtures from '@/ui/components/quiet-row.fixtures';
import * as petitionTrackerFixtures from '@/ui/components/petition-tracker.fixtures';
import * as photoCreditFixtures from '@/ui/components/photo-credit.fixtures';
import * as pillFixtures from '@/ui/components/pill.fixtures';
import * as popoverFixtures from '@/ui/components/popover.fixtures';
import * as positionSummaryFixtures from '@/ui/components/position-summary.fixtures';
import * as postCardFixtures from '@/ui/components/post-card.fixtures';
import * as postStateBlockFixtures from '@/ui/components/post-state-block.fixtures';
import * as pressableFixtures from '@/ui/components/pressable.fixtures';
import * as candidateHeaderFixtures from '@/ui/components/candidate-header.fixtures';
import * as leavePopoverFixtures from '@/ui/components/leave-popover.fixtures';
import * as mapCardFixtures from '@/ui/components/map-card.fixtures';
import * as profileHeaderFixtures from '@/ui/components/profile-header.fixtures';
import * as progressFixtures from '@/ui/components/progress.fixtures';
import * as promptCardFixtures from '@/ui/components/prompt-card.fixtures';
import * as progressCardFixtures from '@/ui/components/progress-card.fixtures';
import * as progressRingFixtures from '@/ui/components/progress-ring.fixtures';
import * as proseFixtures from '@/ui/components/prose.fixtures';
import * as pullToRefreshFixtures from '@/ui/components/pull-to-refresh.fixtures';
import * as radioGroupFixtures from '@/ui/components/radio-group.fixtures';
import * as radioFixtures from '@/ui/components/radio.fixtures';
import * as receiptLinksFixtures from '@/ui/components/receipt-links.fixtures';
import * as recordReportSheetFixtures from '@/ui/components/record-report-sheet.fixtures';
import * as recordSectionFixtures from '@/ui/components/record-section.fixtures';
import * as recordSummaryFixtures from '@/ui/components/record-summary.fixtures';
import * as recordTopicFixtures from '@/ui/components/record-topic.fixtures';
import * as recordCoverageFixtures from '@/ui/components/record-coverage.fixtures';
import * as recordFootersFixtures from '@/ui/components/record-footers.fixtures';
import * as recordPointerFixtures from '@/ui/components/record-pointer.fixtures';
import * as compositionLineFixtures from '@/ui/components/composition-line.fixtures';
import * as pageDotsFixtures from '@/ui/components/page-dots.fixtures';
import * as topicMoneyLineFixtures from '@/ui/components/topic-money-line.fixtures';
import * as replyEditorFixtures from '@/ui/components/reply-editor.fixtures';
import * as replyBlockFixtures from '@/ui/components/reply-block.fixtures';
import * as repostHeaderFixtures from '@/ui/components/repost-header.fixtures';
import * as suggestedFollowsFixtures from '@/ui/components/suggested-follows.fixtures';
import * as reportSheetFixtures from '@/ui/components/report-sheet.fixtures';
import * as ruleFixtures from '@/ui/components/rule.fixtures';
import * as screenFixtures from '@/ui/components/screen.fixtures';
import * as searchFieldFixtures from '@/ui/components/search-field.fixtures';
import * as sectionHeaderFixtures from '@/ui/components/section-header.fixtures';
import * as segmentedControlFixtures from '@/ui/components/segmented-control.fixtures';
import * as selectFixtures from '@/ui/components/select.fixtures';
import * as sharedItemCardFixtures from '@/ui/components/shared-item-card.fixtures';
import * as sheetFixtures from '@/ui/components/sheet.fixtures';
import * as runCelebrationFixtures from '@/ui/components/run-celebration.fixtures';
import * as runQuestionFixtures from '@/ui/components/run-question.fixtures';
import * as signUpPromptFixtures from '@/ui/components/sign-up-prompt.fixtures';
import * as skeletonFixtures from '@/ui/components/skeleton.fixtures';
import * as sliderFixtures from '@/ui/components/slider.fixtures';
import * as sourceLinkFixtures from '@/ui/components/source-link.fixtures';
import * as spotlightCarouselFixtures from '@/ui/components/spotlight-carousel.fixtures';
import * as sourcesSheetFixtures from '@/ui/components/sources-sheet.fixtures';
import * as statRowFixtures from '@/ui/components/stat-row.fixtures';
import * as stickyFooterFixtures from '@/ui/components/sticky-footer.fixtures';
import * as swipeRowFixtures from '@/ui/components/swipe-row.fixtures';
import * as switchFixtures from '@/ui/components/switch.fixtures';
import * as systemScreenFixtures from '@/ui/components/system-screen.fixtures';
import * as tableFixtures from '@/ui/components/table.fixtures';
import * as tabsFixtures from '@/ui/components/tabs.fixtures';
import * as tagPickerFixtures from '@/ui/components/tag-picker.fixtures';
import * as tagFixtures from '@/ui/components/tag.fixtures';
import * as textFieldFixtures from '@/ui/components/text-field.fixtures';
import * as textFixtures from '@/ui/components/text.fixtures';
import * as toastFixtures from '@/ui/components/toast.fixtures';
import * as tooltipFixtures from '@/ui/components/tooltip.fixtures';
import * as underReviewFixtures from '@/ui/components/under-review.fixtures';
import * as uploadProgressFixtures from '@/ui/components/upload-progress.fixtures';
import * as videoPlayerFixtures from '@/ui/components/video-player.fixtures';
import * as voteRowDetailFixtures from '@/ui/components/vote-row-detail.fixtures';
import * as voteRowFixtures from '@/ui/components/vote-row.fixtures';
import { ZipField } from '@/ui/components/zip-field';
import * as zipFieldFixtures from '@/ui/components/zip-field.fixtures';
import * as winPathFixtures from '@/ui/components/win-path.fixtures';
import * as wordmarkFixtures from '@/ui/components/wordmark.fixtures';
import { motion, ReducedMotionOverride } from '@/ui/motion';
import { AppBar, AppBarInset } from '@/ui/shells/app-bar';
import * as appBarFixtures from '@/ui/shells/app-bar.fixtures';
import * as appShellFixtures from '@/ui/shells/app-shell.fixtures';
import * as railFixtures from '@/ui/shells/rail.fixtures';
import * as rightColumnFixtures from '@/ui/shells/right-column.fixtures';
import * as tabBarFixtures from '@/ui/shells/tab-bar.fixtures';
import { VisitorBar } from '@/ui/shells/visitor-bar';
import * as visitorBarFixtures from '@/ui/shells/visitor-bar.fixtures';
import { ThemeProvider, useTheme } from '@/ui/theme';
import type { ThemeChoice } from '@/ui/theme';
import { elevation, gutter, radius, rule, size, space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

export type GalleryScreenProps = {
  /** The theme the gallery opens in. */
  initialTheme: ThemeChoice;
  /** The text scale the gallery opens at. */
  initialTextScale: 1 | 1.3;
  /** Reduced motion forced on (true) or off (false); null follows the system. */
  initialReducedMotion: boolean | null;
  /** The kebab name of the one component to draw; null draws every component. */
  only: string | null;
};

type TextScale = GalleryScreenProps['initialTextScale'];

/** What a component's fixtures file exports. */
type Fixtures<P> = {
  STATES: Readonly<Record<string, P>>;
  PREVIEW: Readonly<Partial<Record<string, InteractionPreviewState>>>;
  GROUND: Readonly<Partial<Record<string, ColorToken>>>;
};

type GallerySection = {
  /** The component's id: the section's heading. */
  id: string;
  /** The component's kebab name: the value `only` takes, and a part of each cell's testID. */
  slug: string;
  /** 'full': as wide as the gallery's content column. */
  cell: 'wide' | 'narrow' | 'full';
  /** The state names, in the order of the fixtures. */
  states: readonly string[];
  preview: Readonly<Partial<Record<string, InteractionPreviewState>>>;
  ground: Readonly<Partial<Record<string, ColorToken>>>;
  /** The height of the frame a state is drawn in, for a specimen that fills its parent; null draws it at its own height. */
  frame: (state: string) => number | null;
  /** The component drawn with one state's props. */
  render: (state: string) => ReactNode;
  /** A specimen that holds its own state, drawn under the cells and counted in none of them. */
  live?: { label: string; testID: string; render: () => ReactNode };
};

/** One section of the gallery. Every specimen is checked against its component's props. */
function section<P extends object>(
  id: string,
  slug: string,
  cell: GallerySection['cell'],
  Component: ComponentType<P>,
  fixtures: Fixtures<P>,
  frame: GallerySection['frame'] = () => null,
): GallerySection {
  return {
    id,
    slug,
    cell,
    states: Object.keys(fixtures.STATES),
    preview: fixtures.PREVIEW,
    ground: fixtures.GROUND,
    frame,
    render: (state) => {
      const props = fixtures.STATES[state];
      return props === undefined ? null : <Component {...props} />;
    },
  };
}

/** The height of the frame a shell, a screen or a system screen is drawn in. */
const SHELL_FRAME = size.listRowMin * 8;
/** The height of the frame a list is drawn in: a list fills a parent that has a height. */
const LIST_FRAME = size.listRowMin * 6;
/** The height of the frame a drop zone is drawn in: it fills the block a screen gives it. */
const DROP_FRAME = size.listRowMin * 8;
/** The height of the frame a labeled rail is drawn in, so its foot sits at the bottom. */
const RAIL_FRAME = size.listRowMin * 10;
/**
 * The height of the frame a full screen's longest text is drawn in: near enough the window of the
 * smallest phone (360 by 740), the least room that text will really have.
 */
const WINDOW_FRAME = size.listRowMin * 13;

/** The three layouts C-AppShell chooses between, each drawn whatever the window's width. */
const SHELL_LAYOUTS = [
  { name: 'compact', Shell: CompactShell },
  { name: 'medium', Shell: MediumShell },
  { name: 'expanded', Shell: ExpandedShell },
] as const;

/** The name of a shell state drawn through one layout: `signedOut` at compact is `compactSignedOut`. */
function shellStateName(layout: string, state: string): string {
  return `${layout}${state.charAt(0).toUpperCase()}${state.slice(1)}`;
}

/** The shells: every state of C-AppShell through each of the three layouts, around a placeholder. */
function shellsSection(): GallerySection {
  const specimens = new Map<string, () => ReactNode>();
  for (const { name, Shell } of SHELL_LAYOUTS) {
    for (const [state, props] of Object.entries(appShellFixtures.STATES)) {
      specimens.set(shellStateName(name, state), () => (
        <Shell {...props}>
          <Text role="body">Content</Text>
        </Shell>
      ));
    }
  }
  return {
    id: 'Shells',
    slug: 'shells',
    cell: 'full',
    states: [...specimens.keys()],
    preview: {},
    ground: {},
    // The expanded layout holds the labeled rail, which ends in its foot.
    frame: (state) => (state.startsWith('expanded') ? RAIL_FRAME : SHELL_FRAME),
    render: (state) => specimens.get(state)?.() ?? null,
  };
}

/** A row of the specimen lists. */
type ListSpecimenItem = (typeof listFixtures.STATES)['ready']['items'][number];

/**
 * C-List over the rows of its fixtures: the gallery draws a component of one props type. A list
 * that can be refreshed holds its own refresh: it runs for as long as a toast stays, then ends.
 */
function SpecimenList(props: ListProps<ListSpecimenItem>): JSX.Element {
  const [refreshing, setRefreshing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  if (props.onRefresh === undefined) {
    return <List {...props} />;
  }
  return (
    <List
      {...props}
      refreshing={refreshing}
      onRefresh={() => {
        if (timer.current !== null) clearTimeout(timer.current);
        setRefreshing(true);
        timer.current = setTimeout(() => {
          timer.current = null;
          setRefreshing(false);
        }, motion.duration.toastHold);
      }}
    />
  );
}

/** After the states of C-PullToRefresh's fixtures: a list that can really be pulled, on a phone. */
const PULL_LIVE = 'live';
const PULL_STATES: Readonly<Record<string, PullToRefreshProps>> = pullToRefreshFixtures.STATES;

/** C-PullToRefresh at one distance; the gallery draws once the parts have loaded (GalleryScreen). */
function PullToRefreshSpecimen(props: PullToRefreshProps): JSX.Element | null {
  const parts = useGestureParts(true);
  return parts === null ? null : <parts.PullToRefresh {...props} />;
}

/** C-PullToRefresh: the band at each distance, then C-List with a refresh, to try the pull itself. */
function pullToRefreshSection(): GallerySection {
  return {
    id: 'C-PullToRefresh',
    slug: 'pull-to-refresh',
    cell: 'wide',
    states: [...Object.keys(PULL_STATES), PULL_LIVE],
    preview: pullToRefreshFixtures.PREVIEW,
    ground: pullToRefreshFixtures.GROUND,
    frame: (state) => (state === PULL_LIVE ? size.feedColumn : LIST_FRAME),
    render: (state) => {
      if (state === PULL_LIVE) {
        return (
          <SpecimenList
            {...listFixtures.STATES.withRefresh}
            testID="gallery.pull-to-refresh-live"
          />
        );
      }
      const fixture = PULL_STATES[state];
      return fixture === undefined ? null : <PullToRefreshSpecimen {...fixture} />;
    },
  };
}

// C-RightColumn brings the gap that parts it from the main column. No main column stands beside a
// specimen, so the gap and the cell's own room before it are taken back: the column starts at the
// cell's edge, where the narrowest window holds all of it.
const RIGHT_COLUMN_START: ViewStyle = { marginLeft: -(size.columnGap + space.x3) };

/** C-RightColumn at the start of its cell. */
function SpecimenRightColumn(props: RightColumnProps): JSX.Element {
  return (
    <View style={RIGHT_COLUMN_START}>
      <RightColumn {...props} />
    </View>
  );
}

/** A state name as a testID writes it: `runHover` is `run-hover`. */
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** A section whose specimens are drawn by the gallery itself: one for each state, in the given order. */
function specimenSection(
  id: string,
  slug: string,
  states: readonly string[],
  render: GallerySection['render'],
): GallerySection {
  return { id, slug, cell: 'wide', states, preview: {}, ground: {}, frame: () => null, render };
}

/** The footer of a sheet's fixture with its one button closing the sheet; any other footer as it is. */
function closingFooter(footer: ReactNode, close: () => void): ReactNode {
  return isValidElement<{ onPress?: () => void }>(footer) && 'onPress' in footer.props
    ? cloneElement(footer, { onPress: close })
    : footer;
}

/**
 * One state of C-Sheet: the button that opens it, and the sheet, closed until then. An open
 * overlay would cover the page, so none is open when the gallery loads.
 */
function SheetSpecimen({ state, fixture }: { state: string; fixture: SheetProps }): JSX.Element {
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
  };
  const { footer, ...props } = fixture;
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-sheet-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <Sheet
        {...props}
        open={open}
        onClose={close}
        {...(footer === undefined ? {} : { footer: closingFooter(footer, close) })}
      />
    </>
  );
}

/**
 * One state of C-SourcesSheet: the button that opens it, and the sheet, closed until then. The
 * button of its footer closes it.
 */
function SourcesSheetSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: SourcesSheetProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
  };
  const { footer, ...props } = fixture;
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-sources-sheet-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <SourcesSheet
        {...props}
        open={open}
        onClose={close}
        {...(footer === undefined ? {} : { footer: closingFooter(footer, close) })}
      />
    </>
  );
}

/**
 * One state of C-FieldProofSheet: the button that opens it, and the sheet, closed until then: a
 * sheet with no proof is closed.
 */
function FieldProofSheetSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: FieldProofSheetProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const { proof, testID } = fixture;
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-field-proof-sheet-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <FieldProofSheet
        testID={testID}
        proof={
          open && proof !== null
            ? {
                ...proof,
                onClose: () => {
                  setOpen(false);
                },
              }
            : null
        }
      />
    </>
  );
}

/** One state of C-WinPath in a column as wide as a feed's, holding the part that is open. */
function WinPathSpecimen({ fixture }: { fixture: WinPathProps }): JSX.Element {
  const [open, setOpen] = useState(fixture.parts.find((part) => part.open)?.key ?? null);
  return (
    <View style={FEED_COLUMN}>
      <WinPath
        {...fixture}
        parts={fixture.parts.map((part) => ({
          ...part,
          open: part.key === open,
          onToggle: () => {
            setOpen((held) => (held === part.key ? null : part.key));
          },
        }))}
      />
    </View>
  );
}

/** One state of C-PositionSummary in a column as wide as a feed's, opened and closed by its button. */
function PositionSummarySpecimen({ fixture }: { fixture: PositionSummaryProps }): JSX.Element {
  const [open, setOpen] = useState(fixture.open);
  return (
    <View style={FEED_COLUMN}>
      <PositionSummary
        {...fixture}
        open={open}
        onToggle={() => {
          setOpen((held) => !held);
        }}
      />
    </View>
  );
}

/** One state of C-Dialog: the button that opens it, and the dialog, whose every action closes it. */
function DialogSpecimen({ state, fixture }: { state: string; fixture: DialogProps }): JSX.Element {
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
  };
  const { actions, ...props } = fixture;
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-dialog-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <Dialog
        {...props}
        open={open}
        onClose={close}
        {...(actions === undefined
          ? {}
          : { actions: actions.map((action) => ({ ...action, onPress: close })) })}
      />
    </>
  );
}

/**
 * A section whose specimens the gallery draws round each state's fixture: a field that holds what
 * is typed into it, an overlay behind the button that opens it. `order` gives the states where
 * the order of the fixtures would not do.
 */
function fixtureSection<P>(
  id: string,
  slug: string,
  cell: GallerySection['cell'],
  fixtures: Fixtures<P>,
  draw: (fixture: P, state: string) => ReactNode,
  order: readonly string[] = Object.keys(fixtures.STATES),
): GallerySection {
  return {
    id,
    slug,
    cell,
    states: order,
    preview: fixtures.PREVIEW,
    ground: fixtures.GROUND,
    frame: () => null,
    render: (state) => {
      const fixture = fixtures.STATES[state];
      return fixture === undefined ? null : draw(fixture, state);
    },
  };
}

const ANCHOR_START: ViewStyle = { alignSelf: 'flex-start' };
// A popover whose end edge lines up with its control's needs the room before it.
const ANCHOR_END: ViewStyle = { alignSelf: 'flex-end' };

/**
 * The states of C-Popover in the order the gallery draws them: those that open upward come last,
 * at the bottom of the section, where there is room above them.
 */
const POPOVER_ORDER: readonly string[] = [
  ...Object.keys(popoverFixtures.STATES).filter((state) => !state.startsWith('above')),
  ...Object.keys(popoverFixtures.STATES).filter((state) => state.startsWith('above')),
];

/** The rows of a popover's fixture closing the popover when one is picked; anything else as it is. */
function closingRows(children: ReactNode, close: () => void): ReactNode {
  return isValidElement<{ onPick?: () => void }>(children) && 'onPick' in children.props
    ? cloneElement(children, { onPick: close })
    : children;
}

/**
 * One state of C-Popover: the control that opens it, which is its anchor, and the popover, closed
 * until then. The control stands at the end of its cell for a popover that lines up with its end
 * edge, and the narrow anchor is an icon button.
 */
function PopoverSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: PopoverProps;
}): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
  };
  const show = (): void => {
    setOpen(true);
  };
  const testID = `gallery.popover-open-${kebab(state)}`;
  return (
    <>
      <View
        ref={anchor}
        style={fixture.placement?.endsWith('-end') === true ? ANCHOR_END : ANCHOR_START}
      >
        {state === 'narrowAnchor' ? (
          <IconButton
            icon="more"
            variant="framed"
            label={`Open ${state}`}
            testID={testID}
            onPress={show}
          />
        ) : (
          <Button variant="secondary" label={`Open ${state}`} testID={testID} onPress={show} />
        )}
      </View>
      <Popover {...fixture} anchor={anchor} open={open} onClose={close}>
        {closingRows(fixture.children, close)}
      </Popover>
    </>
  );
}

// The bar runs from edge to edge of what holds it: the cell's own room is taken back.
const BAR_BLEED: ViewStyle = { marginHorizontal: -space.x3 };

/** One state of C-GetAppBar across its cell, as it runs across the top of a window. */
function GetAppBarSpecimen({ fixture }: { fixture: GetAppBarProps }): JSX.Element {
  return (
    <View style={BAR_BLEED}>
      <GetAppBar {...fixture} />
    </View>
  );
}

// A block that stands in the column of the screen that draws it is never wider than the feed's.
const FEED_COLUMN: ViewStyle = { maxWidth: size.feedColumn };

/** One state of C-Nudge in a column as wide as a feed's, where the sentence has its room. */
function NudgeSpecimen({ fixture }: { fixture: NudgeProps }): JSX.Element {
  return (
    <View style={FEED_COLUMN}>
      <Nudge {...fixture} />
    </View>
  );
}

// C-QrCode is loaded when it is first drawn, here as in the app (D-164).
const LoadedQrCode = lazy(async () => ({
  default: (await import('@/ui/components/qr-code')).QrCode,
}));

/** One state of C-QrCode: a block the size of the code stands for it until it has loaded. */
function QrCodeSpecimen({ fixture }: { fixture: QrCodeProps }): JSX.Element {
  return (
    <Suspense fallback={<Skeleton shape="block" width={size.qrCode} height={size.qrCode} />}>
      <LoadedQrCode {...fixture} />
    </Suspense>
  );
}

/**
 * One state of C-LeavePopover: the button that opens it, which is its anchor, and the popover,
 * closed until then.
 */
function LeavePopoverSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: LeavePopoverProps;
}): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <View ref={anchor} style={ANCHOR_START}>
        <Button
          variant="quiet"
          label={`Open ${state}`}
          trailingIcon="external"
          testID={`gallery.open-leave-popover-${kebab(state)}`}
          onPress={() => {
            setOpen(true);
          }}
        />
      </View>
      <LeavePopover
        {...fixture}
        anchor={anchor}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * One state of C-QrPopover: the button that opens it, which is its anchor, and the popover, closed
 * until then.
 */
function QrPopoverSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: QrPopoverProps;
}): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <View ref={anchor} style={ANCHOR_START}>
        <Button
          variant="secondary"
          label={`Open ${state}`}
          testID={`gallery.open-qr-popover-${kebab(state)}`}
          onPress={() => {
            setOpen(true);
          }}
        />
      </View>
      <QrPopover
        {...fixture}
        anchor={anchor}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * One state of C-Menu: the button that opens it, which is its anchor, and the menu, closed until
 * then. The button stands at the end of its cell, as the `more` button of a card does.
 */
function MenuSpecimen({ state, fixture }: { state: string; fixture: MenuProps }): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <View ref={anchor} style={ANCHOR_END}>
        <Button
          variant="secondary"
          label={`Open ${state}`}
          testID={`gallery.menu-open-${kebab(state)}`}
          onPress={() => {
            setOpen(true);
          }}
        />
      </View>
      <Menu
        {...fixture}
        anchor={anchor}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/** One state of C-SignUpPrompt: the button that opens it, and the prompt, closed until then. */
function SignUpPromptSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: SignUpPromptProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.sign-up-prompt-open-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <SignUpPrompt
        {...fixture}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/** One state of C-RunQuestion: the button that opens it, and the question, closed until then. */
function RunQuestionSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: RunQuestionProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.run-question-open-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <RunQuestion
        {...fixture}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

// The celebration fills what it stands in: here a box of its own, as tall as a short window.
const CELEBRATION_BOX: ViewStyle = { height: size.profileColumn, marginTop: space.x3 };

/** One state of C-RunCelebration: the button that starts it, and the box it plays in. */
function RunCelebrationSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: RunCelebrationProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        label={`Play ${state}`}
        testID={`gallery.run-celebration-play-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <View style={CELEBRATION_BOX}>
        <RunCelebration
          {...fixture}
          open={open}
          onEnd={() => {
            setOpen(false);
          }}
        />
      </View>
    </>
  );
}

/** One state of C-TextField, holding what is typed into it: a fixture's own value never changes. */
function TextFieldSpecimen({ fixture }: { fixture: TextFieldProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return (
    <TextField
      {...fixture}
      value={value}
      onChangeText={setValue}
      {...(fixture.onClear === undefined
        ? {}
        : {
            onClear: () => {
              setValue('');
            },
          })}
    />
  );
}

/** One state of C-SearchField, holding what is typed into it. */
function SearchFieldSpecimen({ fixture }: { fixture: SearchFieldProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <SearchField {...fixture} value={value} onChangeText={setValue} />;
}

/**
 * One state of C-AddressField, holding what is typed into it. The suggestions stay the fixture's:
 * they are the caller's to fetch, and the gallery fetches nothing.
 */
function AddressFieldSpecimen({ fixture }: { fixture: AddressFieldProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <AddressField {...fixture} value={value} onChangeText={setValue} />;
}

/** One state of C-HandleField, holding what is typed into it; the answer of its check stays the fixture's. */
function HandleFieldSpecimen({ fixture }: { fixture: HandleFieldProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <HandleField {...fixture} value={value} onChangeText={setValue} />;
}

// The six boxes are as wide as the smallest phone between its gutters, so the row takes back the
// cell's own room at each side.
const CODE_ROW: ViewStyle = { marginHorizontal: -space.x3 };

/** One state of C-CodeField, holding the digits typed or pasted into it. */
function CodeFieldSpecimen({ fixture }: { fixture: CodeFieldProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return (
    <View style={CODE_ROW}>
      <CodeField {...fixture} value={value} onChangeText={setValue} />
    </View>
  );
}

/** One state of C-Select, holding what is chosen from its list: nothing, until a row is pressed. */
function SelectSpecimen({ fixture }: { fixture: SelectProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <Select {...fixture} value={value} onChange={setValue} />;
}

/** One state of C-Checkbox, ticked and cleared by a press. */
function CheckboxSpecimen({ fixture }: { fixture: CheckboxProps }): JSX.Element {
  const [checked, setChecked] = useState(fixture.checked);
  return <Checkbox {...fixture} checked={checked} onChange={setChecked} />;
}

/**
 * One state of C-Radio in a group of its own, which the product gives it through C-RadioGroup. A
 * press chooses it, and as the group's one option it stays chosen.
 */
function RadioSpecimen({ state, fixture }: { state: string; fixture: RadioProps }): JSX.Element {
  const [selected, setSelected] = useState(fixture.selected);
  return (
    <View role="radiogroup" aria-label={`Specimen group of ${state}`}>
      <Radio
        {...fixture}
        selected={selected}
        onSelect={() => {
          setSelected(true);
        }}
      />
    </View>
  );
}

/** One state of C-RadioGroup, holding its choice. */
function RadioGroupSpecimen({ fixture }: { fixture: RadioGroupProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <RadioGroup {...fixture} value={value} onChange={setValue} />;
}

/** One state of C-Switch, flipped by a press. */
function SwitchSpecimen({ fixture }: { fixture: SwitchProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <Switch {...fixture} value={value} onChange={setValue} />;
}

/** One state of C-SegmentedControl, holding its choice. */
function SegmentedControlSpecimen({ fixture }: { fixture: SegmentedControlProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <SegmentedControl {...fixture} value={value} onChange={setValue} />;
}

/**
 * One state of C-Cropper, holding its ratio. The cropper arrives on demand, as it does in the app:
 * a canvas skeleton stands in its place until then.
 */
function CropperSpecimen({ fixture }: { fixture: CropperProps }): JSX.Element {
  const [ratio, setRatio] = useState(fixture.ratio);
  return <LazyCropper {...fixture} ratio={ratio} onRatioChange={setRatio} />;
}

/**
 * One state of C-Composer, holding what is typed into it. The bar arrives on demand, as it does in
 * the app. Whether there is something to send stays the fixture's.
 */
function ComposerSpecimen({ fixture }: { fixture: ComposerProps }): JSX.Element {
  const [value, setValue] = useState(fixture.value);
  return <LazyComposer {...fixture} value={value} onChangeText={setValue} />;
}

/**
 * One state of C-TagPicker, holding what is typed and what is chosen. The results stay the
 * fixture's: they are the caller's to fetch, and the gallery fetches nothing.
 */
function TagPickerSpecimen({ fixture }: { fixture: TagPickerProps }): JSX.Element {
  const [query, setQuery] = useState(fixture.query);
  const [chosen, setChosen] = useState(fixture.chosen);
  const toggle = (id: string): void => {
    setChosen((held) => {
      if (held.some((tag) => tag.id === id)) {
        return held.filter((tag) => tag.id !== id);
      }
      const result = fixture.results.find((each) => each.id === id);
      return result === undefined ? held : [...held, { id, label: result.title }];
    });
  };
  return (
    <TagPicker
      {...fixture}
      query={query}
      onQueryChange={setQuery}
      chosen={chosen}
      onToggle={toggle}
    />
  );
}

/** One state of C-Tabs, holding its active tab. */
function TabsSpecimen({ fixture }: { fixture: TabsProps }): JSX.Element {
  const [active, setActive] = useState(fixture.active);
  return <Tabs {...fixture} active={active} onChange={setActive} />;
}

// The foot of a screen: a little of its ground over the footer, which is not pinned here.
const FOOTER_BOX: ViewStyle = { marginHorizontal: -space.x3, borderWidth: rule.hairline };
const FOOTER_GROUND: ViewStyle = { height: size.listRowMin };

/** One state of C-StickyFooter at the foot of an outlined box, in place of the window it is pinned to. */
function StickyFooterSpecimen({ fixture }: { fixture: StickyFooterProps }): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[FOOTER_BOX, { borderColor: theme.color.rule }]}>
      <View style={FOOTER_GROUND} />
      <StickyFooter {...fixture} />
    </View>
  );
}

const CHIP_ROW: ViewStyle = { flexDirection: 'row' };

/**
 * One state of C-Chip in a row, as wide as its label. A chip that is a choice is chosen by its own
 * presses; a button and a display chip stay as they are.
 */
function ChipSpecimen({ fixture }: { fixture: ChipProps }): JSX.Element {
  const [selected, setSelected] = useState(fixture.selected === true);
  const chooses =
    fixture.onPress !== undefined && fixture.selected !== undefined && fixture.role !== 'button';
  return (
    <View style={CHIP_ROW}>
      <Chip
        {...fixture}
        {...(chooses
          ? {
              selected,
              onPress: () => {
                setSelected(!selected);
              },
            }
          : {})}
      />
    </View>
  );
}

/** One state of C-ChipRow, holding its choice. */
function ChipRowSpecimen({ fixture }: { fixture: ChipRowProps }): JSX.Element {
  const [selectedId, setSelectedId] = useState(fixture.selectedId);
  return <ChipRow {...fixture} selectedId={selectedId} onSelect={setSelectedId} />;
}

/** One state of C-IssueChip, selected and starred by its own presses; a display chip stays as it is. */
function IssueChipSpecimen({ fixture }: { fixture: IssueChipProps }): JSX.Element {
  const [selected, setSelected] = useState(fixture.selected === true);
  const [starred, setStarred] = useState(fixture.star?.starred === true);
  const { onPress, star, ...props } = fixture;
  return (
    // In a row, as a chip stands in the product: as wide as its name.
    <View style={CHIP_ROW}>
      <IssueChip
        {...props}
        selected={selected}
        {...(onPress === undefined
          ? {}
          : {
              onPress: () => {
                setSelected(!selected);
              },
            })}
        {...(star === undefined || star === null
          ? {}
          : {
              star: {
                ...star,
                starred,
                onToggle: () => {
                  setStarred(!starred);
                },
              },
            })}
      />
    </View>
  );
}

type OfficeRowProps = Extract<ActionRowProps, { kind: 'office' }>;
type PostRowProps = Extract<ActionRowProps, { kind: 'post' }>;

/**
 * A post's actions liked and reposted by their own presses, so the stamps, the four shapes and the
 * haptics can be seen and felt: each count follows its control.
 */
function useLikedActions(fixture: PostRowProps): PostRowProps {
  const [liked, setLiked] = useState(fixture.liked);
  const [reposted, setReposted] = useState(fixture.reposted);
  return {
    ...fixture,
    liked,
    likeCount: fixture.likeCount + Number(liked) - Number(fixture.liked),
    onToggleLike: () => {
      setLiked(!liked);
    },
    reposted,
    repostCount: fixture.repostCount + Number(reposted) - Number(fixture.reposted),
    onToggleRepost: () => {
      setReposted(!reposted);
    },
  };
}

/**
 * A row a card draws, at the width the product gives it: from edge to edge of the gallery's own
 * column at compact, and as wide as the feed column from medium up.
 */
function CardRowFrame({ children }: { children: ReactNode }): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View
      style={
        layout.breakpoint === 'compact'
          ? { marginHorizontal: -(space.x3 + layout.gutter) }
          : { width: size.feedColumn }
      }
    >
      {children}
    </View>
  );
}

/** One state of a post's C-ActionRow, liked by its own presses, at the width a card gives it. */
function PostActionRowSpecimen({ fixture }: { fixture: PostRowProps }): JSX.Element {
  const actions = useLikedActions(fixture);
  return (
    <CardRowFrame>
      <ActionRow {...actions} />
    </CardRowFrame>
  );
}

/** One state of C-PostCard, liked by its own presses and by a double tap on its media. */
function PostCardSpecimen({ fixture }: { fixture: PostCardProps }): JSX.Element {
  return (
    <CardSpecimen>
      {fixture.actions === null ? (
        <PostCard {...fixture} />
      ) : (
        <LikedPostCard fixture={fixture} actions={fixture.actions} />
      )}
    </CardSpecimen>
  );
}

function LikedPostCard({
  fixture,
  actions,
}: {
  fixture: PostCardProps;
  actions: PostRowProps;
}): JSX.Element {
  return <PostCard {...fixture} actions={useLikedActions(actions)} />;
}

/**
 * One state of C-ActionRow, followed and bookmarked by its own presses, at the width the product
 * gives it. At compact the gallery's own column is the window: a row a card or a page draws from
 * edge to edge takes back the room around its cell, the action card's row the cell's own room
 * alone. From medium up the row stands in a box as wide as the feed column or the action card.
 */
function ActionRowSpecimen({ fixture }: { fixture: OfficeRowProps }): JSX.Element {
  const layout = useBreakpoint();
  const [following, setFollowing] = useState(fixture.following);
  const [bookmarked, setBookmarked] = useState(fixture.bookmarked);
  const stacked = fixture.layout === 'stacked';
  return (
    <View
      style={
        layout.breakpoint === 'compact'
          ? { marginHorizontal: -(stacked ? space.x3 : space.x3 + layout.gutter) }
          : { width: stacked ? size.actionCard : size.feedColumn }
      }
    >
      <ActionRow
        {...fixture}
        following={following}
        bookmarked={bookmarked}
        onToggleFollow={() => {
          setFollowing(!following);
        }}
        onToggleBookmark={() => {
          setBookmarked(!bookmarked);
        }}
      />
    </View>
  );
}

/** A small phone's window, the narrowest the product is drawn at. */
const SMALL_PHONE_WINDOW = 360;
/** The room the bar of a small phone stands in: its own height and the page above it. */
const TIGHT_FRAME = size.listRowMin * 2;
/** The large text the gallery's own control offers. */
const LARGE_TEXT: TextScale = 1.3;
const TIGHT_WINDOW: ViewStyle = { width: SMALL_PHONE_WINDOW, maxWidth: '100%' };
const TIGHT_PAGE: ViewStyle = { flex: 1, justifyContent: 'flex-end' };

/**
 * The office page's bar as a small phone at large text draws it: in a box as wide as that phone,
 * at that text size whatever the gallery's own, so Run has no room for its sentence and reads its
 * short label.
 */
function TightBarSpecimen({ fixture }: { fixture: OfficeRowProps }): JSX.Element {
  const theme = useTheme();
  const [following, setFollowing] = useState(fixture.following);
  const [bookmarked, setBookmarked] = useState(fixture.bookmarked);
  return (
    <View style={TIGHT_WINDOW}>
      <ThemeProvider choice={theme.name} textScale={LARGE_TEXT}>
        <View style={TIGHT_PAGE}>
          <ActionRow
            {...fixture}
            following={following}
            bookmarked={bookmarked}
            onToggleFollow={() => {
              setFollowing(!following);
            }}
            onToggleBookmark={() => {
              setBookmarked(!bookmarked);
            }}
          />
        </View>
      </ThemeProvider>
    </View>
  );
}

const LIVE_RUN = 'gallery.live-run';
const LIVE_RESET: ViewStyle = { alignItems: 'flex-start', marginTop: space.x2 };

/**
 * "Run, then Running": the office page's bar holding its own run. A press on Run takes it, so the
 * stamp, the fading glow and the haptic can be seen and felt; Reset gives Run back.
 */
function LiveRunSpecimen(): JSX.Element {
  const [running, setRunning] = useState(false);
  return (
    <View>
      <ActionRowSpecimen
        fixture={{
          ...actionRowFixtures.STATES.stickyRunIdle,
          run: { state: running ? 'running' : 'idle' },
          onRun: () => {
            setRunning(true);
          },
          testID: `${LIVE_RUN}-row`,
        }}
      />
      <View style={LIVE_RESET}>
        <Button
          variant="quiet"
          label="Reset"
          onPress={() => {
            setRunning(false);
          }}
          testID={`${LIVE_RUN}-reset`}
        />
      </View>
    </View>
  );
}

/** C-ActionRow: each state at the width the product gives it, then the live run. */
function actionRowSection(): GallerySection {
  return {
    ...fixtureSection<ActionRowProps>(
      'C-ActionRow',
      'action-row',
      'full',
      actionRowFixtures,
      (fixture, state) => {
        if (fixture.kind === 'post') {
          return <PostActionRowSpecimen fixture={fixture} />;
        }
        // A title page's one button and a prompt's two hold no state of their own.
        if (fixture.kind === 'single' || fixture.kind === 'location') {
          return (
            <CardRowFrame>
              <ActionRow {...fixture} />
            </CardRowFrame>
          );
        }
        return state === 'stickyTight' ? (
          <TightBarSpecimen fixture={fixture} />
        ) : (
          <ActionRowSpecimen fixture={fixture} />
        );
      },
    ),
    frame: (state) => (state === 'stickyTight' ? TIGHT_FRAME : null),
    live: { label: 'Run, then Running', testID: LIVE_RUN, render: () => <LiveRunSpecimen /> },
  };
}

/**
 * A card at the width the feed gives it. At compact the gallery's own column is the window: the
 * card takes back the room around its cell, so its box runs from edge to edge as it does in the
 * feed. From medium up the card is as wide as its canvas, at the start of its cell.
 */
function CardSpecimen({ children }: { children: ReactNode }): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View
      style={
        layout.breakpoint === 'compact' ? { marginHorizontal: -(space.x3 + layout.gutter) } : null
      }
    >
      {children}
    </View>
  );
}

/** An office action row, followed and bookmarked by its own presses. */
function useToggledOffice(actions: OfficeCardProps['actions']): OfficeCardProps['actions'] {
  const [following, setFollowing] = useState(actions.following);
  const [bookmarked, setBookmarked] = useState(actions.bookmarked);
  return {
    ...actions,
    following,
    bookmarked,
    onToggleFollow: () => {
      setFollowing(!following);
    },
    onToggleBookmark: () => {
      setBookmarked(!bookmarked);
    },
  };
}

/** One state of C-DeadlineCard, followed and bookmarked by its own presses. */
function DeadlineCardSpecimen({ fixture }: { fixture: DeadlineCardProps }): JSX.Element {
  const actions = useToggledOffice(fixture.actions);
  return (
    <CardSpecimen>
      <DeadlineCard {...fixture} actions={actions} />
    </CardSpecimen>
  );
}

/** One state of C-FilingCard, followed and bookmarked by its own presses. */
function FilingCardSpecimen({ fixture }: { fixture: FilingCardProps }): JSX.Element {
  const actions = useToggledOffice(fixture.actions);
  return (
    <CardSpecimen>
      <FilingCard {...fixture} actions={actions} />
    </CardSpecimen>
  );
}

// From the medium shell up a set stands at the middle of its row, with the room its pager buttons
// take at each side of its box.
const CAROUSEL_ROW: ViewStyle = { alignItems: 'center' };

/**
 * One state of C-SpotlightCarousel at the width the feed gives it. At compact it takes back the
 * room around its cell, as every card does; from medium up it is centered in a row of its own.
 */
function SpotlightCarouselSpecimen({ fixture }: { fixture: SpotlightCarouselProps }): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View
      style={
        layout.breakpoint === 'compact'
          ? { marginHorizontal: -(space.x3 + layout.gutter) }
          : CAROUSEL_ROW
      }
    >
      <SpotlightCarousel {...fixture} />
    </View>
  );
}

/** One state of C-OfficeCard, followed and bookmarked by its own presses. */
function OfficeCardSpecimen({ fixture }: { fixture: OfficeCardProps }): JSX.Element {
  const [following, setFollowing] = useState(fixture.actions.following);
  const [bookmarked, setBookmarked] = useState(fixture.actions.bookmarked);
  return (
    <CardSpecimen>
      <OfficeCard
        {...fixture}
        actions={{
          ...fixture.actions,
          following,
          bookmarked,
          onToggleFollow: () => {
            setFollowing(!following);
          },
          onToggleBookmark: () => {
            setBookmarked(!bookmarked);
          },
        }}
      />
    </CardSpecimen>
  );
}

/** One state of C-FollowButton, followed and unfollowed by a press. */
function FollowButtonSpecimen({ fixture }: { fixture: FollowButtonProps }): JSX.Element {
  const [following, setFollowing] = useState(fixture.following);
  return (
    <FollowButton
      {...fixture}
      following={following}
      onToggle={() => {
        setFollowing(!following);
      }}
    />
  );
}

// In the right column the module is as wide as the column, and never wider than its cell.
const ASIDE_MODULE: ViewStyle = { width: size.rightColumn, maxWidth: '100%' };

/**
 * C-SuggestedFollows with its follows held by its own presses: in the feed at the width a card
 * has there, in the right column at that column's width.
 */
function SuggestedFollowsSpecimen({ fixture }: { fixture: SuggestedFollowsProps }): JSX.Element {
  const [followed, setFollowed] = useState<Readonly<Record<string, boolean>>>({});
  const module = (
    <SuggestedFollows
      {...fixture}
      items={fixture.items.map((item) => ({
        ...item,
        following: followed[`${item.kind}:${item.id}`] ?? item.following,
      }))}
      onToggleFollow={(kind, id) => {
        const key = `${kind}:${id}`;
        const now =
          followed[key] ??
          fixture.items.find((item) => item.kind === kind && item.id === id)?.following ??
          false;
        setFollowed({ ...followed, [key]: !now });
      }}
    />
  );
  return fixture.placement === 'feed' ? (
    <CardSpecimen>{module}</CardSpecimen>
  ) : (
    <View style={ASIDE_MODULE}>{module}</View>
  );
}

/** The height of the frame the "New posts" pill is drawn in, so its place at the top shows. */
const PILL_FRAME = size.listRowMin * 2;

/** The 19 issues with the short names the grid's fixtures print. */
const ISSUES: IssueGridProps['issues'] = issueGridFixtures.STATES.none.issues;

const TILE_STRIP: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x1 };

/** Every issue's tile in the order of the issues, each named for a screen reader. */
function IssueTileStrip(): JSX.Element {
  return (
    <View style={TILE_STRIP}>
      {ISSUES.map((item) => (
        <IssueTile key={item.id} issueId={item.id} label={item.name} />
      ))}
    </View>
  );
}

/** The state of the C-IssueTile section that is no fixture: all 19 tiles in one strip. */
const EVERY_TILE = 'everyIssue';
const TILE_STATES: Readonly<Record<string, IssueTileProps>> = issueTileFixtures.STATES;

/**
 * The width of the phone the sign-up grid is laid out for, in points. It is the size of a window,
 * which no design token holds.
 */
const PHONE_WINDOW = 390;
/** The column a screen gives the grid at medium and expanded. */
const COLUMN_WINDOW = size.feedColumn;
const GRID_NOTE: ViewStyle = { marginTop: space.x2 };

const MAP_SHEET_STATES: Readonly<Record<string, MapSheetProps>> = mapSheetFixtures.STATES;
// The results column the panel stands in beside the map, with room for its shadow.
const MAP_SHEET_PANEL: ViewStyle = {
  width: size.exploreResults.two,
  maxWidth: '100%',
  margin: space.x3,
};

/**
 * One state of C-MapSheet in the frame that stands in for the map's box: the sheet over it on a
 * phone and a tablet, the panel in a results column on a desktop. A closed sheet rises again, so
 * the drag can be tried more than once.
 */
function MapSheetSpecimen({ fixture }: { fixture: MapSheetProps }): JSX.Element | null {
  const layout = useBreakpoint();
  const [round, setRound] = useState(0);
  // The gallery draws once the parts have loaded (GalleryScreen).
  const parts = useGestureParts(true);
  if (parts === null) return null;
  const sheet = (
    <parts.MapSheet
      key={round}
      {...fixture}
      onClose={() => {
        setRound((count) => count + 1);
      }}
    />
  );
  return layout.breakpoint === 'expanded' ? <View style={MAP_SHEET_PANEL}>{sheet}</View> : sheet;
}

const MEDIA_GRID_STATES: Readonly<Record<string, MediaGridProps>> = mediaGridFixtures.STATES;
/** The states drawn in Explore's results column, or in the cell's width where that is less. */
const IN_RESULTS_COLUMN: ReadonlySet<string> = new Set([
  'results',
  'threeColumns',
  'loadingNarrow',
  'photosThree',
  'photosMarked',
  'photosTwo',
  'photosExpanded',
  'mixedNarrow',
  'photoNoBlurhash',
  'photosLoading',
  'squares',
  'squaresShortRow',
  'squaresLoading',
]);
const RESULTS_COLUMN: ViewStyle = { width: size.exploreResults.two, maxWidth: '100%' };
const GRID_SPECIMEN: ViewStyle = { alignSelf: 'stretch' };
/** The 4:5 shape of a grid cell, as its height over its width. */
const CELL_HEIGHT_SHARE = 5 / 4;
/** The room a row card takes at 100% text, at its longest fixture: two caption lines that wrap. */
const ROW_CARD_ROOM = size.listRowMin * 2;
/** The room a failed page's notice, or an empty state, takes under the cells. */
const FOOTER_ROOM = size.listRowMin * 2;

/**
 * The height that shows a whole specimen grid without scrolling inside it, in a frame `width`
 * wide. The grid itself is never told it: it measures its own width, as on a screen.
 */
function gridSpecimenHeight(fixture: MediaGridProps, width: number, textScale: number): number {
  const square = fixture.form === 'squares';
  const columns = fixture.columns ?? (square ? 3 : 2);
  const gap = square ? size.gridGap : fixture.gap === 'pip' ? space.pip : space.x2;
  const cellWidth = (width - gap * (columns - 1)) / columns;
  const narrow = !square && cellWidth < size.canvasMinCell;
  // Where cells are narrow a canvas cell is its row card; a grid of photos alone keeps its cells.
  const rows =
    narrow && (fixture.cells.length === 0 || fixture.cells.some((cell) => cell.kind === 'canvas'));
  const rowCard = ROW_CARD_ROOM * textScale + gap;
  const canvasRow = cellWidth * (square ? 1 : CELL_HEIGHT_SHARE) + gap;
  if (fixture.status === 'loading') {
    return rows ? (size.listRowMin + gap) * 3 : canvasRow * 3;
  }
  if (fixture.cells.length === 0) {
    return FOOTER_ROOM * textScale;
  }
  // A row card takes a line of its own; cells stand `columns` to a line.
  let cells = 0;
  let inLine = 0;
  for (const cell of fixture.cells) {
    if (narrow && cell.kind === 'canvas') {
      cells += (inLine > 0 ? canvasRow : 0) + rowCard;
      inLine = 0;
    } else {
      inLine += 1;
      if (inLine === columns) {
        cells += canvasRow;
        inLine = 0;
      }
    }
  }
  if (inLine > 0) {
    cells += canvasRow;
  }
  const more =
    fixture.status === 'loadingMore'
      ? rows
        ? rowCard * 2
        : canvasRow
      : fixture.status === 'moreFailed'
        ? FOOTER_ROOM * textScale
        : 0;
  return cells + more;
}

/**
 * One state of C-MediaGrid at the width of its cell, or in the results column, in a frame as high
 * as the whole grid, so every cell is drawn at once.
 */
function MediaGridSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: MediaGridProps;
}): JSX.Element {
  const theme = useTheme();
  const [room, setRoom] = useState<number | null>(null);
  const inColumn = IN_RESULTS_COLUMN.has(state);
  const width = room === null ? null : inColumn ? Math.min(room, size.exploreResults.two) : room;
  return (
    <View
      style={GRID_SPECIMEN}
      onLayout={(event) => {
        setRoom(event.nativeEvent.layout.width);
      }}
    >
      {width === null ? null : (
        <View
          style={[
            inColumn ? RESULTS_COLUMN : null,
            { height: gridSpecimenHeight(fixture, width, theme.textScale) },
          ]}
        >
          <MediaGrid {...fixture} />
        </View>
      )}
    </View>
  );
}

/** C-MediaGrid: every state, each as high as its whole grid; the narrow ones in the results column. */
// A thread as a phone draws it: as wide as the list of conversations, or as the cell where that is
// narrower, so a bubble's and a card's share of the width read as they do in a thread.
const THREAD_FRAME: ViewStyle = { width: size.messagesList, maxWidth: '100%' };
const CARD_IN_MESSAGE: ViewStyle = {
  width: '100%',
  maxWidth: `${String(Math.round(size.shareCardMaxShare * 100))}%`,
};

const BUBBLE_STATES: Readonly<Record<string, MessageBubbleProps>> = messageBubbleFixtures.STATES;
const STAMP_STATES: Readonly<Record<string, ThreadStampProps>> =
  messageBubbleFixtures.THREAD_STAMP_STATES;

/** C-MessageBubble's states, then C-ThreadStamp's, which lives in the same file: each in a thread's frame. */
function messageBubbleSection(): GallerySection {
  return {
    id: 'C-MessageBubble',
    slug: 'message-bubble',
    cell: 'wide',
    states: [...Object.keys(BUBBLE_STATES), ...Object.keys(STAMP_STATES)],
    preview: messageBubbleFixtures.PREVIEW,
    ground: messageBubbleFixtures.GROUND,
    frame: () => null,
    render: (state) => {
      const bubble = BUBBLE_STATES[state];
      const stamp = STAMP_STATES[state];
      return (
        <View style={THREAD_FRAME}>
          {bubble !== undefined ? (
            <MessageBubble {...bubble} />
          ) : stamp !== undefined ? (
            <ThreadStamp {...stamp} />
          ) : null}
        </View>
      );
    },
  };
}

/**
 * One state of C-PostStateBlock in the box a post gives it: as wide as a card's canvas, or as its
 * cell where that is narrower. A column's cell is narrower than any box the block is drawn in.
 */
function PostStateBlockSpecimen({ fixture }: { fixture: PostStateBlockProps }): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View style={{ width: layout.canvasWidth, maxWidth: '100%' }}>
      <PostStateBlock {...fixture} />
    </View>
  );
}

function mediaGridSection(): GallerySection {
  return {
    id: 'C-MediaGrid',
    slug: 'media-grid',
    cell: 'full',
    states: Object.keys(MEDIA_GRID_STATES),
    preview: mediaGridFixtures.PREVIEW,
    ground: mediaGridFixtures.GROUND,
    frame: () => null,
    render: (state) => {
      const fixture = MEDIA_GRID_STATES[state];
      return fixture === undefined ? null : <MediaGridSpecimen state={state} fixture={fixture} />;
    },
  };
}

/** The room a pager button takes beside a carousel: the button and the gap between it and the box. */
const CAROUSEL_PAGER_ROOM = size.buttonSmall + space.x2;
const CAROUSEL_SPECIMEN: ViewStyle = { alignSelf: 'stretch' };
const CAROUSEL_GUTTERS: ViewStyle = { paddingHorizontal: CAROUSEL_PAGER_ROOM };

/**
 * One state of C-MediaCarousel as a post holds it: edge to edge on a phone, and from the medium
 * shell up between the gutters its pager buttons stand in, outside the box.
 */
function MediaCarouselSpecimen({ fixture }: { fixture: MediaCarouselProps }): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View style={[CAROUSEL_SPECIMEN, layout.breakpoint === 'compact' ? null : CAROUSEL_GUTTERS]}>
      <MediaCarousel {...fixture} />
    </View>
  );
}

/**
 * The one video specimen whose player may mount, as one cell of a list is the active one. It is
 * the gallery's alone, and every video specimen reads it.
 */
const activeVideo = (() => {
  let state = 'activeAutoplay';
  const listeners = new Set<() => void>();
  return {
    get: (): string => state,
    set: (next: string): void => {
      state = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
})();

const VIDEO_SPECIMEN: ViewStyle = { alignSelf: 'stretch', gap: space.x2 };

/**
 * One state of C-VideoPlayer as a screen's view layer holds it: the sound is the app's one mute
 * state, and one specimen at a time is the active cell. "Activate" makes this one the active cell
 * and sets the sound as its fixture has it; a press is what lets a browser play with sound.
 */
function VideoPlayerSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: VideoPlayerProps;
}): JSX.Element {
  const sound = video.useMuted();
  const activeState = useSyncExternalStore(activeVideo.subscribe, activeVideo.get, activeVideo.get);
  return (
    <View style={VIDEO_SPECIMEN}>
      <View style={ANCHOR_START}>
        <Button
          variant="quiet"
          size="sm"
          label="Activate"
          onPress={() => {
            sound.setMuted(fixture.muted);
            activeVideo.set(state);
          }}
          testID={`${fixture.testID}-activate`}
        />
      </View>
      <VideoPlayer
        {...fixture}
        active={fixture.active && activeState === state}
        muted={sound.muted}
        onToggleMute={() => {
          sound.setMuted(!sound.muted);
        }}
      />
    </View>
  );
}

/** C-MapSheet: every state in a frame as high as the feed column is wide, on the well. */
function mapSheetSection(): GallerySection {
  return {
    id: 'C-MapSheet',
    slug: 'map-sheet',
    cell: 'full',
    states: Object.keys(MAP_SHEET_STATES),
    preview: mapSheetFixtures.PREVIEW,
    ground: mapSheetFixtures.GROUND,
    frame: () => size.feedColumn,
    render: (state) => {
      const fixture = MAP_SHEET_STATES[state];
      return fixture === undefined ? null : <MapSheetSpecimen fixture={fixture} />;
    },
  };
}

/**
 * One state of C-FilterSheet. An open one is an overlay, so it waits behind the button that opens
 * it, which is its anchor, and closes through `onClose`, or as Explore closes it once the filters are
 * applied; a closed one draws nothing.
 */
function FilterSheetSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: FilterSheetProps;
}): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  const [open, setOpen] = useState(false);
  if (!fixture.open) {
    return <FilterSheet {...fixture} />;
  }
  const close = (): void => {
    setOpen(false);
  };
  return (
    <>
      <View ref={anchor} style={ANCHOR_END}>
        <Button
          variant="secondary"
          label={`Open ${state}`}
          testID={`gallery.open-filter-sheet-${kebab(state)}`}
          onPress={() => {
            setOpen(true);
          }}
        />
      </View>
      <FilterSheet {...fixture} anchor={anchor} open={open} onClose={close} onApply={close} />
    </>
  );
}

/**
 * One state of C-MoneyRowDetail: the button that opens it, and the sheet, closed until then. An
 * open overlay would cover the page, so none is open when the gallery loads.
 */
function MoneyRowDetailSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: MoneyRowDetailProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-money-row-detail-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <MoneyRowDetail
        {...fixture}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * One state of C-BasisSheet: the button that opens it, and the sheet, closed until then. An open
 * overlay would cover the page, so none is open when the gallery loads. The closed state is drawn
 * as it is given: nothing.
 */
function BasisSheetSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: BasisSheetProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  if (!fixture.open) {
    return <BasisSheet {...fixture} />;
  }
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-basis-sheet-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <BasisSheet
        {...fixture}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * One state of C-VoteRowDetail: the button that opens it, and the sheet, closed until then. An
 * open overlay would cover the page, so none is open when the gallery loads.
 */
function VoteRowDetailSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: VoteRowDetailProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-vote-row-detail-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <VoteRowDetail
        {...fixture}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * One state of C-ReplyEditor: the button that opens it, and the sheet, closed until then. The
 * specimen holds the text, from the state's own value, so the field can be typed in; nothing is
 * saved, and closing the sheet puts the state's text back.
 */
function ReplyEditorSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: ReplyEditorProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(fixture.value);
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-reply-editor-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <ReplyEditor
        {...fixture}
        open={open}
        value={value}
        onChange={setValue}
        onClose={() => {
          setOpen(false);
          setValue(fixture.value);
        }}
      />
    </>
  );
}

/**
 * One state of C-RecordReportSheet: the button that opens it, and the sheet, closed until then. The
 * specimen holds what is chosen and typed, from the state's own values, so the form can be used;
 * nothing is sent, and closing the sheet puts the state's values back.
 */
function RecordReportSheetSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: RecordReportSheetProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(fixture.reason);
  const [source, setSource] = useState(fixture.source.value);
  const [note, setNote] = useState(fixture.note.value);
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-record-report-sheet-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <RecordReportSheet
        {...fixture}
        open={open}
        onClose={() => {
          setOpen(false);
          setReason(fixture.reason);
          setSource(fixture.source.value);
          setNote(fixture.note.value);
        }}
        reason={reason}
        onReasonChange={setReason}
        source={{ ...fixture.source, value: source, onChange: setSource }}
        note={{ ...fixture.note, value: note, onChange: setNote }}
      />
    </>
  );
}

/**
 * One state of C-ReportSheet: the button that opens it, and the sheet, closed until then. The
 * specimen holds what is chosen and typed, from the state's own values, so the form can be used;
 * nothing is sent, and closing the sheet puts the state's values back.
 */
function ReportSheetSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: ReportSheetProps;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(fixture.reason);
  const [detail, setDetail] = useState(fixture.detail);
  return (
    <>
      <Button
        variant="secondary"
        label={`Open ${state}`}
        testID={`gallery.open-report-sheet-${kebab(state)}`}
        onPress={() => {
          setOpen(true);
        }}
      />
      <ReportSheet
        {...fixture}
        open={open}
        onClose={() => {
          setOpen(false);
          setReason(fixture.reason);
          setDetail(fixture.detail);
        }}
        reason={reason}
        onReasonChange={setReason}
        detail={detail}
        onDetailChange={setDetail}
      />
    </>
  );
}

/**
 * A frame that stands in for a window `width` points wide: outlined, with the gutters such a
 * window has. In a gallery narrower than the frame the gallery's own column is the window, so the
 * frame takes the column, with no outline and no gutters of its own.
 */
function WindowFrame({ width, children }: { width: number; children: ReactNode }): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const column = Math.min(layout.width, size.landingMax.wide) - layout.gutter * 2;
  const fits = column >= width + rule.hairline * 2;
  return (
    <View
      style={
        fits
          ? {
              alignSelf: 'flex-start',
              width: width + rule.hairline * 2,
              paddingHorizontal: width < gutter.narrowBelow ? gutter.narrow : gutter.regular,
              paddingVertical: space.x3,
              borderWidth: rule.hairline,
              borderColor: theme.color.ruleSoft,
            }
          : // The cell's own room at each side is taken back, so the grid is as wide as on a phone.
            { marginHorizontal: -space.x3, width: column }
      }
    >
      {children}
    </View>
  );
}

/**
 * One state of C-IssueGrid in a window frame, holding what is picked and starred. A tap past a
 * limit changes nothing, and the line under the grid says which limit was met.
 */
function IssueGridSpecimen({
  fixture,
  width,
  testID,
}: {
  fixture: IssueGridProps;
  width: number;
  testID: string;
}): JSX.Element {
  const [selectedIds, setSelectedIds] = useState(fixture.selectedIds);
  const [starredIds, setStarredIds] = useState(fixture.starredIds);
  const [limit, setLimit] = useState<'selected' | 'starred' | null>(null);
  const counts = `${String(selectedIds.length)} picked, ${String(starredIds.length)} starred`;
  const most = limit === 'selected' ? fixture.maxSelected : fixture.maxStarred;
  return (
    <WindowFrame width={width}>
      <IssueGrid
        {...fixture}
        testID={testID}
        selectedIds={selectedIds}
        starredIds={starredIds}
        onToggle={(id) => {
          setLimit(null);
          // An issue that is no longer picked keeps no star.
          setStarredIds(starredIds.filter((starred) => starred !== id));
          setSelectedIds(
            selectedIds.includes(id)
              ? selectedIds.filter((selected) => selected !== id)
              : [...selectedIds, id],
          );
        }}
        onToggleStar={(id) => {
          setLimit(null);
          setStarredIds(
            starredIds.includes(id)
              ? starredIds.filter((starred) => starred !== id)
              : [...starredIds, id],
          );
        }}
        onLimit={setLimit}
      />
      <View style={GRID_NOTE}>
        <Text role="caption" tone="secondary">
          {limit === null ? counts : `${counts}. ${String(most)} is the most.`}
        </Text>
      </View>
    </WindowFrame>
  );
}

/** The state of the C-IssueGrid section that is no fixture: `three` in the column of a wide window. */
const GRID_IN_COLUMN = 'threeInColumn';
const GRID_STATES: Readonly<Record<string, IssueGridProps>> = issueGridFixtures.STATES;

/** What an elevation specimen is: a step of the scale, or the colored shadow of one component. */
type Lift = ElevationStep | NamedShadow;

/** The four steps, lowest first, then the three shadows that belong to one component each. */
const ELEVATION_STATES: readonly Lift[] = [
  'flat',
  'raised',
  'card',
  'overlay',
  'brand',
  'run',
  'featured',
];

/** The fill a shadow is seen under and the tone of the words on it. */
const LIFTED: Readonly<
  Record<Lift, { fill: ColorToken; tone: 'primary' | 'onBrand' | 'onAccent' | 'onHero' }>
> = {
  flat: { fill: 'surface', tone: 'primary' },
  raised: { fill: 'surface', tone: 'primary' },
  card: { fill: 'surface', tone: 'primary' },
  overlay: { fill: 'surface', tone: 'primary' },
  brand: { fill: 'brand', tone: 'onBrand' },
  run: { fill: 'accent', tone: 'onAccent' },
  // The flat stand-in for the gradient the featured card is drawn on.
  featured: { fill: 'posterBg', tone: 'onHero' },
};

/** The steps and shadows that lift a card; the others lift a control or a row. */
const CARD_LIFTS: readonly Lift[] = ['card', 'overlay', 'featured'];

function isElevationStep(which: Lift): which is ElevationStep {
  return Object.hasOwn(elevation, which);
}

/**
 * One elevation step or named shadow under a block of the fill it belongs to, with the name of the
 * shadow token it draws. The room under the block is where the shadow falls.
 */
function ElevationSpecimen({ which }: { which: Lift }): JSX.Element {
  const theme = useTheme();
  const lift = useElevation(which);
  const { fill, tone } = LIFTED[which];
  return (
    <View
      testID={`gallery.elevation-${which}`}
      style={[
        {
          marginBottom: space.x8,
          padding: space.x4,
          borderRadius: CARD_LIFTS.includes(which) ? radius.card : radius.control,
          backgroundColor: theme.color[fill],
        },
        lift,
      ]}
    >
      <Text role="label" tone={tone}>
        {`shadow.${isElevationStep(which) ? elevation[which] : which}`}
      </Text>
    </View>
  );
}

/**
 * One state of C-GradientSurface. A featured surface stands on the shadow of the featured card, as
 * the card draws it; the states named for it are drawn with reduced motion on.
 */
function GradientSurfaceSpecimen({
  state,
  fixture,
}: {
  state: string;
  fixture: GradientSurfaceProps;
}): JSX.Element {
  const lift = useElevation('featured');
  const surface = <GradientSurface {...fixture} />;
  const drawn =
    fixture.radius === 'card' ? (
      <View style={[{ marginBottom: space.x8, borderRadius: radius.card }, lift]}>{surface}</View>
    ) : (
      surface
    );
  return gradientSurfaceFixtures.REDUCED_MOTION.includes(state) ? (
    <ReducedMotionOverride value={true}>{drawn}</ReducedMotionOverride>
  ) : (
    drawn
  );
}

const SHEET_STATES: Readonly<Record<string, SheetProps>> = sheetFixtures.STATES;
const DIALOG_STATES: Readonly<Record<string, DialogProps>> = dialogFixtures.STATES;
const TOAST_STATES: Readonly<Record<string, Parameters<typeof showToast>[0]>> =
  toastFixtures.STATES;
const SOURCES_SHEET_STATES: Readonly<Record<string, SourcesSheetProps>> =
  sourcesSheetFixtures.STATES;

/** Every component built so far, in the order of the design system (DS-gallery). */
const GALLERY_SECTIONS: readonly GallerySection[] = [
  shellsSection(),
  section('C-TabBar', 'tab-bar', 'wide', TabBar, tabBarFixtures),
  section('C-Rail', 'rail', 'wide', Rail, railFixtures, (state) =>
    state.startsWith('labeled') ? RAIL_FRAME : null,
  ),
  section('C-VisitorBar', 'visitor-bar', 'wide', VisitorBar, visitorBarFixtures),
  section('C-AppBar', 'app-bar', 'wide', AppBar, appBarFixtures),
  section('C-RightColumn', 'right-column', 'full', SpecimenRightColumn, rightColumnFixtures),
  section('C-Text', 'text', 'wide', Text, textFixtures),
  section('C-Pressable', 'pressable', 'wide', Pressable, pressableFixtures),
  section('C-Icon', 'icon', 'narrow', Icon, iconFixtures),
  section('C-Link', 'link', 'wide', Link, linkFixtures),
  section('C-Rule', 'rule', 'wide', Rule, ruleFixtures),
  section('C-FeedRule', 'feed-rule', 'wide', FeedRule, feedRuleFixtures),
  section('C-Button', 'button', 'wide', Button, buttonFixtures),
  section('C-IconButton', 'icon-button', 'wide', IconButton, iconButtonFixtures),
  section('C-Avatar', 'avatar', 'narrow', Avatar, avatarFixtures),
  section('C-CountBadge', 'count-badge', 'narrow', CountBadge, countBadgeFixtures),
  section('C-Wordmark', 'wordmark', 'wide', Wordmark, wordmarkFixtures),
  section('C-EmptyChair', 'empty-chair', 'wide', EmptyChair, emptyChairFixtures),
  section('C-Notice', 'notice', 'wide', Notice, noticeFixtures),
  section('C-Skeleton', 'skeleton', 'wide', Skeleton, skeletonFixtures),
  section('C-EmptyState', 'empty-state', 'wide', EmptyState, emptyStateFixtures),
  section('C-Screen', 'screen', 'full', Screen, screenFixtures, () => SHELL_FRAME),
  section('C-List', 'list', 'wide', SpecimenList, listFixtures, () => LIST_FRAME),
  pullToRefreshSection(),
  section('C-SystemScreen', 'system-screen', 'full', SystemScreen, systemScreenFixtures, (state) =>
    state === 'longText' ? WINDOW_FRAME : SHELL_FRAME,
  ),
  specimenSection('DS-elevation', 'elevation', ELEVATION_STATES, (state) => {
    const which = ELEVATION_STATES.find((name) => name === state);
    return which === undefined ? null : <ElevationSpecimen which={which} />;
  }),
  fixtureSection<GradientSurfaceProps>(
    'C-GradientSurface',
    'gradient-surface',
    'wide',
    gradientSurfaceFixtures,
    (fixture, state) => <GradientSurfaceSpecimen state={state} fixture={fixture} />,
  ),
  specimenSection('C-Sheet', 'sheet', Object.keys(SHEET_STATES), (state) => {
    const fixture = SHEET_STATES[state];
    return fixture === undefined ? null : <SheetSpecimen state={state} fixture={fixture} />;
  }),
  specimenSection('C-Dialog', 'dialog', Object.keys(DIALOG_STATES), (state) => {
    const fixture = DIALOG_STATES[state];
    return fixture === undefined ? null : <DialogSpecimen state={state} fixture={fixture} />;
  }),
  fixtureSection<PopoverProps>(
    'C-Popover',
    'popover',
    'wide',
    popoverFixtures,
    (fixture, state) => <PopoverSpecimen state={state} fixture={fixture} />,
    POPOVER_ORDER,
  ),
  fixtureSection<MenuProps>('C-Menu', 'menu', 'wide', menuFixtures, (fixture, state) => (
    <MenuSpecimen state={state} fixture={fixture} />
  )),
  section('C-AccountMenu', 'account-menu', 'narrow', AccountMenu, accountMenuFixtures),
  fixtureSection<SignUpPromptProps>(
    'C-SignUpPrompt',
    'sign-up-prompt',
    'wide',
    signUpPromptFixtures,
    (fixture, state) => <SignUpPromptSpecimen state={state} fixture={fixture} />,
  ),
  fixtureSection<RunQuestionProps>(
    'C-RunQuestion',
    'run-question',
    'wide',
    runQuestionFixtures,
    (fixture, state) => <RunQuestionSpecimen state={state} fixture={fixture} />,
  ),
  fixtureSection<RunCelebrationProps>(
    'C-RunCelebration',
    'run-celebration',
    'wide',
    runCelebrationFixtures,
    (fixture, state) => <RunCelebrationSpecimen state={state} fixture={fixture} />,
  ),
  section(
    'C-PendingActionRow',
    'pending-action-row',
    'wide',
    PendingActionRow,
    pendingActionRowFixtures,
  ),
  section('C-Tooltip', 'tooltip', 'wide', Tooltip, tooltipFixtures),
  // A toast is drawn apart from what asks for it, so its specimen is the button that asks.
  specimenSection('C-Toast', 'toast', Object.keys(TOAST_STATES), (state) => {
    const fixture = TOAST_STATES[state];
    return fixture === undefined ? null : (
      <Button
        variant="secondary"
        label={`Show ${state}`}
        testID={`gallery.show-toast-${kebab(state)}`}
        onPress={() => {
          showToast(fixture);
        }}
      />
    );
  }),
  section('C-FormField', 'form-field', 'wide', FormField, formFieldFixtures),
  fixtureSection<TextFieldProps>(
    'C-TextField',
    'text-field',
    'wide',
    textFieldFixtures,
    (fixture) => <TextFieldSpecimen fixture={fixture} />,
  ),
  section('C-ZipField', 'zip-field', 'narrow', ZipField, zipFieldFixtures),
  fixtureSection<SearchFieldProps>(
    'C-SearchField',
    'search-field',
    'wide',
    searchFieldFixtures,
    (fixture) => <SearchFieldSpecimen fixture={fixture} />,
  ),
  fixtureSection<AddressFieldProps>(
    'C-AddressField',
    'address-field',
    'wide',
    addressFieldFixtures,
    (fixture) => <AddressFieldSpecimen fixture={fixture} />,
  ),
  fixtureSection<HandleFieldProps>(
    'C-HandleField',
    'handle-field',
    'wide',
    handleFieldFixtures,
    (fixture) => <HandleFieldSpecimen fixture={fixture} />,
  ),
  fixtureSection<CodeFieldProps>(
    'C-CodeField',
    'code-field',
    'full',
    codeFieldFixtures,
    (fixture) => <CodeFieldSpecimen fixture={fixture} />,
  ),
  fixtureSection<SelectProps>('C-Select', 'select', 'wide', selectFixtures, (fixture) => (
    <SelectSpecimen fixture={fixture} />
  )),
  fixtureSection<CheckboxProps>('C-Checkbox', 'checkbox', 'wide', checkboxFixtures, (fixture) => (
    <CheckboxSpecimen fixture={fixture} />
  )),
  fixtureSection<RadioProps>('C-Radio', 'radio', 'wide', radioFixtures, (fixture, state) => (
    <RadioSpecimen state={state} fixture={fixture} />
  )),
  fixtureSection<RadioGroupProps>(
    'C-RadioGroup',
    'radio-group',
    'wide',
    radioGroupFixtures,
    (fixture) => <RadioGroupSpecimen fixture={fixture} />,
  ),
  fixtureSection<SwitchProps>('C-Switch', 'switch', 'wide', switchFixtures, (fixture) => (
    <SwitchSpecimen fixture={fixture} />
  )),
  fixtureSection<SegmentedControlProps>(
    'C-SegmentedControl',
    'segmented-control',
    'wide',
    segmentedControlFixtures,
    (fixture) => <SegmentedControlSpecimen fixture={fixture} />,
  ),
  fixtureSection<TabsProps>('C-Tabs', 'tabs', 'wide', tabsFixtures, (fixture) => (
    <TabsSpecimen fixture={fixture} />
  )),
  fixtureSection<ChipProps>('C-Chip', 'chip', 'narrow', chipFixtures, (fixture) => (
    <ChipSpecimen fixture={fixture} />
  )),
  section('C-Progress', 'progress', 'wide', Progress, progressFixtures),
  fixtureSection<StickyFooterProps>(
    'C-StickyFooter',
    'sticky-footer',
    'wide',
    stickyFooterFixtures,
    (fixture) => <StickyFooterSpecimen fixture={fixture} />,
  ),
  section('C-SectionHeader', 'section-header', 'wide', SectionHeader, sectionHeaderFixtures),
  section('C-ListRow', 'list-row', 'wide', ListRow, listRowFixtures),
  section('C-PersonRow', 'person-row', 'wide', PersonRow, personRowFixtures),
  section('C-QuietRow', 'quiet-row', 'wide', QuietRow, quietRowFixtures),
  section('C-OfficeRow', 'office-row', 'wide', OfficeRow, officeRowFixtures),
  section('C-FactRow', 'fact-row', 'wide', FactRow, factRowFixtures),
  // In the column a screen gives it, so a wide window shows every column and a phone scrolls.
  fixtureSection<TableProps>('C-Table', 'table', 'full', tableFixtures, (fixture) => (
    <WindowFrame width={COLUMN_WINDOW}>
      <Table {...fixture} />
    </WindowFrame>
  )),
  // A tag is one line that is never cut: its longest label needs more than a narrow cell.
  section('C-Tag', 'tag', 'wide', Tag, tagFixtures),
  section('C-Flag', 'flag', 'narrow', Flag, flagFixtures),
  section(
    'C-ConfidenceBadge',
    'confidence-badge',
    'narrow',
    ConfidenceBadge,
    confidenceBadgeFixtures,
  ),
  section('C-SourceLink', 'source-link', 'wide', SourceLink, sourceLinkFixtures),
  specimenSection('C-SourcesSheet', 'sources-sheet', Object.keys(SOURCES_SHEET_STATES), (state) => {
    const fixture = SOURCES_SHEET_STATES[state];
    return fixture === undefined ? null : <SourcesSheetSpecimen state={state} fixture={fixture} />;
  }),
  fixtureSection<FieldProofSheetProps>(
    'C-FieldProofSheet',
    'field-proof-sheet',
    'wide',
    fieldProofSheetFixtures,
    (fixture, state) => <FieldProofSheetSpecimen state={state} fixture={fixture} />,
  ),
  section('C-Prose', 'prose', 'full', Prose, proseFixtures),
  section('C-PhotoCredit', 'photo-credit', 'narrow', PhotoCredit, photoCreditFixtures),
  section('C-StatRow', 'stat-row', 'wide', StatRow, statRowFixtures),
  section('C-FilingTimeline', 'filing-timeline', 'wide', FilingTimeline, filingTimelineFixtures),
  section('C-BigNumber', 'big-number', 'wide', BigNumber, bigNumberFixtures),
  section('C-DealLine', 'deal-line', 'wide', DealLine, dealLineFixtures),
  section('C-Meter', 'meter', 'wide', Meter, meterFixtures),
  section('C-MeterInputs', 'meter-inputs', 'wide', MeterInputs, meterInputsFixtures),
  fixtureSection<WinPathProps>('C-WinPath', 'win-path', 'full', winPathFixtures, (fixture) => (
    <WinPathSpecimen fixture={fixture} />
  )),
  fixtureSection<PositionSummaryProps>(
    'C-PositionSummary',
    'position-summary',
    'full',
    positionSummaryFixtures,
    (fixture) => <PositionSummarySpecimen fixture={fixture} />,
  ),
  section('C-DeadlineRing', 'deadline-ring', 'narrow', DeadlineRing, deadlineRingFixtures),
  section('C-DeadlineBlock', 'deadline-block', 'wide', DeadlineBlock, deadlineBlockFixtures),
  section('C-DeadlineLine', 'deadline-line', 'wide', DeadlineLine, deadlineLineFixtures),
  section('C-LeanBar', 'lean-bar', 'wide', LeanBar, leanBarFixtures),
  {
    id: 'C-IssueTile',
    slug: 'issue-tile',
    cell: 'wide',
    states: [...Object.keys(TILE_STATES), EVERY_TILE],
    preview: issueTileFixtures.PREVIEW,
    ground: issueTileFixtures.GROUND,
    frame: () => null,
    render: (state) => {
      if (state === EVERY_TILE) {
        return <IssueTileStrip />;
      }
      const fixture = TILE_STATES[state];
      return fixture === undefined ? null : <IssueTile {...fixture} />;
    },
  },
  fixtureSection<IssueChipProps>(
    'C-IssueChip',
    'issue-chip',
    'wide',
    issueChipFixtures,
    (fixture) => <IssueChipSpecimen fixture={fixture} />,
  ),
  {
    id: 'C-IssueGrid',
    slug: 'issue-grid',
    cell: 'full',
    states: [...Object.keys(GRID_STATES), GRID_IN_COLUMN],
    preview: issueGridFixtures.PREVIEW,
    ground: issueGridFixtures.GROUND,
    frame: () => null,
    render: (state) => {
      // The same picks in a wide window's column, under ids of its own.
      const inColumn = state === GRID_IN_COLUMN;
      const fixture = GRID_STATES[inColumn ? 'three' : state];
      return fixture === undefined ? null : (
        <IssueGridSpecimen
          fixture={fixture}
          width={inColumn ? COLUMN_WINDOW : PHONE_WINDOW}
          testID={inColumn ? 'gallery.issue-grid-three-in-column' : fixture.testID}
        />
      );
    },
  },
  fixtureSection<ChipRowProps>('C-ChipRow', 'chip-row', 'wide', chipRowFixtures, (fixture) => (
    <ChipRowSpecimen fixture={fixture} />
  )),
  section('C-OfficeTile', 'office-tile', 'narrow', OfficeTile, officeTileFixtures),
  section('C-ProfileHeader', 'profile-header', 'wide', ProfileHeader, profileHeaderFixtures),
  section(
    'C-CandidateHeader',
    'candidate-header',
    'wide',
    CandidateHeader,
    candidateHeaderFixtures,
  ),
  section('C-MapCard', 'map-card', 'wide', MapCard, mapCardFixtures),
  fixtureSection<LeavePopoverProps>(
    'C-LeavePopover',
    'leave-popover',
    'wide',
    leavePopoverFixtures,
    (fixture, state) => <LeavePopoverSpecimen state={state} fixture={fixture} />,
  ),
  // A card is as wide as its canvas, which a cell of a column's width cannot hold.
  fixtureSection<CardShellProps>(
    'C-CardShell',
    'card-shell',
    'full',
    cardShellFixtures,
    (fixture) => (
      <CardSpecimen>
        <CardShell {...fixture} />
      </CardSpecimen>
    ),
  ),
  actionRowSection(),
  fixtureSection<FollowButtonProps>(
    'C-FollowButton',
    'follow-button',
    'wide',
    followButtonFixtures,
    (fixture) => <FollowButtonSpecimen fixture={fixture} />,
  ),
  fixtureSection<OfficeCardProps>(
    'C-OfficeCard',
    'office-card',
    'full',
    officeCardFixtures,
    (fixture) => <OfficeCardSpecimen fixture={fixture} />,
  ),
  fixtureSection<DeadlineCardProps>(
    'C-DeadlineCard',
    'deadline-card',
    'full',
    deadlineCardFixtures,
    (fixture) => <DeadlineCardSpecimen fixture={fixture} />,
  ),
  fixtureSection<FilingCardProps>(
    'C-FilingCard',
    'filing-card',
    'full',
    filingCardFixtures,
    (fixture) => <FilingCardSpecimen fixture={fixture} />,
  ),
  // Each state in a row of its own, as wide as the gallery's column: the pager buttons stand
  // outside the box.
  fixtureSection<SpotlightCarouselProps>(
    'C-SpotlightCarousel',
    'spotlight-carousel',
    'full',
    spotlightCarouselFixtures,
    (fixture) => <SpotlightCarouselSpecimen fixture={fixture} />,
  ),
  fixtureSection<PromptCardProps>(
    'C-PromptCard',
    'prompt-card',
    'full',
    promptCardFixtures,
    (fixture) => (
      <CardSpecimen>
        <PromptCard {...fixture} />
      </CardSpecimen>
    ),
  ),
  fixtureSection<PostCardProps>('C-PostCard', 'post-card', 'full', postCardFixtures, (fixture) => (
    <PostCardSpecimen fixture={fixture} />
  )),
  section('C-RepostHeader', 'repost-header', 'wide', RepostHeader, repostHeaderFixtures),
  // In the feed the module is as wide as a card, which a cell of a column's width cannot hold.
  fixtureSection<SuggestedFollowsProps>(
    'C-SuggestedFollows',
    'suggested-follows',
    'full',
    suggestedFollowsFixtures,
    (fixture) => <SuggestedFollowsSpecimen fixture={fixture} />,
  ),
  // The pill stands at the top of what holds it: each state is drawn in a frame of its own.
  section(
    'C-NewPostsPill',
    'new-posts-pill',
    'wide',
    NewPostsPill,
    newPostsPillFixtures,
    () => PILL_FRAME,
  ),
  section('C-FeedEnd', 'feed-end', 'wide', FeedEnd, feedEndFixtures),
  // The pictures and the clip are in the web app's public folder: a phone shows the flat colors.
  fixtureSection<MediaCarouselProps>(
    'C-MediaCarousel',
    'media-carousel',
    'wide',
    mediaCarouselFixtures,
    (fixture) => <MediaCarouselSpecimen fixture={fixture} />,
  ),
  fixtureSection<VideoPlayerProps>(
    'C-VideoPlayer',
    'video-player',
    'wide',
    videoPlayerFixtures,
    (fixture, state) => <VideoPlayerSpecimen state={state} fixture={fixture} />,
  ),
  mediaGridSection(),
  fixtureSection<PostStateBlockProps>(
    'C-PostStateBlock',
    'post-state-block',
    'full',
    postStateBlockFixtures,
    (fixture) => <PostStateBlockSpecimen fixture={fixture} />,
  ),
  section('C-UploadProgress', 'upload-progress', 'wide', UploadProgress, uploadProgressFixtures),
  // The pictures are in the web app's public folder: a phone shows the well under the frame.
  fixtureSection<CropperProps>('C-Cropper', 'cropper', 'wide', cropperFixtures, (fixture) => (
    <CropperSpecimen fixture={fixture} />
  )),
  section('C-DropZone', 'drop-zone', 'wide', DropZone, dropZoneFixtures, () => DROP_FRAME),
  section('C-MediaStrip', 'media-strip', 'wide', MediaStrip, mediaStripFixtures),
  section('C-Slider', 'slider', 'narrow', Slider, sliderFixtures),
  section('C-PageDots', 'page-dots', 'narrow', PageDots, pageDotsFixtures),
  section(
    'C-AttachmentPreview',
    'attachment-preview',
    'narrow',
    AttachmentPreview,
    attachmentPreviewFixtures,
  ),
  fixtureSection<ComposerProps>('C-Composer', 'composer', 'wide', composerFixtures, (fixture) => (
    <ComposerSpecimen fixture={fixture} />
  )),
  section('C-CommentRow', 'comment-row', 'wide', CommentRow, commentRowFixtures),
  section('C-AvatarStack', 'avatar-stack', 'narrow', AvatarStack, avatarStackFixtures),
  section(
    'C-NotificationRow',
    'notification-row',
    'wide',
    NotificationRow,
    notificationRowFixtures,
  ),
  section(
    'C-ConversationRow',
    'conversation-row',
    'wide',
    ConversationRow,
    conversationRowFixtures,
  ),
  messageBubbleSection(),
  fixtureSection<SharedItemCardProps>(
    'C-SharedItemCard',
    'shared-item-card',
    'wide',
    sharedItemCardFixtures,
    (fixture, state) =>
      // Inside a message the card takes its share of the thread's width.
      state === 'insideMessage' ? (
        <View style={THREAD_FRAME}>
          <View style={CARD_IN_MESSAGE}>
            <SharedItemCard {...fixture} />
          </View>
        </View>
      ) : (
        <SharedItemCard {...fixture} />
      ),
  ),
  fixtureSection<ReportSheetProps>(
    'C-ReportSheet',
    'report-sheet',
    'wide',
    reportSheetFixtures,
    (fixture, state) => <ReportSheetSpecimen state={state} fixture={fixture} />,
  ),
  fixtureSection<TagPickerProps>(
    'C-TagPicker',
    'tag-picker',
    'wide',
    tagPickerFixtures,
    (fixture) => <TagPickerSpecimen fixture={fixture} />,
  ),
  mapSheetSection(),
  fixtureSection<FilterSheetProps>(
    'C-FilterSheet',
    'filter-sheet',
    'wide',
    filterSheetFixtures,
    (fixture, state) => <FilterSheetSpecimen state={state} fixture={fixture} />,
  ),
  section('C-ChecklistStep', 'checklist-step', 'wide', ChecklistStep, checklistStepFixtures),
  section(
    'C-ElectionOfficeRow',
    'election-office-row',
    'wide',
    ElectionOfficeRow,
    electionOfficeRowFixtures,
  ),
  section('C-EligibilityRow', 'eligibility-row', 'wide', EligibilityRow, eligibilityRowFixtures),
  section(
    'C-PetitionTracker',
    'petition-tracker',
    'wide',
    PetitionTracker,
    petitionTrackerFixtures,
  ),
  section('C-CalendarList', 'calendar-list', 'wide', CalendarList, calendarListFixtures),
  // The bar runs from edge to edge of the window.
  fixtureSection<GetAppBarProps>(
    'C-GetAppBar',
    'get-app-bar',
    'full',
    getAppBarFixtures,
    (fixture) => <GetAppBarSpecimen fixture={fixture} />,
  ),
  fixtureSection<NudgeProps>('C-Nudge', 'nudge', 'full', nudgeFixtures, (fixture) => (
    <NudgeSpecimen fixture={fixture} />
  )),
  fixtureSection<QrCodeProps>('C-QrCode', 'qr-code', 'wide', qrCodeFixtures, (fixture) => (
    <QrCodeSpecimen fixture={fixture} />
  )),
  fixtureSection<QrPopoverProps>(
    'C-QrPopover',
    'qr-popover',
    'wide',
    qrPopoverFixtures,
    (fixture, state) => <QrPopoverSpecimen state={state} fixture={fixture} />,
  ),
  // No store's artwork is committed yet (OI-store-badges), so every state draws nothing: the
  // heading says so until the artwork is there.
  section(
    'C-StoreBadges (no artwork committed)',
    'store-badges',
    'wide',
    StoreBadges,
    storeBadgesFixtures,
  ),
  section('C-GetAppCard', 'get-app-card', 'wide', GetAppCard, getAppCardFixtures),
  section('C-DeadlineLedger', 'deadline-ledger', 'wide', DeadlineLedger, deadlineLedgerFixtures),
  // A banner runs from edge to edge of what holds it.
  section('C-Banner', 'banner', 'full', Banner, bannerFixtures),
  section<HeldMediaProps>('C-HeldMedia', 'held-media', 'wide', HeldMedia, heldMediaFixtures),
  section('C-SwipeRow', 'swipe-row', 'wide', SwipeRow, swipeRowFixtures),
  section('C-Pill', 'pill', 'narrow', Pill, pillFixtures),
  // A hero and a featured card stand on the page's ground, never inside a card.
  section('C-Hero', 'hero', 'full', Hero, heroFixtures),
  section('C-FeaturedCard', 'featured-card', 'wide', FeaturedCard, featuredCardFixtures),
  // In the row of tiles a page gives it: two in a row, a wide or a split one across it.
  fixtureSection<FactTileProps>('C-FactTile', 'fact-tile', 'wide', factTileFixtures, (fixture) => (
    <FactTiles>
      <FactTile {...fixture} />
    </FactTiles>
  )),
  section('GroupCard', 'group-card', 'wide', GroupCard, groupCardFixtures),
  section('C-ProgressRing', 'progress-ring', 'narrow', ProgressRing, progressRingFixtures),
  section('C-ProgressCard', 'progress-card', 'wide', ProgressCard, progressCardFixtures),
  // The Funding components. The section is one column of long-form width, so it takes the gallery's.
  section('C-FundingSection', 'funding-section', 'full', FundingSection, fundingSectionFixtures),
  section('C-FundingPeriod', 'funding-period', 'wide', FundingPeriod, fundingPeriodFixtures),
  section(
    'C-MoneyGroupHeading',
    'money-group-heading',
    'wide',
    MoneyGroupHeading,
    moneyGroupHeadingFixtures,
  ),
  // A row a deep link names takes the focus when a screen mounts it; a gallery cell takes none.
  fixtureSection<MoneyRowProps>('C-MoneyRow', 'money-row', 'wide', moneyRowFixtures, (fixture) => (
    <MoneyRow {...fixture} focused={false} />
  )),
  fixtureSection<MoneyRowDetailProps>(
    'C-MoneyRowDetail',
    'money-row-detail',
    'wide',
    moneyRowDetailFixtures,
    (fixture, state) => <MoneyRowDetailSpecimen state={state} fixture={fixture} />,
  ),
  section('C-ReceiptLinks', 'receipt-links', 'wide', ReceiptLinks, receiptLinksFixtures),
  section('C-FundingFooter', 'funding-footer', 'wide', FundingFooter, fundingFooterFixtures),
  section('C-CampaignTotals', 'campaign-totals', 'full', CampaignTotals, campaignTotalsFixtures),
  section('C-CampaignMoney', 'campaign-money', 'wide', CampaignMoney, campaignMoneyFixtures),
  section('C-GiftFigures', 'gift-figures', 'wide', GiftFigures, giftFiguresFixtures),
  section('C-MoneyHistory', 'money-history', 'wide', MoneyHistory, moneyHistoryFixtures),
  section('C-OutsideTotals', 'outside-totals', 'wide', OutsideTotals, outsideTotalsFixtures),
  section('C-RaceMoney', 'race-money', 'full', RaceMoney, raceMoneyFixtures),
  section('C-SeatMoney', 'seat-money', 'full', SeatMoney, seatMoneyFixtures),
  section('C-RaceOutside', 'race-outside', 'wide', RaceOutside, raceOutsideFixtures),
  section('C-TrackRecord', 'track-record', 'wide', TrackRecord, trackRecordFixtures),
  section('C-FundingPointer', 'funding-pointer', 'wide', FundingPointer, fundingPointerFixtures),
  section('C-UnderReview', 'under-review', 'wide', UnderReview, underReviewFixtures),
  // The committee, dispute and method components.
  section(
    'C-CommitteeHeader',
    'committee-header',
    'wide',
    CommitteeHeader,
    committeeHeaderFixtures,
  ),
  section('C-CommitteeFacts', 'committee-facts', 'wide', CommitteeFacts, committeeFactsFixtures),
  // The tables take the width of a page's one column.
  section(
    'C-CommitteeTotals',
    'committee-totals',
    'full',
    CommitteeTotals,
    committeeTotalsFixtures,
  ),
  fixtureSection<BasisSheetProps>(
    'C-BasisSheet',
    'basis-sheet',
    'wide',
    basisSheetFixtures,
    (fixture, state) => <BasisSheetSpecimen state={state} fixture={fixture} />,
  ),
  fixtureSection<RecordReportSheetProps>(
    'C-RecordReportSheet',
    'record-report-sheet',
    'wide',
    recordReportSheetFixtures,
    (fixture, state) => <RecordReportSheetSpecimen state={state} fixture={fixture} />,
  ),
  section('C-LabelChangeRow', 'label-change-row', 'wide', LabelChangeRow, labelChangeRowFixtures),
  section('C-MethodSection', 'method-section', 'full', MethodSection, methodSectionFixtures),
  section('C-MethodTable', 'method-table', 'full', MethodTable, methodTableFixtures),
  // The Record components. A family's side line opens its rule only when it is pressed.
  section('C-FamilyLines', 'family-lines', 'wide', FamilyLines, familyLinesFixtures),
  // A row a deep link names takes the focus when a screen mounts it; a gallery cell takes none.
  fixtureSection<VoteRowProps>('C-VoteRow', 'vote-row', 'wide', voteRowFixtures, (fixture) => (
    <VoteRow {...fixture} focused={false} />
  )),
  fixtureSection<VoteRowDetailProps>(
    'C-VoteRowDetail',
    'vote-row-detail',
    'wide',
    voteRowDetailFixtures,
    (fixture, state) => <VoteRowDetailSpecimen state={state} fixture={fixture} />,
  ),
  section('C-PartyTallies', 'party-tallies', 'wide', PartyTallies, partyTalliesFixtures),
  section('C-LargerBills', 'larger-bills', 'wide', LargerBills, largerBillsFixtures),
  section('C-OwnWords', 'own-words', 'wide', OwnWords, ownWordsFixtures),
  section('C-ReplyBlock', 'reply-block', 'wide', ReplyBlock, replyBlockFixtures),
  // The section and its parts. A line that names what could not be checked opens when pressed.
  section('C-RecordSection', 'record-section', 'full', RecordSection, recordSectionFixtures),
  section('C-RecordSummary', 'record-summary', 'wide', RecordSummary, recordSummaryFixtures),
  section('C-RecordTopic', 'record-topic', 'wide', RecordTopic, recordTopicFixtures),
  section(
    'C-CompositionLine',
    'composition-line',
    'wide',
    CompositionLine,
    compositionLineFixtures,
  ),
  section('C-RecordFooters', 'record-footers', 'wide', RecordFooters, recordFootersFixtures),
  section('C-RecordCoverage', 'record-coverage', 'wide', RecordCoverage, recordCoverageFixtures),
  section('C-TopicMoneyLine', 'topic-money-line', 'wide', TopicMoneyLine, topicMoneyLineFixtures),
  fixtureSection<ReplyEditorProps>(
    'C-ReplyEditor',
    'reply-editor',
    'wide',
    replyEditorFixtures,
    (fixture, state) => <ReplyEditorSpecimen state={state} fixture={fixture} />,
  ),
  section('C-RecordPointer', 'record-pointer', 'wide', RecordPointer, recordPointerFixtures),
];

type ControlOption<T> = { value: T; label: string; testID: string };

const THEME_OPTIONS: readonly ControlOption<ThemeChoice>[] = [
  { value: 'system', label: 'System', testID: 'gallery.theme-system' },
  { value: 'light', label: 'Light', testID: 'gallery.theme-light' },
  { value: 'dark', label: 'Dark', testID: 'gallery.theme-dark' },
];

const TEXT_OPTIONS: readonly ControlOption<TextScale>[] = [
  { value: 1, label: '100%', testID: 'gallery.text-100' },
  { value: 1.3, label: '130%', testID: 'gallery.text-130' },
];

const MOTION_OPTIONS: readonly ControlOption<boolean | null>[] = [
  { value: null, label: 'System', testID: 'gallery.motion-system' },
  { value: true, label: 'Reduced', testID: 'gallery.motion-reduced' },
];

const CONTROLS: ViewStyle = { marginTop: space.x4, gap: space.x2 };
const CONTROL_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
// One column for the three labels, wide enough for the longest at 130% text, so the buttons line up.
const CONTROL_LABEL: ViewStyle = { minWidth: size.railIcon };
const CONTROL_BUTTONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  flexShrink: 1,
  gap: space.x2,
};
const HEADER_RULE: ViewStyle = { marginVertical: space.x6 };
const CELLS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x4,
  marginTop: space.x3,
  marginBottom: space.x8,
};

/** One control of the header: its label and a small button for each value, the chosen one in ink. */
function ControlRow<T>({
  label,
  options,
  selected,
  onSelect,
}: {
  label: string;
  options: readonly ControlOption<T>[];
  selected: T;
  onSelect: (value: T) => void;
}): JSX.Element {
  return (
    <View style={CONTROL_ROW}>
      <View style={CONTROL_LABEL}>
        <Text role="eyebrow">{label}</Text>
      </View>
      <View style={CONTROL_BUTTONS}>
        {options.map((option) => (
          <Button
            key={option.testID}
            variant={option.value === selected ? 'primary' : 'secondary'}
            size="sm"
            label={option.label}
            selected={option.value === selected}
            testID={option.testID}
            onPress={() => {
              onSelect(option.value);
            }}
          />
        ))}
      </View>
    </View>
  );
}

/** One specimen: the state's name over the component, on the ground the state is made for. */
function Cell({ entry, state }: { entry: GallerySection; state: string }): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const preview = entry.preview[state];
  const specimen = entry.render(state);
  const frame = entry.frame(state);
  const wide = layout.breakpoint === 'compact' ? '100%' : size.rightColumn;
  const ground = theme.color[entry.ground[state] ?? 'bg'];
  return (
    <View
      style={{
        width:
          entry.cell === 'full' ? '100%' : entry.cell === 'narrow' ? size.rightColumn / 2 : wide,
      }}
      testID={`gallery.cell-${entry.slug}-${kebab(state)}`}
    >
      <Text role="meta" tone="secondary">
        {state}
      </Text>
      <View
        style={
          frame === null
            ? {
                marginTop: space.x2,
                padding: space.x3,
                minHeight: size.target,
                justifyContent: 'center',
                backgroundColor: ground,
              }
            : {
                // A frame stands in for the window: a row of the given height, outlined so its
                // edges show, with no room of its own around the specimen.
                marginTop: space.x2,
                height: frame,
                flexDirection: 'row',
                borderWidth: rule.hairline,
                borderColor: theme.color.rule,
                backgroundColor: ground,
              }
        }
      >
        {preview === undefined ? (
          specimen
        ) : (
          <InteractionPreview state={preview}>{specimen}</InteractionPreview>
        )}
      </View>
    </View>
  );
}

const LIVE_CELL: ViewStyle = { marginTop: space.x4 };

/** A live specimen: its name over it, on the page's ground, as a cell draws a state. */
function LiveCell({ live }: { live: NonNullable<GallerySection['live']> }): JSX.Element {
  const theme = useTheme();
  return (
    <View style={LIVE_CELL} testID={live.testID}>
      <Text role="meta" tone="secondary">
        {live.label}
      </Text>
      <View style={{ marginTop: space.x2, padding: space.x3, backgroundColor: theme.color.bg }}>
        {live.render()}
      </View>
    </View>
  );
}

/** One component: its id, the number of its states, a cell for each of them and its live specimen. */
function Section({ entry }: { entry: GallerySection }): JSX.Element {
  const count = entry.states.length;
  return (
    <View>
      <Text role="heading" heading={2}>
        {entry.id}
      </Text>
      <Text role="caption" tone="secondary">
        {count === 1 ? '1 state' : `${String(count)} states`}
      </Text>
      <View style={CELLS}>
        {entry.states.map((state) => (
          <Cell key={state} entry={entry} state={state} />
        ))}
      </View>
      {entry.live === undefined ? null : <LiveCell live={entry.live} />}
    </View>
  );
}

type GalleryPageProps = {
  theme: ThemeChoice;
  textScale: TextScale;
  reducedMotion: boolean | null;
  only: string | null;
  onTheme: (value: ThemeChoice) => void;
  onTextScale: (value: TextScale) => void;
  onReducedMotion: (value: boolean | null) => void;
};

/** The header with its three controls, then the sections. Drawn inside the gallery's own theme. */
function GalleryPage({
  theme,
  textScale,
  reducedMotion,
  only,
  onTheme,
  onTextScale,
  onReducedMotion,
}: GalleryPageProps): JSX.Element {
  const layout = useBreakpoint();
  const headingRef = useRef<TextInstance>(null);
  // A specimen that focuses its title when it mounts would keep the focus and leave the page
  // scrolled down to it. The page's heading takes the focus from it, which brings the top back
  // into view, and lets it go, so the page opens as it does without such a specimen.
  useEffect(() => {
    // Neither member is on every platform's implementation, whatever the types say.
    const heading: { focus?: () => void; blur?: () => void } | null = headingRef.current;
    if (heading === null) return;
    if (typeof heading.focus === 'function') heading.focus();
    if (typeof heading.blur === 'function') heading.blur();
  }, []);
  const sections =
    only === null ? GALLERY_SECTIONS : GALLERY_SECTIONS.filter((entry) => entry.slug === only);
  return (
    <>
      {/* The gallery draws no bar: the top inset keeps its heading clear of the status bar. */}
      <AppBarInset />
      <ScrollView
        testID="gallery.scroll"
        // As in C-Screen: a press on a specimen's button reaches it while a field has the keyboard up.
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          alignSelf: 'center',
          width: '100%',
          maxWidth: size.landingMax.wide,
          paddingHorizontal: layout.gutter,
          paddingTop: space.x6,
          paddingBottom: space.x12,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View role="main">
          <Text ref={headingRef} role="title" heading={1}>
            Gallery
          </Text>
          <View style={CONTROLS}>
            <ControlRow label="Theme" options={THEME_OPTIONS} selected={theme} onSelect={onTheme} />
            <ControlRow
              label="Text"
              options={TEXT_OPTIONS}
              selected={textScale}
              onSelect={onTextScale}
            />
            <ControlRow
              label="Motion"
              options={MOTION_OPTIONS}
              selected={reducedMotion}
              onSelect={onReducedMotion}
            />
          </View>
          <View style={HEADER_RULE}>
            <Rule variant="strong" />
          </View>
          {only !== null && sections.length === 0 ? (
            <Text role="body">{`No component named ${only}.`}</Text>
          ) : (
            sections.map((entry) => <Section key={entry.slug} entry={entry} />)
          )}
        </View>
      </ScrollView>
      {/* The gallery's own theme, text size and motion reach a toast only when it is drawn here. */}
      <ToastOutlet place="screen" />
    </>
  );
}

/**
 * The development gallery (DS-gallery): every component built so far in every state of its
 * fixtures, with controls for the theme, the text scale and reduced motion. It fetches nothing and
 * never ships to users, so its own labels are English.
 */
export function GalleryScreen({
  initialTheme,
  initialTextScale,
  initialReducedMotion,
  only,
}: GalleryScreenProps): JSX.Element | null {
  const [theme, setTheme] = useState(initialTheme);
  const [textScale, setTextScale] = useState(initialTextScale);
  const [reducedMotion, setReducedMotion] = useState(initialReducedMotion);
  // C-PullToRefresh and C-MapSheet draw with the gesture library, which loads on its own (D-448):
  // the gallery draws once it has, so every specimen is there when the page is.
  const gestureParts = useGestureParts(true);
  if (gestureParts === null) return null;
  return (
    <ThemeProvider choice={theme} textScale={textScale}>
      <ReducedMotionOverride value={reducedMotion}>
        <GalleryPage
          theme={theme}
          textScale={textScale}
          reducedMotion={reducedMotion}
          only={only}
          onTheme={setTheme}
          onTextScale={setTextScale}
          onReducedMotion={setReducedMotion}
        />
      </ReducedMotionOverride>
    </ThemeProvider>
  );
}
