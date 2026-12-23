/**
 * The icon set.
 *
 * Material Symbols Rounded, vendored in `./material-symbols` so the interface never depends on a
 * package or a webfont being reachable at runtime.
 *
 * --------------------------------------------------------------------------------------------
 * The rule that makes the set read as one family.
 * --------------------------------------------------------------------------------------------
 * Weight policy: filled, always
 * --------------------------------------------------------------------------------------------
 * Every glyph renders as a weight-400 filled silhouette. A contour at 13-20px — the sizes every
 * control in this app uses — sits too light next to a 13px label and reads as thin. Filling the
 * shape gives the glyph the same visual mass as the text beside it, which is what makes the set
 * look deliberate rather than sketchy.
 *
 * State is carried by the container, not by the weight: a selected rail row or a chosen theme gets
 * the accent plate and the accent ink, and the glyph stays the same mass in both states. That is
 * why nothing shifts or jumps when a row turns on.
 *
 * The one exception is a state that means "this thing exists or does not": the star. `IconStar`
 * takes `filled`, and the two arms are the same drawing, so the box never changes size. Every other
 * glyph has no arm to switch, and there is no prop for asking.
 *
 * Corner radius is a property of the path, never of a `stroke-linejoin`: every corner in the
 * artwork is a curve, so a chevron at 12px has the same roundness as an inbox at 28px. There is no
 * stroke anywhere in the set — the weight comes from the outline being a closed, filled contour.
 *
 * Shape vocabulary, if a new glyph needs choosing:
 *   - circles for state (dot, ring, star, bookmark) — the roundest shapes available, and they
 *     carry the soft reading on their own
 *   - rounded-rect frames for containers (inbox, article, folder, image) — Material draws these on
 *     a 12% corner radius, close to Apple's continuous-corner look at icon sizes
 *   - open curves for actions (add, close, refresh) — no enclosed counter to read as hard
 *
 * Size ladder: 11 (flags) / 12 (caret, clear) / 14 (dense controls, table cells) / 16 (toolbar,
 * rail rows) / 20 (reader tools, empty states) / 24 (view row). A size off this ladder is a size
 * that reads as a mistake next to its neighbours.
 */

import {
  MSAdd,
  MSArrowBack,
  MSCheck,
  MSChevronLeft,
  MSChevronRight,
  MSCircle,
  MSCircleFill,
  MSClose,
  MSCopy,
  MSDarkMode,
  MSDelete,
  MSDesktop,
  MSDoneAll,
  MSDownload,
  MSEdit,
  MSEditSquare,
  MSFolder,
  MSFolderOff,
  MSFolderOpen,
  MSForum,
  MSImage,
  MSInfo,
  MSWarning,
  MSInbox,
  MSKeyboard,
  MSLayers,
  MSLightMode,
  MSLink,
  MSLock,
  MSLogout,
  MSMarkRead,
  MSMarkUnread,
  MSMenu,
  MSMore,
  MSMoveFile,
  MSOpenInBrowser,
  MSOpenInNew,
  MSPerson,
  MSPlay,
  MSPlaylistAdd,
  MSRefresh,
  MSRss,
  MSSearch,
  MSSettings,
  MSShare,
  MSStar,
  MSStarFill,
  MSSubject,
  MSTitle,
  MSUnsubscribe,
  MSUpload,
  MSVideocam,
  MSVisibilityOff,
} from "./material-symbols"

export interface IconProps {
  size?: number
  className?: string
}

export interface StateIconProps extends IconProps {
  /** A saved or starred entry. This is a state, not a weight, so it picks the filled variant. */
  filled?: boolean
}

/**
 * State pairs. These two exports are the outline and the solid of one shape, and the pair is the
 * API on purpose: a caller that owns the state (`read ? <IconMarkRead/> : <IconMarkUnread/>`) should
 * not also have to thread a boolean.
 */
