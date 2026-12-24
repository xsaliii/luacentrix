import { Brand } from './Layout'

export function WebLoadingScreen() {
  return (
    <div className="web-loading-screen" role="status" aria-live="polite" aria-label="Loading">
      <div className="web-loading-inner">
        <div className="web-loading-ring" aria-hidden="true">
          <span className="web-loading-dot" />
        </div>
        <Brand />
        <div className="web-loading-bar" aria-hidden="true">
          <span className="web-loading-bar-fill" />
        </div>
      </div>
    </div>
  )
}
