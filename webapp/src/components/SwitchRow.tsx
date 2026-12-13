import { useId } from "react"

interface SwitchRowProps {
  title: string
  desc: string
  checked: boolean
  onChange: (next: boolean) => void
  /** Dims the row and blocks the toggle while a save is in flight. */
  disabled?: boolean
}

/**
 * One preference row: a title, a one-line explanation and a switch.
 *
 * The whole label area toggles, but it is not a second button — the switch stays the one control a
 * screen reader sees, and the description is wired to it through `aria-describedby` so the reason
 * travels with the name.
 */
export function SwitchRow({ title, desc, checked, onChange, disabled }: SwitchRowProps) {
  const descId = useId()
  function toggle() {
    if (disabled) return
    onChange(!checked)
  }

  return (
    <div className="row-between">
      <div
        className="row-main row-toggle"
        data-disabled={disabled}
        onClick={toggle}
      >
        <div className="row-title">{title}</div>
        <div className="row-sub" id={descId}>
          {desc}
        </div>
      </div>
      <button
        type="button"
        className="switch"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        aria-describedby={descId}
        disabled={disabled}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          toggle()
        }}
      >
        <span className="switch-knob" />
      </button>
    </div>
  )
}
