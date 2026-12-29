import { ActivityIcon } from './activity';
import { ActivityFilledIcon } from './activity-filled';
import { AlignCenterIcon } from './align-center';
import { AlignLeftIcon } from './align-left';
import { AlignRightIcon } from './align-right';
import { ArrowIcon } from './arrow';
import { ArrowLeftIcon } from './arrow-left';
import { BackIcon } from './back';
import { BlockIcon } from './block';
import { BookmarkIcon } from './bookmark';
import { BookmarkFilledIcon } from './bookmark-filled';
import { CalendarIcon } from './calendar';
import { CameraIcon } from './camera';
import { CheckIcon } from './check';
import { ChevronDownIcon } from './chevron-down';
import { ChevronRightIcon } from './chevron-right';
import { ChevronUpIcon } from './chevron-up';
import { ClockIcon } from './clock';
import { CloseIcon } from './close';
import { CoinsIcon } from './coins';
import { CollapseIcon } from './collapse';
import { CommentIcon } from './comment';
import { DocIcon } from './doc';
import type { IconComponent } from './draw';
import { EditIcon } from './edit';
import { ErrorIcon } from './error';
import { ExpandIcon } from './expand';
import { ExploreIcon } from './explore';
import { ExploreFilledIcon } from './explore-filled';
import { FilterIcon } from './filter';
import { GlobeIcon } from './globe';
import { GridIcon } from './grid';
import { HeartIcon } from './heart';
import { HeartFilledIcon } from './heart-filled';
import { HomeIcon } from './home';
import { HomeFilledIcon } from './home-filled';
import { ImageIcon } from './image';
import { InfoIcon } from './info';
import { KeyIcon } from './key';
import { LayersIcon } from './layers';
import { LinkIcon } from './link';
import { LockIcon } from './lock';
import { MapIcon } from './map';
import { ChatsIcon } from './chats';
import { ChatsFilledIcon } from './chats-filled';
import { MessagesIcon } from './messages';
import { MinusIcon } from './minus';
import { MoreIcon } from './more';
import { MoveIcon } from './move';
import { MuteIcon } from './mute';
import { NearIcon } from './near';
import { PeopleIcon } from './people';
import { PinIcon } from './pin';
import { PlayIcon } from './play';
import { PlayFilledIcon } from './play-filled';
import { PlusIcon } from './plus';
import { ProfileIcon } from './profile';
import { ProfileFilledIcon } from './profile-filled';
import { QrIcon } from './qr';
import { ReportIcon } from './report';
import { RepostIcon } from './repost';
import { SearchIcon } from './search';
import { SendIcon } from './send';
import { SettingsIcon } from './settings';
import { ShareIcon } from './share';
import { SlidesIcon } from './slides';
import { SmileIcon } from './smile';
import { SoundIcon } from './sound';
import { StarIcon } from './star';
import { StarFilledIcon } from './star-filled';
import { TagIcon } from './tag';
import { TextIcon } from './text';
import { TrashIcon } from './trash';
import { TurnLeftIcon } from './turn-left';
import { TurnRightIcon } from './turn-right';
import { WarningIcon } from './warning';
import { SortIcon } from './sort';
import { LogOutIcon } from './log-out';
import { MoonIcon } from './moon';
import { ExternalIcon } from './external';
import { HelpIcon } from './help';
import { VolunteerIcon } from './volunteer';

/** The interface icons of C-Icon, in the order of its set: every icon is project-owned SVG (D-160). */
export const ICONS = {
  // Tab bar and rail
  home: HomeIcon,
  homeFilled: HomeFilledIcon,
  explore: ExploreIcon,
  exploreFilled: ExploreFilledIcon,
  plus: PlusIcon,
  activity: ActivityIcon,
  activityFilled: ActivityFilledIcon,
  profile: ProfileIcon,
  profileFilled: ProfileFilledIcon,
  messages: MessagesIcon,
  chats: ChatsIcon,
  chatsFilled: ChatsFilledIcon,
  // Post actions and video
  heart: HeartIcon,
  heartFilled: HeartFilledIcon,
  comment: CommentIcon,
  repost: RepostIcon,
  share: ShareIcon,
  bookmark: BookmarkIcon,
  bookmarkFilled: BookmarkFilledIcon,
  play: PlayIcon,
  playFilled: PlayFilledIcon,
  sound: SoundIcon,
  mute: MuteIcon,
  // Navigation and controls
  back: BackIcon,
  chevronRight: ChevronRightIcon,
  chevronDown: ChevronDownIcon,
  chevronUp: ChevronUpIcon,
  more: MoreIcon,
  close: CloseIcon,
  check: CheckIcon,
  arrow: ArrowIcon,
  send: SendIcon,
  minus: MinusIcon,
  search: SearchIcon,
  filter: FilterIcon,
  settings: SettingsIcon,
  sort: SortIcon,
  moon: MoonIcon,
  logOut: LogOutIcon,
  external: ExternalIcon,
  edit: EditIcon,
  trash: TrashIcon,
  lock: LockIcon,
  key: KeyIcon,
  doc: DocIcon,
  link: LinkIcon,
  tag: TagIcon,
  camera: CameraIcon,
  image: ImageIcon,
  smile: SmileIcon,
  // The post studio
  text: TextIcon,
  move: MoveIcon,
  alignLeft: AlignLeftIcon,
  alignCenter: AlignCenterIcon,
  alignRight: AlignRightIcon,
  turnLeft: TurnLeftIcon,
  turnRight: TurnRightIcon,
  slides: SlidesIcon,
  arrowLeft: ArrowLeftIcon,
  // Map and places
  map: MapIcon,
  grid: GridIcon,
  layers: LayersIcon,
  near: NearIcon,
  pin: PinIcon,
  globe: GlobeIcon,
  expand: ExpandIcon,
  collapse: CollapseIcon,
  calendar: CalendarIcon,
  // Fact tiles
  clock: ClockIcon,
  coins: CoinsIcon,
  people: PeopleIcon,
  // Status and safety
  info: InfoIcon,
  help: HelpIcon,
  volunteer: VolunteerIcon,
  warning: WarningIcon,
  error: ErrorIcon,
  report: ReportIcon,
  block: BlockIcon,
  star: StarIcon,
  starFilled: StarFilledIcon,
  qr: QrIcon,
} as const satisfies Readonly<Record<string, IconComponent>>;

export type IconName = keyof typeof ICONS;

/** The icon names in the order of C-Icon's set, for the gallery. */
export const ICON_NAMES: readonly IconName[] = Object.keys(ICONS) as IconName[]; // Object.keys loses the key type

export type { IconComponent, IconGlyphProps } from './draw';
