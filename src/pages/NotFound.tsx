import { Link } from 'react-router-dom'
import { IconArrowRight } from '@tabler/icons-react'
import { Brand } from '../components/Layout'
import { LinkButton, ThemePicker } from '../components/ui'
import { PageMeta } from '../components/PublicShell'

export default function NotFound() {
  return <div className="notfound-page">
    <PageMeta title="Page not found · LuaCentrix" description="The page you requested could not be found." />
    <header className="login-header"><Link to="/" className="brand-link" aria-label="LuaCentrix home"><Brand /></Link><ThemePicker /></header>
    <main className="notfound-main">
      <p className="notfound-code">404</p>
      <h1>This route does not exist.</h1>
      <p className="muted">The address may be mistyped, or the page has moved. The workspace and docs are one click away.</p>
      <div className="hero-buttons">
        <LinkButton to="/" variant="primary">Back to home<IconArrowRight size={17} aria-hidden="true" /></LinkButton>
        <LinkButton to="/docs" variant="secondary">Read the docs</LinkButton>
      </div>
    </main>
  </div>
}
