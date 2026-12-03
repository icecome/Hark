import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import App from "./App"
import { ErrorBoundary } from "./components/ErrorBoundary"
import "./styles/index.css"

const container = document.getElementById("root")
if (!container) {
  throw new Error("The page has no #root element")
}

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
