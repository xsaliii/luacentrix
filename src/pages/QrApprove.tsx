import { useLocation, useSearchParams } from 'react-router-dom'
import { useStore } from '../lib/store'
import { QrApprovalPanel } from '../components/QrApproval'
import { Navigate } from 'react-router-dom'
import { AuthStage, AuthWordmark } from '../components/AuthStage'
import PublicShell from '../components/PublicShell'

export default function QrApprove() {
  const location = useLocation()
  const [params] = useSearchParams()
  const sessionId = params.get('session') ?? ''
  const user = useStore(state => state.users.find(item => item.id === state.currentUserId) ?? null)
  const sessionMode = useStore(state => state.sessionMode)

  if (!user || sessionMode !== 'api') {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  }

  return (
    <PublicShell footer={false}>
      <AuthStage kicker="Sign-in approval" footnote="Only approve requests you started yourself.">
        <AuthWordmark />
        <h1 className="auth-title">Approve sign-in?</h1>
        <p className="auth-caption">A device is asking to sign in to your account.</p>
        <QrApprovalPanel sessionId={sessionId} apiKey={user.apiKey} accountLabel={user.email ? `${user.name} · ${user.email}` : user.name} />
      </AuthStage>
    </PublicShell>
  )
}