export const IconDot = ({ size = 16, className }: IconProps) => <MSCircleFill size={size} className={className} />;
export const IconCircle = ({ size = 16, className }: IconProps) => <MSCircle size={size} className={className} />;
/** The one glyph with a state of its own: `filled` is the star, and the unfilled arm is the outline. */
export const IconStar = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <MSStarFill size={size} className={className} /> : <MSStar size={size} className={className} />;
export const IconInbox = ({ size = 16, className }: IconProps) => <MSInbox size={size} className={className} />;
export const IconSearch = ({ size = 16, className }: IconProps) => <MSSearch size={size} className={className} />;
export const IconPlus = ({ size = 16, className }: IconProps) => <MSAdd size={size} className={className} />;
export const IconRefresh = ({ size = 16, className }: IconProps) => <MSRefresh size={size} className={className} />;
export const IconSettings = ({ size = 16, className }: IconProps) => <MSSettings size={size} className={className} />;
export const IconChevronRight = ({ size = 16, className }: IconProps) => <MSChevronRight size={size} className={className} />;
export const IconChevronLeft = ({ size = 16, className }: IconProps) => <MSChevronLeft size={size} className={className} />;
export const IconArrowLeft = ({ size = 16, className }: IconProps) => <MSArrowBack size={size} className={className} />;
export const IconExternal = ({ size = 16, className }: IconProps) => <MSOpenInNew size={size} className={className} />;
export const IconOpenInBrowser = ({ size = 16, className }: IconProps) => <MSOpenInBrowser size={size} className={className} />;
export const IconMenu = ({ size = 16, className }: IconProps) => <MSMenu size={size} className={className} />;
export const IconX = ({ size = 16, className }: IconProps) => <MSClose size={size} className={className} />;
export const IconLayers = ({ size = 16, className }: IconProps) => <MSLayers size={size} className={className} />;
export const IconCheck = ({ size = 16, className }: IconProps) => <MSCheck size={size} className={className} />;
export const IconDoneAll = ({ size = 16, className }: IconProps) => <MSDoneAll size={size} className={className} />;
export const IconTrash = ({ size = 16, className }: IconProps) => <MSDelete size={size} className={className} />;
export const IconPen = ({ size = 16, className }: IconProps) => <MSEdit size={size} className={className} />;
export const IconEditSquare = ({ size = 16, className }: IconProps) => <MSEditSquare size={size} className={className} />;
export const IconUpload = ({ size = 16, className }: IconProps) => <MSUpload size={size} className={className} />;
export const IconDownload = ({ size = 16, className }: IconProps) => <MSDownload size={size} className={className} />;
export const IconText = ({ size = 16, className }: IconProps) => <MSSubject size={size} className={className} />;
export const IconSun = ({ size = 16, className }: IconProps) => <MSLightMode size={size} className={className} />;
export const IconMoon = ({ size = 16, className }: IconProps) => <MSDarkMode size={size} className={className} />;
export const IconMonitor = ({ size = 16, className }: IconProps) => <MSDesktop size={size} className={className} />;
export const IconLogout = ({ size = 16, className }: IconProps) => <MSLogout size={size} className={className} />;
export const IconRss = ({ size = 16, className }: IconProps) => <MSRss size={size} className={className} />;
export const IconUser = ({ size = 16, className }: IconProps) => <MSPerson size={size} className={className} />;
export const IconInfo = ({ size = 16, className }: IconProps) => <MSInfo size={size} className={className} />;
export const IconWarning = ({ size = 14, className }: IconProps) => <MSWarning size={size} className={className} />;
export const IconKeyboard = ({ size = 16, className }: IconProps) => <MSKeyboard size={size} className={className} />;
export const IconImage = ({ size = 16, className }: IconProps) => <MSImage size={size} className={className} />;
export const IconVideo = ({ size = 16, className }: IconProps) => <MSVideocam size={size} className={className} />;
export const IconSocial = ({ size = 16, className }: IconProps) => <MSForum size={size} className={className} />;
export const IconLock = ({ size = 16, className }: IconProps) => <MSLock size={size} className={className} />;
export const IconEyeOff = ({ size = 16, className }: IconProps) => <MSVisibilityOff size={size} className={className} />;
export const IconCopy = ({ size = 16, className }: IconProps) => <MSCopy size={size} className={className} />;
export const IconFolder = ({ size = 16, className }: IconProps) => <MSFolder size={size} className={className} />;
export const IconFolderOpen = ({ size = 16, className }: IconProps) => <MSFolderOpen size={size} className={className} />;
export const IconFolderOff = ({ size = 16, className }: IconProps) => <MSFolderOff size={size} className={className} />;
export const IconUnsubscribe = ({ size = 16, className }: IconProps) => <MSUnsubscribe size={size} className={className} />;
export const IconMarkRead = ({ size = 16, className }: IconProps) => <MSMarkRead size={size} className={className} />;
export const IconMarkUnread = ({ size = 16, className }: IconProps) => <MSMarkUnread size={size} className={className} />;
export const IconLink = ({ size = 16, className }: IconProps) => <MSLink size={size} className={className} />;
export const IconPlaylistAdd = ({ size = 16, className }: IconProps) => <MSPlaylistAdd size={size} className={className} />;
export const IconPlay = ({ size = 16, className }: IconProps) => <MSPlay size={size} className={className} />;
export const IconMoveFile = ({ size = 16, className }: IconProps) => <MSMoveFile size={size} className={className} />;
export const IconMore = ({ size = 16, className }: IconProps) => <MSMore size={size} className={className} />;
export const IconShare = ({ size = 16, className }: IconProps) => <MSShare size={size} className={className} />;
/** 复制标题：字形本身就是「T」，比复用 content_copy 更能说明复制的是什么。 */
export const IconTitle = ({ size = 16, className }: IconProps) => <MSTitle size={size} className={className} />;
