/**
 * The icon set.
 *
 * Remix Icon, vendored in `./remix-icons` so the interface never depends on a package or a webfont
 * being reachable at runtime. Every glyph is drawn on Remix's shared 24x24 grid in monochrome
 * `currentColor`; the pair of `-line` and `-fill` files for one base name shares its silhouette.
 *
 * --------------------------------------------------------------------------------------------
 * The rule that makes the set read as one family.
 * --------------------------------------------------------------------------------------------
 * One optical grid, monochrome
 * --------------------------------------------------------------------------------------------
 * Every glyph comes from the same 24x24 grid at the same optical line weight. Because no glyph is
 * stretched onto its own tight bounding box, plus/chevron/xmark and tray/folder keep their intended
 * relative sizes and line density, so a whole toolbar reads as one hand.
 *
 * State is carried two ways that always agree: the container shows the accent plate and ink, and
 * a binary state icon switches from its Line glyph to its Fill counterpart (`filled` prop on
 * `StateIconProps`). Both arms come from the same base name and grid, so nothing jumps or resizes
 * when the state flips. Toggles whose state is "acted" rather than "on" (mark read, copy, share,
 * refresh) stay in one shape and only change colour on hover or active press, keeping the bar calm.
 *
 * Size ladder: 11 (flags) / 12 (caret, clear) / 14 (dense controls, table cells) / 16 (rail rows,
 * settings nav) / 20 (toolbar and reader tools). A size off this ladder is a size that reads as a
 * mistake next to its neighbours.
 */

import {
  RiAddLine,
  RiAlignLeft,
  RiAlertLine,
  RiArrowLeftLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiArrowUpDownFill,
  RiArrowUpDownLine,
  RiCheckboxCircleFill,
  RiCheckboxCircleLine,
  RiCheckLine,
  RiChat3Fill,
  RiChat3Line,
  RiCircleFill,
  RiCircleLine,
  RiCloseLine,
  RiComputerLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiEditBoxLine,
  RiExternalLinkLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiFileTextFill,
  RiFileTextLine,
  RiFolderLine,
  RiFolderOpenLine,
  RiFolderReduceLine,
  RiFolderTransferLine,
  RiTextBlock,
  RiCompass3Line,
  RiImageFill,
  RiImageLine,
  RiInboxFill,
  RiInboxLine,
  RiIndeterminateCircleLine,
  RiInformationFill,
  RiInformationLine,
  RiKeyboardFill,
  RiKeyboardLine,
  RiLink,
  RiLockFill,
  RiLockLine,
  RiLogoutBoxLine,
  RiMailLine,
  RiMailOpenLine,
  RiMenuLine,
  RiMoonFill,
  RiMoonLine,
  RiMore2Line,
  RiPencilLine,
  RiPlayFill,
  RiPlayListAddLine,
  RiRefreshLine,
  RiRssLine,
  RiSearchLine,
  RiSettings3Fill,
  RiSettings3Line,
  RiShare2Line,
  RiStackFill,
  RiStackLine,
  RiStarFill,
  RiStarLine,
  RiSunFill,
  RiSunLine,
  RiUploadLine,
  RiUserFill,
  RiUserLine,
  RiVideoFill,
  RiVideoLine,
} from "./remix-icons"

export interface IconProps {
  size?: number
  className?: string
}

export interface StateIconProps extends IconProps {
  /** Selected / on state: render the Fill counterpart of the same Remix Icon base. */
  filled?: boolean
}

/**
 * State pairs. These two exports are the Line and Fill of one base name, and the pair is the API on
 * purpose: a caller that owns the state (`read ? <IconMarkRead/> : <IconMarkUnread/>`) should not
 * also have to thread a boolean.
 */
