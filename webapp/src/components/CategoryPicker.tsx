import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { getPopoverRoot } from "../lib/overlays"
import { IconCheck, IconChevronRight } from "./icons"

interface CategoryPickerProps {
  /** The input's id, so the field's `<label>` still points at the control. */
  id: string
  value: string
  /** Every folder that already exists, offered as suggestions rather than a fixed list. */
  options: string[]
  placeholder?: string
  disabled?: boolean
  onChange: (next: string) => void
}

/** One row of the panel: a folder, the folder being typed, or "no folder". */
type PickerRow =
  | { kind: "create"; value: string; label: string }
  | { kind: "option"; value: string; label: string }
  | { kind: "clear"; value: string; label: string }

const ROW_H = 32
const PADDING = 5
const SEPARATOR_H = 11
const MARGIN = 8

/**
 * The hint under the folder field.
 *
 * Add and edit both draw this field, and both carried their own copy of the sentence, which drifted
 * the moment one of them was reworded. It lives beside the control it describes.
 */
export const FOLDER_HINT = "留空则不归档。可输入新名称或从已有文件夹选择。"

/** The example text in the empty field. A format sample, not a substitute for the label. */
export const FOLDER_PLACEHOLDER = "例如：技术、设计"

/**
 * The folder field: a text input that suggests the folders that already exist.
 *
 * A native `<datalist>` was the previous control, and it was the one place the interface handed its
 * look to the browser. The popup it draws is the platform's own list: it ignores every token in
 * this file, it is a different width from the field that owns it, and on Windows it reads as a form
 * control rather than as a panel — while every other floating layer in the app is a surface with a
 * hairline and one elevation. This is the same suggestion list drawn in the app's own language.
 *
 * It stays a free-text field, not a `<select>`: a folder that does not exist yet is created by
 * typing its name, which is what the field's hint promises. The panel therefore offers the typed
 * name as its first row whenever it is not an existing folder.
 */
