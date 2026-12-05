/**
 * The icon set.
 *
 * Material Symbols Rounded, vendored in `./material-symbols` so the interface never depends on a
 * package or a webfont being reachable at runtime.
 *
 * --------------------------------------------------------------------------------------------
 * The rule that makes the set read as one family.
 * --------------------------------------------------------------------------------------------
 * Weight policy: filled by default
 * --------------------------------------------------------------------------------------------
 * Every glyph renders as a weight-400 filled silhouette. A contour at 13-20px — the sizes every
 * control in this app uses — sits too light next to a 13px label and reads as thin. Filling the
 * shape gives the glyph the same visual mass as the text beside it, which is what makes the set
 * look deliberate rather than sketchy.
 *
 * The contour (weight 500, the heaviest Material ships for this family) is the exception, taken
 * only by callers that pass `outlined`. Two places use it on purpose:
 *
 *   - the read/unread dot pair, where a filled ring would be indistinguishable from a filled disc
 *   - a star or bookmark in its unsaved form, where "not yet starred" is a state a solid mass
 *     cannot express
 *
 * State is carried by the container, not by the weight: a selected rail row or a chosen theme gets
 * the accent plate and the accent ink, and the glyph stays the same mass in both states. That is
 * why nothing shifts or jumps when a row turns on.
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
 * * Default size is 16, the size of the row controls. Narrow chips pass 13-14, the rail's view row
 * passes 20, and the empty state passes 28.
 */

import {
  MSAdd,
  MSArrowBack,
  MSArticle,
  MSBookmark,
  MSBookmarkFill,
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
  MSMic,
  MSMore,
  MSMoveFile,
  MSOpenInBrowser,
  MSOpenInNew,
  MSGroup,
  MSPerson,
  MSShield,
  MSPlay,
  MSPlaylistAdd,
  MSRefresh,
  MSRss,
  MSSearch,
  MSSettings,
  MSStar,
  MSStarFill,
  MSSubject,
  MSUnsubscribe,
  MSUpload,
  MSVideocam,
  MSVisibilityOff,
} from "./material-symbols"

export interface IconProps {
  size?: number
  className?: string
  /** Draws the weight-500 contour instead of the filled form. Everything defaults to filled. */
  outlined?: boolean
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
export const IconDot = (p: IconProps) => <MSCircleFill size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconCircle = (p: IconProps) => <MSCircle size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconStar = ({ size, className, outlined }: StateIconProps) =>
  outlined ? (
    <MSStar size={size ?? 16} className={className} />
  ) : (
    <MSStarFill size={size ?? 16} className={className} />
  );
export const IconBookmark = ({ size, className, outlined }: StateIconProps) =>
  outlined ? (
    <MSBookmark size={size ?? 16} className={className} />
  ) : (
    <MSBookmarkFill size={size ?? 16} className={className} />
  );

export const IconInbox = (p: IconProps) => <MSInbox size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconSearch = (p: IconProps) => <MSSearch size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconPlus = (p: IconProps) => <MSAdd size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconRefresh = (p: IconProps) => <MSRefresh size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconSettings = (p: IconProps) => (
  <MSSettings size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconChevronRight = (p: IconProps) => <MSChevronRight size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconChevronLeft = (p: IconProps) => <MSChevronLeft size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconArrowLeft = (p: IconProps) => <MSArrowBack size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconExternal = (p: IconProps) => <MSOpenInNew size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconOpenInBrowser = (p: IconProps) => <MSOpenInBrowser size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconMenu = (p: IconProps) => <MSMenu size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconX = (p: IconProps) => <MSClose size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconLayers = (p: IconProps) => <MSLayers size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconCheck = (p: IconProps) => <MSCheck size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconDoneAll = (p: IconProps) => <MSDoneAll size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconTrash = (p: IconProps) => <MSDelete size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconPen = (p: IconProps) => <MSEdit size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconEditSquare = (p: IconProps) => (
  <MSEditSquare size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconUpload = (p: IconProps) => <MSUpload size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconDownload = (p: IconProps) => (
  <MSDownload size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconText = (p: IconProps) => <MSSubject size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconSun = (p: IconProps) => <MSLightMode size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconMoon = (p: IconProps) => <MSDarkMode size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconMonitor = (p: IconProps) => (
  <MSDesktop size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconLogout = (p: IconProps) => <MSLogout size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconRss = (p: IconProps) => <MSRss size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconUser = (p: IconProps) => <MSPerson size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconMembers = (p: IconProps) => <MSGroup size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconShield = (p: IconProps) => <MSShield size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconInfo = (p: IconProps) => <MSInfo size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconWarning = (p: IconProps) => <MSWarning size={p.size ?? 14} className={p.className} outlined={p.outlined} />;
export const IconKeyboard = (p: IconProps) => <MSKeyboard size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconImage = (p: IconProps) => <MSImage size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconVideo = (p: IconProps) => (
  <MSVideocam size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconPlay = (p: IconProps) => <MSPlay size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconMic = (p: IconProps) => <MSMic size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconSocial = (p: IconProps) => <MSForum size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconLock = (p: IconProps) => <MSLock size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconEyeOff = (p: IconProps) => <MSVisibilityOff size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconCopy = (p: IconProps) => <MSCopy size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconFolder = (p: IconProps) => <MSFolder size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconFolderOpen = (p: IconProps) => (
  <MSFolderOpen size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconFolderOff = (p: IconProps) => <MSFolderOff size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconUnsubscribe = (p: IconProps) => <MSUnsubscribe size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconMarkRead = (p: IconProps) => <MSMarkRead size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconMarkUnread = (p: IconProps) => <MSMarkUnread size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconLink = (p: IconProps) => <MSLink size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconArticle = (p: IconProps) => <MSArticle size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
export const IconPlaylistAdd = (p: IconProps) => (
  <MSPlaylistAdd size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconMoveFile = (p: IconProps) => (
  <MSMoveFile size={p.size ?? 16} className={p.className} outlined={p.outlined} />
);
export const IconMore = (p: IconProps) => <MSMore size={p.size ?? 16} className={p.className} outlined={p.outlined} />;
