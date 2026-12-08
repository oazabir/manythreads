import {
  ArrowDownIcon as ProArrowDown, ArrowMaximizeIcon, ArrowMinimizeIcon, ArrowReplyIcon, ArrowUpIcon as ProArrowUp, AttachIcon, BellIcon as ProBell,
  BellOffIcon as ProBellOff, BoardIcon, BookmarkIcon as ProBookmark, BuildingMultipleIcon, CancelIcon, CheckmarkCircleIcon, ChevronDownIcon,
  ChevronLeftIcon, ClockIcon as ProClock, CommentIcon, CommentMultipleIcon, EmojiIcon, FileMultipleIcon, FolderIcon as ProFolder,
  LinkIcon, LockIcon as ProLock, MenuIcon as ProMenu, MoonIcon as ProMoon, MoreIcon as ProMore, SearchIcon as ProSearch, SendIcon as ProSend, SettingsIcon,
  StarIcon as ProStar, ArrowSyncIcon, TuneIcon, CheckmarkIcon, AddIcon as ProAdd, SubtractIcon as ProSubtract, PencilIcon as ProPencil, MailIcon as ProMail, HashIcon as ProHash, MentionIcon as ProMention,
  WindowMultipleIcon, MailOpenIcon, SparkleIcon, AndroidIcon, ArrowLeftIcon, ArrowRightIcon, DeleteIcon, ArrowLeftRightIcon,
  MicrophoneIcon, PauseIcon as PauseIcon_, PlayIcon as PlayIcon_, SquareIcon, TextDescriptionIcon,
} from '@proicons/react';
import { BeakerIcon, ChatQuestionIcon, CodeIcon, ColorPaletteIcon, MegaphoneIcon } from '@proicons/react';
import { CalendarIcon, CheckboxListIcon, ClipboardIcon, PersonMultipleIcon, VideoClipIcon } from '@proicons/react';
import { ArchiveIcon, ArrowDownloadIcon, BrainIcon, ComputerIcon, DatabaseIcon, GlobeIcon, HomeIcon, KeyIcon, LayersIcon, LockOpenIcon, PersonIcon, PulseIcon, RocketIcon, ShieldCheckmarkIcon, ShieldIcon, TaskListIcon } from '@proicons/react';
import { EyeIcon, EyeOffIcon, OpenIcon, RecordStopIcon } from '@proicons/react';
import { BarChartIcon, CodeSquareIcon, QuoteIcon, TextBoldIcon, TextBulletListIcon, TextFontIcon, TextItalicIcon, TextNumberListIcon, TextStrikethroughIcon } from '@proicons/react';
import { ChatIcon, CopyIcon, PinIcon, PinOffIcon, ShareIcon, ThumbsDownIcon, ThumbsUpIcon, PanelLeftIcon, PanelRightIcon, SaveIcon, ChevronRightIcon } from '@proicons/react';
import { AlertTriangleIcon, CircleIcon, CircleSmallIcon, DocumentIcon, FlagIcon, HandIcon, LightbulbIcon, TerminalIcon, GlobeIcon as ProGlobe } from '@proicons/react';
import { BulletListIcon as ProBulletList, GridIcon as ProGrid, SplitHorizontalIcon } from '@proicons/react';
import { BookIcon, FolderAddIcon, LibraryIcon } from '@proicons/react';
import { AlertCircleIcon, InfoIcon, TextAlignLeftIcon } from '@proicons/react';
import { proIcon } from '../components/proicon';
import type { NewIconName } from './newMenu';

/* The shell's icons are ProIcons (see components/proicon.tsx); the names below are what the screens import. */

