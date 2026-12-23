import { Component, type ErrorInfo, type ReactNode } from "react"

import { IconRss } from "./icons"

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * Catches render-phase failures so a bad payload cannot leave a blank window.
 *
 * A reader whose list fails to render should still be able to get back to a working screen: the
 * fallback offers a reload and, when the panel is empty because of local state, a way to clear it.
 * Both recoveries are plain navigation — nothing here touches the session cookie, so the reader
 * never has to sign in again to escape a rendering bug.
 *
 * Written as a class because React has no hook form of `componentDidCatch`.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // The console is the only channel a self-hosted build has; the message includes the component
    // stack so the failing subtree can be located from a browser log alone.
    console.error("Render failed", error, info.componentStack)
  }

  private reload = () => {
    window.location.reload()
  }

  /**
   * A corrupt local preference is the one failure this app can plausibly store itself, so clearing
   * the appearance key and reloading is the narrowest reset that can fix it. Login state is not
   * touched: it lives in an HttpOnly cookie the page cannot read.
   */
  private resetLocal = () => {
    try {
      localStorage.removeItem("hark.appearance")
    } catch {
      // Private mode may refuse writes; the reload below is still worth attempting.
    }
    window.location.reload()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div className="center-state" style={{ height: "100%" }}>
        <span className="state-mark">
          <IconRss size={20} />
        </span>
        <span className="state-title">界面加载失败</span>
        <span className="state-body">
          刷新通常可以恢复。若反复出现，可清除本机的外观偏好后重试。
        </span>
        <div style={{ display: "flex", gap: "var(--hs-space-1)" }}>
          <button className="btn btn-primary btn-sm" onClick={this.reload}>
            刷新
          </button>
          <button className="btn btn-sm" onClick={this.resetLocal}>
            清除外观偏好
          </button>
        </div>
      </div>
    )
  }
}
