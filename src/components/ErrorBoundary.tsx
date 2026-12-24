import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Button, Card } from './ui'

type Props = { children: ReactNode; resetKey?: string }
type State = { error: Error | null }

class ErrorBoundaryInner extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info)
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render() {
    if (this.state.error) {
      return <div className="route-loading" role="alert"><Card className="error-boundary-card"><h2>Something went wrong</h2><p className="muted">This page hit an unexpected error. Try reloading.</p><div className="modal-actions"><Button variant="primary" onClick={() => window.location.reload()}>Reload page</Button><Button onClick={() => { this.setState({ error: null }); window.location.assign('/app') }}>Go to workspace</Button></div></Card></div>
    }
    return this.props.children
  }
}

export function ErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return <ErrorBoundaryInner resetKey={pathname}>{children}</ErrorBoundaryInner>
}
