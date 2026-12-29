/**
 * The icon set.
 *
 * SF Symbols, vendored in `./sf-symbols` so the interface never depends on a package or a webfont
 * being reachable at runtime. The symbols are the ones Apple's Human Interface Guidelines
 * recommend for these controls, drawn monochrome and filled with `currentColor`.
 *
 * --------------------------------------------------------------------------------------------
 * The rule that makes the set read as one family.
 * --------------------------------------------------------------------------------------------
 * One optical family, monochrome
 * --------------------------------------------------------------------------------------------
 * Every glyph comes from the same SF Symbols family at the same monochrome treatment. A symbol
 * keeps its own bounding box (the tray is wide, the chevron is narrow) and is centred inside the
 * square box a control reserves for it, so proportions stay true at every size.
 *
 * State is carried two ways that always agree: the container shows the accent plate and ink, and
 * a binary state icon switches from its outline SF Symbol to its filled SF Symbol counterpart
 * (`filled` prop on `StateIconProps`). Both arms are drawn from the same Apple bounding box, so
 * nothing jumps or resizes when the state flips. Toggles whose state is "acted" rather than "on"
 * (mark read, copy, share, refresh) stay outline in one shape and only change colour on hover or
 * active press, keeping the bar calm.
 *
 * Size ladder: 11 (flags) / 12 (caret, clear) / 14 (dense controls, table cells) / 16 (rail rows,
 * settings nav) / 20 (toolbar and reader tools). A size off this ladder is a size that reads as a
 * mistake next to its neighbours.
 */

import {
  SFArrowClockwiseCircle,
  SFArrowDownDocument,
  SFArrowForwardFolder,
  SFArrowLeft,
  SFArrowUpDocument,
  SFArrowUpArrowDownCircle,
  SFArrowUpArrowDownCircleFill,
  SFArrowUpRightSquare,
  SFBubbleLeftAndBubbleRight,
  SFBubbleLeftAndBubbleRightFill,
  SFCheckmark,
  SFCheckmarkCircle,
  SFCheckmarkCircleFill,
  SFChevronLeft,
  SFChevronRight,
  SFCircle,
  SFCircleFill,
  SFDesktopcomputer,
  SFDocumentOnDocument,
  SFDotRadiowavesLeftAndRight,
  SFEllipsis,
  SFEnvelope,
  SFEnvelopeOpen,
  SFExclamationmarkTriangle,
  SFEyeSlash,
  SFFolder,
  SFFolderBadgeMinus,
  SFFolderFill,
  SFGearshape,
  SFGearshapeFill,
  SFInfoCircle,
  SFInfoCircleFill,
  SFKeyboard,
  SFKeyboardFill,
  SFLine3Horizontal,
  SFLink,
  SFLock,
  SFLockFill,
  SFMagnifyingglass,
  SFMinusCircle,
  SFMoon,
  SFMoonFill,
  SFPencil,
  SFPerson,
  SFPersonFill,
  SFPhoto,
  SFPhotoFill,
  SFPlayFill,
  SFPlus,
  SFRectanglePortraitAndArrowRight,
  SFSafari,
  SFSquare3Layers3d,
  SFSquare3Layers3dMiddleFilled,
  SFSquareAndArrowUp,
  SFSquareAndPencil,
  SFStar,
  SFStarFill,
  SFSunMax,
  SFSunMaxFill,
  SFTextAlignleft,
  SFTextDocument,
  SFTextDocumentFill,
  SFTextBadgePlus,
  SFTextformat,
  SFTray,
  SFTrayFill,
  SFTrash,
  SFVideo,
  SFVideoFill,
  SFXmark,
} from "./sf-symbols"

export interface IconProps {
  size?: number
  className?: string
}

export interface StateIconProps extends IconProps {
  /** Selected / on state: render the filled arm of the SF Symbol pair. */
  filled?: boolean
}

/**
 * State pairs. These two exports are the outline and the solid of one shape, and the pair is the
 * API on purpose: a caller that owns the state (`read ? <IconMarkRead/> : <IconMarkUnread/>`) should
 * not also have to thread a boolean.
 */