export const FilesIcon = proIcon(FileMultipleIcon);
export const FolderIcon = proIcon(ProFolder, 14);
export const BoardsIcon = proIcon(BoardIcon);
export const OrgIcon = proIcon(BuildingMultipleIcon);
export const ScheduledJobsIcon = proIcon(ArrowSyncIcon);
/** A meeting that repeats (P17-05), on its block of the Schedule. */
export const SeriesIcon = proIcon(ArrowSyncIcon, 12);
export const ThreadsIcon = proIcon(CommentMultipleIcon);
export const ApprovalsIcon = proIcon(CheckmarkCircleIcon);
export const DeliveriesIcon = proIcon(BarChartIcon);
export const DraftsIcon = proIcon(ProPencil);
export const ScheduleNavIcon = proIcon(CalendarIcon);
export const DmIcon = proIcon(CommentIcon);
/* the four sections under the pages: a channel, a person, a folder, a bot (all the size of the page icons above, so the columns line up) */
export const ChannelsNavIcon = proIcon(ProHash);
export const DirectMessagesNavIcon = proIcon(PersonIcon);
export const ProjectsNavIcon = proIcon(ProFolder);
export const BotsNavIcon = proIcon(AndroidIcon);
export const ChatNavIcon = proIcon(ChatIcon);

