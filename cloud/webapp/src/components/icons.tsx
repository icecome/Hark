/**
 * The icon set.
 *
 * Material Symbols Rounded, vendored in `./material-symbols` so the interface never depends on a
 * package or a webfont being reachable at runtime.
 *
 * Why this family: the glyphs are filled outlines whose corners are drawn as curves, so a 14px
 * control and a 20px rail row share the same soft geometry. The previous set was stroke-based, and
 * its mitred joins turned angular exactly where the interface is smallest — the toolbar and the
 * row controls. Rounded corners here are part of the path, not a line-cap setting, which is what
 * keeps the set consistent across sizes.
 *
 * The exported names are the app's own vocabulary; each is a thin adapter over one glyph.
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
  MSForum,
  MSInfo,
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
  MSOpenInBrowser,
  MSOpenInNew,
  MSPerson,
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
  MSImage,
  MSMoveFile,
  MSFolderOpen,
} from "./material-symbols"

type IconProps = { size?: number; className?: string }

export const IconInbox = (p: IconProps) => <MSInbox size={p.size ?? 16} />;
export const IconDot = (p: IconProps) => <MSCircleFill size={p.size ?? 16} />;
export const IconCircle = (p: IconProps) => <MSCircle size={p.size ?? 16} />;
export const IconStar = ({ filled, size }: IconProps & { filled?: boolean }) =>
  filled ? <MSStarFill size={size ?? 16} /> : <MSStar size={size ?? 16} />;
export const IconSearch = (p: IconProps) => <MSSearch size={p.size ?? 16} />;
export const IconPlus = (p: IconProps) => <MSAdd size={p.size ?? 16} />;
export const IconRefresh = (p: IconProps) => <MSRefresh size={p.size ?? 16} />;
export const IconSettings = (p: IconProps) => <MSSettings size={p.size ?? 16} />;
export const IconChevronRight = (p: IconProps) => <MSChevronRight size={p.size ?? 16} />;
export const IconChevronLeft = (p: IconProps) => <MSChevronLeft size={p.size ?? 16} />;
export const IconArrowLeft = (p: IconProps) => <MSArrowBack size={p.size ?? 16} />;
export const IconExternal = (p: IconProps) => <MSOpenInNew size={p.size ?? 16} />;
export const IconOpenInBrowser = (p: IconProps) => <MSOpenInBrowser size={p.size ?? 16} />;
export const IconMenu = (p: IconProps) => <MSMenu size={p.size ?? 16} />;
export const IconX = (p: IconProps) => <MSClose size={p.size ?? 16} />;
export const IconLayers = (p: IconProps) => <MSLayers size={p.size ?? 16} />;
export const IconCheck = (p: IconProps) => <MSCheck size={p.size ?? 16} />;
export const IconDoneAll = (p: IconProps) => <MSDoneAll size={p.size ?? 16} />;
export const IconTrash = (p: IconProps) => <MSDelete size={p.size ?? 16} />;
export const IconPen = (p: IconProps) => <MSEdit size={p.size ?? 16} />;
export const IconEditSquare = (p: IconProps) => <MSEditSquare size={p.size ?? 16} />;
export const IconUpload = (p: IconProps) => <MSUpload size={p.size ?? 16} />;
export const IconDownload = (p: IconProps) => <MSDownload size={p.size ?? 16} />;
export const IconText = (p: IconProps) => <MSSubject size={p.size ?? 16} />;
export const IconSun = (p: IconProps) => <MSLightMode size={p.size ?? 16} />;
export const IconMoon = (p: IconProps) => <MSDarkMode size={p.size ?? 16} />;
export const IconMonitor = (p: IconProps) => <MSDesktop size={p.size ?? 16} />;
export const IconLogout = (p: IconProps) => <MSLogout size={p.size ?? 16} />;
export const IconRss = (p: IconProps) => <MSRss size={p.size ?? 16} />;
export const IconUser = (p: IconProps) => <MSPerson size={p.size ?? 16} />;
export const IconInfo = (p: IconProps) => <MSInfo size={p.size ?? 16} />;
export const IconKeyboard = (p: IconProps) => <MSKeyboard size={p.size ?? 16} />;
export const IconImage = (p: IconProps) => <MSImage size={p.size ?? 16} />;
export const IconVideo = (p: IconProps) => <MSVideocam size={p.size ?? 16} />;
export const IconPlay = (p: IconProps) => <MSPlay size={p.size ?? 16} />;
export const IconMic = (p: IconProps) => <MSMic size={p.size ?? 16} />;
export const IconSocial = (p: IconProps) => <MSForum size={p.size ?? 16} />;
export const IconLock = (p: IconProps) => <MSLock size={p.size ?? 16} />;
export const IconEyeOff = (p: IconProps) => <MSVisibilityOff size={p.size ?? 16} />;
export const IconCopy = (p: IconProps) => <MSCopy size={p.size ?? 16} />;
export const IconFolder = (p: IconProps) => <MSFolder size={p.size ?? 16} />;
export const IconFolderOpen = (p: IconProps) => <MSFolderOpen size={p.size ?? 16} />;
export const IconFolderOff = (p: IconProps) => <MSFolderOff size={p.size ?? 16} />;
export const IconUnsubscribe = (p: IconProps) => <MSUnsubscribe size={p.size ?? 16} />;
export const IconMarkRead = (p: IconProps) => <MSMarkRead size={p.size ?? 16} />;
export const IconMarkUnread = (p: IconProps) => <MSMarkUnread size={p.size ?? 16} />;
export const IconBookmark = ({ filled, size }: IconProps & { filled?: boolean }) =>
  filled ? <MSBookmarkFill size={size ?? 16} /> : <MSBookmark size={size ?? 16} />;
export const IconLink = (p: IconProps) => <MSLink size={p.size ?? 16} />;
export const IconArticle = (p: IconProps) => <MSArticle size={p.size ?? 16} />;
export const IconPlaylistAdd = (p: IconProps) => <MSPlaylistAdd size={p.size ?? 16} />;
export const IconMoveFile = (p: IconProps) => <MSMoveFile size={p.size ?? 16} />;
export const IconMore = (p: IconProps) => <MSMore size={p.size ?? 16} />;