export const IconDot = ({ size = 16, className }: IconProps) => <RiCircleFill size={size} className={className} />;
export const IconCircle = ({ size = 16, className }: IconProps) => <RiCircleLine size={size} className={className} />;
/** The one glyph with a state of its own: `filled` is the star, and the unfilled arm is the outline. */
export const IconStar = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiStarFill size={size} className={className} /> : <RiStarLine size={size} className={className} />;
export const IconInbox = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiInboxFill size={size} className={className} /> : <RiInboxLine size={size} className={className} />;
export const IconSearch = ({ size = 16, className }: IconProps) => <RiSearchLine size={size} className={className} />;
export const IconPlus = ({ size = 16, className }: IconProps) => <RiAddLine size={size} className={className} />;
export const IconRefresh = ({ size = 16, className }: IconProps) => <RiRefreshLine size={size} className={className} />;
export const IconSettings = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiSettings3Fill size={size} className={className} /> : <RiSettings3Line size={size} className={className} />;
export const IconChevronRight = ({ size = 16, className }: IconProps) => <RiArrowRightSLine size={size} className={className} />;
export const IconChevronLeft = ({ size = 16, className }: IconProps) => <RiArrowLeftSLine size={size} className={className} />;
export const IconArrowLeft = ({ size = 16, className }: IconProps) => <RiArrowLeftLine size={size} className={className} />;
export const IconExternal = ({ size = 16, className }: IconProps) => <RiExternalLinkLine size={size} className={className} />;
/** 阅读原文 / 在浏览器打开：指南针（浏览站点），区别于外链与分享的方框+箭头。 */
export const IconOpenInBrowser = ({ size = 16, className }: IconProps) => <RiCompass3Line size={size} className={className} />;
export const IconMenu = ({ size = 16, className }: IconProps) => <RiMenuLine size={size} className={className} />;
export const IconX = ({ size = 16, className }: IconProps) => <RiCloseLine size={size} className={className} />;
export const IconLayers = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiStackFill size={size} className={className} /> : <RiStackLine size={size} className={className} />;
export const IconCheck = ({ size = 16, className }: IconProps) => <RiCheckLine size={size} className={className} />;
export const IconDoneAll = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiCheckboxCircleFill size={size} className={className} /> : <RiCheckboxCircleLine size={size} className={className} />;
export const IconTrash = ({ size = 16, className }: IconProps) => <RiDeleteBinLine size={size} className={className} />;
export const IconPen = ({ size = 16, className }: IconProps) => <RiPencilLine size={size} className={className} />;
export const IconEditSquare = ({ size = 16, className }: IconProps) => <RiEditBoxLine size={size} className={className} />;
export const IconUpload = ({ size = 16, className }: IconProps) => <RiUploadLine size={size} className={className} />;
export const IconDownload = ({ size = 16, className }: IconProps) => <RiDownloadLine size={size} className={className} />;
/** 提取全文：左对齐正文行，不用错位方框块（易被读成分栏布局）。 */
export const IconText = ({ size = 16, className }: IconProps) => <RiAlignLeft size={size} className={className} />;
export const IconArticle = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiFileTextFill size={size} className={className} /> : <RiFileTextLine size={size} className={className} />;
export const IconSun = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiSunFill size={size} className={className} /> : <RiSunLine size={size} className={className} />;
export const IconMoon = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiMoonFill size={size} className={className} /> : <RiMoonLine size={size} className={className} />;
export const IconMonitor = ({ size = 16, className }: IconProps) => <RiComputerLine size={size} className={className} />;
export const IconLogout = ({ size = 16, className }: IconProps) => <RiLogoutBoxLine size={size} className={className} />;
export const IconRss = ({ size = 16, className }: IconProps) => <RiRssLine size={size} className={className} />;
export const IconUser = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiUserFill size={size} className={className} /> : <RiUserLine size={size} className={className} />;
export const IconInfo = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiInformationFill size={size} className={className} /> : <RiInformationLine size={size} className={className} />;
export const IconWarning = ({ size = 14, className }: IconProps) => <RiAlertLine size={size} className={className} />;
export const IconKeyboard = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiKeyboardFill size={size} className={className} /> : <RiKeyboardLine size={size} className={className} />;
export const IconImage = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiImageFill size={size} className={className} /> : <RiImageLine size={size} className={className} />;
export const IconVideo = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiVideoFill size={size} className={className} /> : <RiVideoLine size={size} className={className} />;
export const IconSocial = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiChat3Fill size={size} className={className} /> : <RiChat3Line size={size} className={className} />;
export const IconLock = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiLockFill size={size} className={className} /> : <RiLockLine size={size} className={className} />;
export const IconEyeOff = ({ size = 16, className }: IconProps) => <RiEyeOffLine size={size} className={className} />;
export const IconCopy = ({ size = 16, className }: IconProps) => <RiFileCopyLine size={size} className={className} />;
export const IconFolder = ({ size = 16, className }: IconProps) => <RiFolderLine size={size} className={className} />;
export const IconFolderOpen = ({ size = 16, className }: IconProps) => <RiFolderOpenLine size={size} className={className} />;
export const IconFolderOff = ({ size = 16, className }: IconProps) => <RiFolderReduceLine size={size} className={className} />;
export const IconUnsubscribe = ({ size = 16, className }: IconProps) => <RiIndeterminateCircleLine size={size} className={className} />;
export const IconMarkRead = ({ size = 16, className }: IconProps) => <RiMailOpenLine size={size} className={className} />;
export const IconMarkUnread = ({ size = 16, className }: IconProps) => <RiMailLine size={size} className={className} />;
export const IconLink = ({ size = 16, className }: IconProps) => <RiLink size={size} className={className} />;
export const IconPlaylistAdd = ({ size = 16, className }: IconProps) => <RiPlayListAddLine size={size} className={className} />;
export const IconPlay = ({ size = 16, className }: IconProps) => <RiPlayFill size={size} className={className} />;
export const IconMoveFile = ({ size = 16, className }: IconProps) => <RiFolderTransferLine size={size} className={className} />;
export const IconMore = ({ size = 16, className }: IconProps) => <RiMore2Line size={size} className={className} />;
export const IconShare = ({ size = 16, className }: IconProps) => <RiShare2Line size={size} className={className} />;
export const IconTransfer = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <RiArrowUpDownFill size={size} className={className} /> : <RiArrowUpDownLine size={size} className={className} />;
/** 复制标题：字母 T（标题文本）叠在复制双页上，同时说明「复制」与「文本」，不用大小 T 的字号图标。 */
export const IconTitle = ({ size = 16, className }: IconProps) => <RiTextBlock size={size} className={className} />;