const Chevron = proIcon(ChevronDownIcon, 10, 2.4);
export const CaretIcon = ({ open = false }: { open?: boolean }) => (
  <span aria-hidden="true" style={{ display: 'inline-flex', transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform 0.12s' }}>
    <Chevron />
  </span>
);
export const SearchIcon = proIcon(ProSearch, 14);
/** The Threads view's two layouts: a list, and a grid of cards. */
export const ListIcon = proIcon(ProBulletList, 14);
export const GridIcon = proIcon(ProGrid, 14);
export const ColumnsIcon = proIcon(SplitHorizontalIcon, 14);
export const MenuIcon = proIcon(ProMenu, 18);
export const CloseIcon = proIcon(CancelIcon, 14);
export const ExpandIcon = proIcon(ArrowMaximizeIcon);
export const RestoreIcon = proIcon(ArrowMinimizeIcon);
export const BackIcon = proIcon(ChevronLeftIcon, 14);
export const GearIcon = proIcon(SettingsIcon);
export const LockIcon = proIcon(ProLock, 12);

/** Bookmarks in the header, next to the bell (P36-08). */
export const BookmarksNavIcon = proIcon(ProBookmark);
/** Meetings in the sidebar (P37-04). */
export const MeetingsNavIcon = proIcon(VideoClipIcon);

/** Summaries in the sidebar (P37-06), and the small marks on the rows of that page. */
export const SummariesNavIcon = proIcon(CheckboxListIcon);
export const ActionItemIcon = proIcon(TaskListIcon, 18);
export const MeetingNotesIcon = proIcon(ClipboardIcon, 18);
export const LiveCallIcon = proIcon(VideoClipIcon, 18);

export const NAV_ICONS = { summaries: SummariesNavIcon, chat: ChatNavIcon, files: FilesIcon, boards: BoardsIcon, org: OrgIcon, jobs: ScheduledJobsIcon, threads: ThreadsIcon, approvals: ApprovalsIcon, dm: DmIcon, deliveries: DeliveriesIcon, drafts: DraftsIcon, schedule: ScheduleNavIcon, bookmarks: BookmarksNavIcon, meetings: MeetingsNavIcon } as const;

export const ReplyIcon = proIcon(ArrowReplyIcon, 14);
export const SmileIcon = proIcon(EmojiIcon, 14);
export const MoreIcon = proIcon(ProMore, 14);
export const ClipIcon = proIcon(AttachIcon, 15);
export const SendIcon = proIcon(ProSend, 15);
/** A clock face: scheduled messages, and the Send later button beside Send. */
export const ClockIcon = proIcon(ProClock, 14);
export const ArrowDownIcon = proIcon(ProArrowDown, 14);
export const ArrowUpIcon = proIcon(ProArrowUp, 14);
/** Two chain links: an address that joins two programs (the channel's incoming webhooks). */
export const HookIcon = proIcon(LinkIcon);
/** The bell with a stroke through it: a channel set to "Nothing". */
export const BellOffIcon = proIcon(ProBellOff);
export const BookmarkIcon = proIcon(ProBookmark);
/** A crescent moon: Do not disturb is on. */
export const MoonIcon = proIcon(ProMoon, 14);
export const BellIcon = proIcon(ProBell);

const Star = proIcon(ProStar);
/** A star: outline for "not starred", filled for "starred". */
export const StarIcon = ({ filled = false }: { filled?: boolean }) => <Star filled={filled} />;

/** Two sliders: the options of the channel list. */
export const OptionsIcon = proIcon(TuneIcon);

export const CheckIcon = proIcon(CheckmarkIcon, 14);
export const PencilIcon = proIcon(ProPencil, 14);
export const MailIcon = proIcon(ProMail, 14);
export const HashIcon = proIcon(ProHash, 14);
export const MentionIcon = proIcon(ProMention, 14);
/** Two windows: open something in a window of its own. */
export const NewWindowIcon = proIcon(WindowMultipleIcon, 14);
/** An opened envelope: mark as read. */
export const MarkReadIcon = proIcon(MailOpenIcon, 14);
/** A clock: Later, the messages a person marked to come back to (P36-08: the bookmark glyph is Bookmarks' only). */
export const SaveForLaterIcon = proIcon(ProClock, 14);
/** A bookmark (P36-08): outline when off, filled when on. The thread pane's toggle, the message menu, the sidebar entry and the Bookmarks page. */
export const BookmarkToggleIcon = ({ filled = false, size }: { filled?: boolean; size?: number }) => <Bookmark16 filled={filled} {...(size ? { size } : {})} />;
const Bookmark16 = proIcon(ProBookmark);
/** The small filled bookmark by a bookmarked message's time. */
export const BookmarkMarkIcon = () => <Bookmark12 filled />;
const Bookmark12 = proIcon(ProBookmark, 12);
/** Two chain links: copy the address of something. */
export const CopyLinkIcon = proIcon(LinkIcon, 14);
export const AddIcon = proIcon(ProAdd, 14);
export const SubtractIcon = proIcon(ProSubtract, 14);
export const BotBadgeIcon = proIcon(SparkleIcon, 9, 2.4);

/*
 * The animated mark of "a bot is working on this card" (PLAN P6-13). ProIcons 4.13.7 has no bot or robot icon; AndroidIcon is the stand-in
 * until the owner picks one (AndroidIcon, SparkleIcon or BrainIcon). Changing the mark is a one-line change here.
 */
export const BotWorkingIcon = proIcon(AndroidIcon, 16);
/** The board's column controls. */
export const ColumnLeftIcon = proIcon(ArrowLeftIcon, 14);
export const ColumnRightIcon = proIcon(ArrowRightIcon, 14);
export const ColumnDeleteIcon = proIcon(DeleteIcon, 14);
export const ColumnGripIcon = proIcon(ArrowLeftRightIcon, 14);

/* Voice messages (P14-17): the recorder in the composer. The stop square is drawn filled with `<StopIcon filled />`. */
export const MicIcon = proIcon(MicrophoneIcon, 16);
export const StopIcon = proIcon(SquareIcon, 14);
export const PlayIcon = proIcon(PlayIcon_, 14);
/** A small play triangle: a task in progress (the Threads entry's third badge). */
export const RunningIcon = proIcon(PlayIcon_, 10);
/** A small @: a thread that names the person (the Threads entry's first badge). */
export const AtBadgeIcon = proIcon(ProMention, 10);
export const PauseIcon = proIcon(PauseIcon_, 14);
export const TrashIcon = proIcon(DeleteIcon, 15);

// the "Add a bot" example cards: one icon for each team template
export const TemplateEngineeringIcon = proIcon(CodeIcon, 18);
export const TemplateSupportIcon = proIcon(ChatQuestionIcon, 18);
export const TemplateMarketingIcon = proIcon(MegaphoneIcon, 18);
export const TemplateDesignIcon = proIcon(ColorPaletteIcon, 18);
export const TemplateResearchIcon = proIcon(BeakerIcon, 18);

// the recipe gallery cards: one icon for each recipe category
export const RecipeRequestsIcon = proIcon(ClipboardIcon, 18);
export const RecipeRhythmIcon = proIcon(CalendarIcon, 18);
export const RecipeCustomersIcon = proIcon(ChatQuestionIcon, 18);
export const RecipeEngineeringIcon = proIcon(CodeIcon, 18);
export const RecipePeopleIcon = proIcon(PersonMultipleIcon, 18);
export const RecipeContentIcon = proIcon(VideoClipIcon, 18);

// the settings navigation: one icon for each page
export const SettingsGeneralIcon = proIcon(HomeIcon, 16);
export const SettingsMembersIcon = proIcon(PersonMultipleIcon, 16);
export const SettingsRolesIcon = proIcon(KeyIcon, 16);
export const SettingsSignInIcon = proIcon(LockOpenIcon, 16);
export const SettingsLlmIcon = proIcon(SparkleIcon, 16);
export const SettingsRunnersIcon = proIcon(ComputerIcon, 16);
export const SettingsMemoryIcon = proIcon(BrainIcon, 16);
export const SettingsBrainIcon = proIcon(AndroidIcon, 16);
export const SettingsDataIcon = proIcon(ShieldCheckmarkIcon, 16);
export const SettingsDomainIcon = proIcon(GlobeIcon, 16);
export const SettingsAuditIcon = proIcon(TaskListIcon, 16);
export const SettingsSetupIcon = proIcon(RocketIcon, 16);
export const SettingsHealthIcon = proIcon(PulseIcon, 16);
export const SettingsUsageIcon = proIcon(DatabaseIcon, 16);
export const SettingsJobsIcon = proIcon(ArrowSyncIcon, 16);
export const SettingsMaintenanceIcon = proIcon(TuneIcon, 16);
export const SettingsAgentUpdatesIcon = proIcon(ArrowDownloadIcon, 16);
export const SettingsBackupsIcon = proIcon(ArchiveIcon, 16);
export const SettingsImportIcon = proIcon(ArrowDownloadIcon, 16);
export const SettingsTeamsIcon = proIcon(BuildingMultipleIcon, 16);
export const SettingsTemplateIcon = proIcon(LayersIcon, 16);
export const SettingsProfileIcon = proIcon(PersonIcon, 16);
export const SettingsSecurityIcon = proIcon(ShieldIcon, 16);
export const AppearanceIcon = proIcon(ColorPaletteIcon, 16);

// the Show password button: the eye is open while the password is hidden, crossed out while it is shown
export const ShowPasswordIcon = proIcon(EyeIcon, 18);
export const HidePasswordIcon = proIcon(EyeOffIcon, 18);

/* The chat screen's icons (PLAN P20-16). */
export const CopyTextIcon = proIcon(CopyIcon, 14);
export const PinChatIcon = proIcon(PinIcon, 14);
export const UnpinChatIcon = proIcon(PinOffIcon, 14);
export const ShareChatIcon = proIcon(ShareIcon, 14);
export const ThumbUpIcon = proIcon(ThumbsUpIcon, 14);
export const ThumbDownIcon = proIcon(ThumbsDownIcon, 14);
export const RailIcon = proIcon(PanelLeftIcon, 16);
/** The thread's side rail (P29-20): a panel on the right. */
export const SidePanelIcon = proIcon(PanelRightIcon, 16);
/** Follow a thread (be told of its replies): the thread's header toggle (P34-06). */
export const FollowIcon = proIcon(EyeIcon);
/** Open the thread where it lives, in its channel. */
export const OpenChannelIcon = proIcon(OpenIcon);
export const SavePageIcon = proIcon(SaveIcon, 14);
export const RegenerateIcon = proIcon(ArrowSyncIcon, 14);
export const NextIcon = proIcon(ChevronRightIcon, 14);
export const ExportChatIcon = proIcon(ArrowDownloadIcon, 14);
export const DownIcon = proIcon(ChevronDownIcon, 12);

// the composer's toolbar (P21-04): 16 px, one look for all of them
export const ToolBoldIcon = proIcon(TextBoldIcon, 16);
export const ToolItalicIcon = proIcon(TextItalicIcon, 16);
export const ToolStrikeIcon = proIcon(TextStrikethroughIcon, 16);
export const ToolCodeIcon = proIcon(CodeIcon, 16);
export const ToolCodeBlockIcon = proIcon(CodeSquareIcon, 16);
export const ToolQuoteIcon = proIcon(QuoteIcon, 16);
export const ToolBulletIcon = proIcon(TextBulletListIcon, 16);
export const ToolNumberIcon = proIcon(TextNumberListIcon, 16);
export const ToolLinkIcon = proIcon(LinkIcon, 16);
export const ToolMentionIcon = proIcon(ProMention, 16);
export const ToolChannelIcon = proIcon(ProHash, 16);
export const ToolEmojiIcon = proIcon(EmojiIcon, 16);
/** The Message priority button of the formatting bar and its three choices (P49-01). */
export const ToolPriorityIcon = proIcon(InfoIcon, 16);
export const PriorityStandardIcon = proIcon(TextAlignLeftIcon, 16);
export const PriorityImportantIcon = proIcon(AlertCircleIcon, 16);
export const PriorityUrgentIcon = proIcon(AlertTriangleIcon, 16);
export const ToolPollIcon = proIcon(BarChartIcon, 16);
export const ToolFormatIcon = proIcon(TextFontIcon, 16);

/* Bundle D (connectors): the icons of the planned-room, connected-apps and chat-apps pages. ProIcons 4.13.7 has no person-with-a-minus icon, so "Remove a leaving person" borrows PersonIcon. */
export const ScheduleCalendarIcon = proIcon(CalendarIcon, 16);
/* P33: the channel header's icons: the people of the channel (the Members button) */
export const MembersIcon = proIcon(PersonMultipleIcon, 16);
export const ScheduleClockIcon = proIcon(ProClock, 16);
export const ConnectedAppsIcon = proIcon(LinkIcon, 16);
export const ChatAppsIcon = proIcon(ChatIcon, 16);
export const ConnectionsShieldIcon = proIcon(ShieldIcon, 16);
export const OffboardPersonIcon = proIcon(PersonIcon, 16);

/** The run card and the to-do card (P25-11): one icon per kind of step and per state of an item. */
export const StepReadIcon = proIcon(DocumentIcon, 14);
export const StepEditIcon = proIcon(ProPencil, 14);
export const StepRunIcon = proIcon(TerminalIcon, 14);
export const StepSearchIcon = proIcon(ProSearch, 14);
export const StepWebIcon = proIcon(ProGlobe, 14);
export const StepThinkIcon = proIcon(LightbulbIcon, 14);
export const StepRemoveIcon = proIcon(DeleteIcon, 14);
export const StepMoveIcon = proIcon(ArrowRightIcon, 14);
export const StepOtherIcon = proIcon(CircleSmallIcon, 14);
export const StepFailedIcon = proIcon(AlertTriangleIcon, 14);
export const StepAskIcon = proIcon(HandIcon, 14);
export const StepHelperIcon = proIcon(SparkleIcon, 14);
export const StepDoneIcon = proIcon(CheckmarkCircleIcon, 14);
export const StepStoppedIcon = proIcon(RecordStopIcon, 14);
export const OpenCardIcon = proIcon(OpenIcon, 12);
export const ItemWaitingIcon = proIcon(CircleIcon, 16);
export const ItemBlockedIcon = proIcon(FlagIcon, 16);

/* Pinned messages (PLAN P31-07): the mark on a pinned row, the menu items and the channel's pinned list. */
export const PinMessageIcon = proIcon(PinIcon, 14);
export const UnpinMessageIcon = proIcon(PinOffIcon, 14);
export const PinMarkIcon = proIcon(PinIcon, 12);

/* Summarise a channel or a thread (PLAN P18-05): the menu item, the Catch me up button and the thread's tool. */
export const SummariseIcon = proIcon(TextDescriptionIcon, 14);

/** The "New" menu (P38-07): one icon for each thing a person can start. */
export const NEW_ICONS: Record<NewIconName, ReturnType<typeof proIcon>> = {
  chat: proIcon(ChatIcon, 16),
  person: proIcon(PersonIcon, 16),
  channel: proIcon(ProHash, 16),
  meeting: proIcon(VideoClipIcon, 16),
  file: proIcon(DocumentIcon, 16),
  'team-file': proIcon(FileMultipleIcon, 16),
  appointment: proIcon(CalendarIcon, 16),
  action: proIcon(TaskListIcon, 16),
  card: proIcon(ClipboardIcon, 16),
  knowledge: proIcon(LibraryIcon, 16),
  folder: proIcon(FolderAddIcon, 16),
  board: proIcon(BoardIcon, 16),
  job: proIcon(ArrowSyncIcon, 16),
  routine: proIcon(ProClock, 16),
  bot: proIcon(AndroidIcon, 16),
  project: proIcon(CodeIcon, 16),
  base: proIcon(BookIcon, 16),
};