export function CategoryPicker({
  id,
  value,
  options,
  placeholder,
  disabled,
  onChange,
}: CategoryPickerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [placement, setPlacement] = useState<{
    left: number
    top: number
    width: number
    maxHeight: number
  } | null>(null)
  const listId = useId()

  const rows = useMemo<PickerRow[]>(() => {
    const typed = value.trim()
    const names = Array.from(new Set(options.filter(Boolean)))
    const items: PickerRow[] = []
    if (typed && !names.includes(typed)) {
      items.push({ kind: "create", value: typed, label: `新建「${typed}」` })
    }
    const needle = typed.toLowerCase()
    for (const name of names) {
      if (needle && name !== typed && !name.toLowerCase().includes(needle)) continue
      items.push({ kind: "option", value: name, label: name })
    }
    items.push({ kind: "clear", value: "", label: "不归入文件夹" })
    return items
  }, [value, options])

  const rowCount = rows.length

  // Measured, then flipped: the panel opens under the field and moves above it when the field sits
  // near the bottom of a short window. The height is arithmetic rather than a measurement of the
  // panel, because the panel is not mounted yet on the first pass and a measured flip would show a
  // frame in the wrong place.
  const place = useCallback(() => {
    const node = rootRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const needed = rowCount * ROW_H + PADDING * 2 + SEPARATOR_H
    const below = window.innerHeight - rect.bottom - MARGIN
    const above = rect.top - MARGIN
    const down = below >= needed || below >= above
    const maxHeight = Math.max(ROW_H + PADDING * 2, down ? below : above)
    setPlacement({
      left: Math.max(MARGIN, Math.min(rect.left, window.innerWidth - rect.width - MARGIN)),
      top: down ? rect.bottom + 4 : Math.max(MARGIN, rect.top - Math.min(needed, maxHeight) - 4),
      width: rect.width,
      maxHeight,
    })
  }, [rowCount])

  useLayoutEffect(() => {
    if (open) place()
  }, [open, place])

  const openPanel = useCallback(() => {
    const current = value.trim()
    // Nothing is highlighted when the field is empty or holds a name the list does not have: a
    // pre-lit row would read as "this is the current folder", and the field is often blank.
    const index = current ? rows.findIndex((row) => row.kind !== "create" && row.value === current) : -1
    setActive(index)
    setOpen(true)
  }, [rows, value])

  const pick = useCallback(
    (row: PickerRow) => {
      onChange(row.value)
      setOpen(false)
      inputRef.current?.focus({ preventScroll: true })
    },
    [onChange],
  )

  // The panel is portalled, so it is not a descendant of the field: the outside test has to look at
  // both trees or a click on a row would close the panel before the row could report the choice.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (!target) return
      if (rootRef.current?.contains(target)) return
      if (target.closest(".picker-menu")) return
      setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () => document.removeEventListener("pointerdown", onPointerDown, true)
  }, [open])

  // A dialog can scroll under an open panel — the edit sheet's fields do. Re-anchoring beats
  // closing on scroll: the reader is mid-choice, not mid-navigation.
  useEffect(() => {
    if (!open) return
    const update = () => place()
    document.addEventListener("scroll", update, true)
    window.addEventListener("resize", update)
    return () => {
      document.removeEventListener("scroll", update, true)
      window.removeEventListener("resize", update)
    }
  }, [open, place])

  // A save in flight disables the field; leaving the panel open over a form that cannot take the
  // choice would offer a row that does nothing when clicked.
  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  // -1 means "nothing is highlighted yet", which is the state right after the panel opens on an
  // empty field. Arrow keys start from whichever end the reader is heading towards.
  const highlighted = active >= 0 && active < rows.length ? active : -1

  // A list long enough to scroll would otherwise highlight a row the reader cannot see: the arrow
  // keys move the highlight, and the panel has to follow it.
  useEffect(() => {
    if (!open || highlighted < 0) return
    const row = document.getElementById(`${listId}-row-${highlighted}`)
    row?.scrollIntoView({ block: "nearest" })
  }, [open, highlighted, listId])

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      if (!open) {
        openPanel()
        return
      }
      const step = event.key === "ArrowDown" ? 1 : -1
      setActive((current) => {
        if (current < 0) return step > 0 ? 0 : rows.length - 1
        return (current + step + rows.length) % rows.length
      })
      return
    }
    if (event.key === "Enter") {
      // Enter belongs to the panel while it is open: picking a folder must not also submit the form.
      if (!open) return
      event.preventDefault()
      const row = rows[highlighted]
      if (row) pick(row)
      return
    }
    if (event.key === "Escape") {
      if (!open) return
      // The dialog behind listens for Escape on the window; stopping here keeps one key press from
      // closing both the panel and the sheet.
      event.stopPropagation()
      setOpen(false)
      return
    }
    if (event.key === "Tab") setOpen(false)
  }

  return (
    <div className="picker" ref={rootRef}>
      <input
        id={id}
        ref={inputRef}
        className="input"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value)
          setActive(0)
          setOpen(true)
        }}
        onClick={() => {
          if (!open) openPanel()
        }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={
          open && highlighted >= 0 ? `${listId}-row-${highlighted}` : undefined
        }
      />
      <button
        type="button"
        className="picker-caret"
        tabIndex={-1}
        disabled={disabled}
        data-open={open ? "true" : "false"}
        aria-label={open ? "收起文件夹建议" : "展开文件夹建议"}
        onClick={() => {
          if (open) {
            setOpen(false)
            return
          }
          openPanel()
          inputRef.current?.focus({ preventScroll: true })
        }}
      >
        <IconChevronRight size={14} />
      </button>

      {open &&
        placement &&
        createPortal(
          <div
            id={listId}
            className="picker-menu"
            role="listbox"
            aria-label="已有文件夹"
            data-placed={placement ? "true" : "false"}
            ref={(element: HTMLDivElement | null) => {
              // The measured geometry is handed over as custom properties: the stylesheet is what
              // declares `left`, `top`, `width` and `max-height`, so nothing here can turn into a
              // style attribute the policy would refuse.
              if (!element) return
              if (!placement) {
                element.removeAttribute("style")
                return
              }
              element.style.setProperty("--picker-x", `${placement.left}px`)
              element.style.setProperty("--picker-y", `${placement.top}px`)
              element.style.setProperty("--picker-w", `${placement.width}px`)
              element.style.setProperty("--picker-max-h", `${placement.maxHeight}px`)
            }}
          >
            {rows.map((row, index) => (
              <Fragment key={`${row.kind}-${row.value}`}>
                {row.kind === "clear" && <div className="picker-sep" role="separator" />}
                <button
                  type="button"
                  id={`${listId}-row-${index}`}
                  className="picker-item"
                  role="option"
                  // The listbox is walked with the arrow keys and the field keeps focus, so the rows
                  // must not be a second Tab stop: Tab belongs to the form.
                  tabIndex={-1}
                  aria-selected={row.kind !== "clear" && row.value === value.trim()}
                  data-active={index === highlighted ? "true" : undefined}
                  data-kind={row.kind}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => pick(row)}
                >
                  <span className="picker-label">{row.label}</span>
                  {row.kind === "option" && row.value === value.trim() && (
                    <span className="picker-check">
                      <IconCheck size={14} />
                    </span>
                  )}
                </button>
              </Fragment>
            ))}
          </div>,
          getPopoverRoot(),
        )}
    </div>
  )
}