export const IconDot = ({ size = 16, className }: IconProps) => <SFCircleFill size={size} className={className} />;
export const IconCircle = ({ size = 16, className }: IconProps) => <SFCircle size={size} className={className} />;
/** The one glyph with a state of its own: `filled` is the star, and the unfilled arm is the outline. */
export const IconStar = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFStarFill size={size} className={className} /> : <SFStar size={size} className={className} />;
export const IconInbox = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFTrayFill size={size} className={className} /> : <SFTray size={size} className={className} />;
export const IconSearch = ({ size = 16, className }: IconProps) => <SFMagnifyingglass size={size} className={className} />;
export const IconPlus = ({ size = 16, className }: IconProps) => <SFPlus size={size} className={className} />;
export const IconRefresh = ({ size = 16, className }: IconProps) => <SFArrowClockwiseCircle size={size} className={className} />;
export const IconSettings = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFGearshapeFill size={size} className={className} /> : <SFGearshape size={size} className={className} />;
export const IconChevronRight = ({ size = 16, className }: IconProps) => <SFChevronRight size={size} className={className} />;
export const IconChevronLeft = ({ size = 16, className }: IconProps) => <SFChevronLeft size={size} className={className} />;
export const IconArrowLeft = ({ size = 16, className }: IconProps) => <SFArrowLeft size={size} className={className} />;
export const IconExternal = ({ size = 16, className }: IconProps) => <SFArrowUpRightSquare size={size} className={className} />;
export const IconOpenInBrowser = ({ size = 16, className }: IconProps) => <SFSafari size={size} className={className} />;
export const IconMenu = ({ size = 16, className }: IconProps) => <SFLine3Horizontal size={size} className={className} />;
export const IconX = ({ size = 16, className }: IconProps) => <SFXmark size={size} className={className} />;
export const IconLayers = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFSquare3Layers3dMiddleFilled size={size} className={className} /> : <SFSquare3Layers3d size={size} className={className} />;
export const IconCheck = ({ size = 16, className }: IconProps) => <SFCheckmark size={size} className={className} />;
export const IconDoneAll = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFCheckmarkCircleFill size={size} className={className} /> : <SFCheckmarkCircle size={size} className={className} />;
export const IconTrash = ({ size = 16, className }: IconProps) => <SFTrash size={size} className={className} />;
export const IconPen = ({ size = 16, className }: IconProps) => <SFPencil size={size} className={className} />;
export const IconEditSquare = ({ size = 16, className }: IconProps) => <SFSquareAndPencil size={size} className={className} />;
export const IconUpload = ({ size = 16, className }: IconProps) => <SFArrowUpDocument size={size} className={className} />;
export const IconDownload = ({ size = 16, className }: IconProps) => <SFArrowDownDocument size={size} className={className} />;
export const IconText = ({ size = 16, className }: IconProps) => <SFTextAlignleft size={size} className={className} />;
export const IconArticle = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFTextDocumentFill size={size} className={className} /> : <SFTextDocument size={size} className={className} />;
export const IconSun = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFSunMaxFill size={size} className={className} /> : <SFSunMax size={size} className={className} />;
export const IconMoon = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFMoonFill size={size} className={className} /> : <SFMoon size={size} className={className} />;
export const IconMonitor = ({ size = 16, className }: IconProps) => <SFDesktopcomputer size={size} className={className} />;
export const IconLogout = ({ size = 16, className }: IconProps) => <SFRectanglePortraitAndArrowRight size={size} className={className} />;
export const IconRss = ({ size = 16, className }: IconProps) => <SFDotRadiowavesLeftAndRight size={size} className={className} />;
export const IconUser = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFPersonFill size={size} className={className} /> : <SFPerson size={size} className={className} />;
export const IconInfo = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFInfoCircleFill size={size} className={className} /> : <SFInfoCircle size={size} className={className} />;
export const IconWarning = ({ size = 14, className }: IconProps) => <SFExclamationmarkTriangle size={size} className={className} />;
export const IconKeyboard = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFKeyboardFill size={size} className={className} /> : <SFKeyboard size={size} className={className} />;
export const IconImage = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFPhotoFill size={size} className={className} /> : <SFPhoto size={size} className={className} />;
export const IconVideo = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFVideoFill size={size} className={className} /> : <SFVideo size={size} className={className} />;
export const IconSocial = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFBubbleLeftAndBubbleRightFill size={size} className={className} /> : <SFBubbleLeftAndBubbleRight size={size} className={className} />;
export const IconLock = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFLockFill size={size} className={className} /> : <SFLock size={size} className={className} />;
export const IconEyeOff = ({ size = 16, className }: IconProps) => <SFEyeSlash size={size} className={className} />;
export const IconCopy = ({ size = 16, className }: IconProps) => <SFDocumentOnDocument size={size} className={className} />;
export const IconFolder = ({ size = 16, className }: IconProps) => <SFFolder size={size} className={className} />;
export const IconFolderOpen = ({ size = 16, className }: IconProps) => <SFFolderFill size={size} className={className} />;
export const IconFolderOff = ({ size = 16, className }: IconProps) => <SFFolderBadgeMinus size={size} className={className} />;
export const IconUnsubscribe = ({ size = 16, className }: IconProps) => <SFMinusCircle size={size} className={className} />;
export const IconMarkRead = ({ size = 16, className }: IconProps) => <SFEnvelopeOpen size={size} className={className} />;
export const IconMarkUnread = ({ size = 16, className }: IconProps) => <SFEnvelope size={size} className={className} />;
export const IconLink = ({ size = 16, className }: IconProps) => <SFLink size={size} className={className} />;
export const IconPlaylistAdd = ({ size = 16, className }: IconProps) => <SFTextBadgePlus size={size} className={className} />;
export const IconPlay = ({ size = 16, className }: IconProps) => <SFPlayFill size={size} className={className} />;
export const IconMoveFile = ({ size = 16, className }: IconProps) => <SFArrowForwardFolder size={size} className={className} />;
export const IconMore = ({ size = 16, className }: IconProps) => <SFEllipsis size={size} className={className} />;
export const IconShare = ({ size = 16, className }: IconProps) => <SFSquareAndArrowUp size={size} className={className} />;
export const IconTransfer = ({ size = 16, className, filled = false }: StateIconProps) =>
  filled ? <SFArrowUpArrowDownCircleFill size={size} className={className} /> : <SFArrowUpArrowDownCircle size={size} className={className} />;
/** 复制标题：字形本身就是「T」，比复用文档图标更能说明复制的是什么。 */
export const IconTitle = ({ size = 16, className }: IconProps) => <SFTextformat size={size} className={className} />;
