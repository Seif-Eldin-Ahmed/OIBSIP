import { AppLink, useAuth } from '../context/app-context.jsx'
import { Sidebar } from './Sidebar.jsx'
import { isAdminDemoPath } from '../services/admin-demo-data.js'

export function AppShell({ children, onLogout, toast }) {
  const { user: authUser } = useAuth()
  const demo = isAdminDemoPath()
  const user = demo ? null : authUser
  return <div className={demo ? "app-shell demo-experience" : "app-shell"}><a className="skip-link" href="#main-content">Skip to content</a><header className="app-header"><AppLink to="/" className="app-brand"><span className="brand-mark">P</span><span>pomodoro<small>NEAPOLITAN, DELIVERED</small></span></AppLink><nav className="header-links" aria-label="Quick links"><AppLink to="/menu">Menu</AppLink><AppLink to="/builder">Build a pizza</AppLink>{user?.role === 'customer' && <AppLink to="/orders">My orders</AppLink>}</nav><div className="header-actions">{user ? <><span className="header-user">{user.name.split(' ')[0]}</span><button className="header-signout" onClick={onLogout}>Sign out</button></> : <AppLink className="header-login" to="/login">Sign in</AppLink>}{demo ? <AppLink className="header-demo" to="/">Exit Demo</AppLink> : <AppLink className="header-demo" to="/admin-demo">Admin Demo</AppLink>}<AppLink className="header-bag" to="/cart">Your bag</AppLink></div></header>{demo && <div className="demo-banner"><strong>DEMO MODE — READ ONLY</strong><span>All information shown is fictional sample data. Admin actions are unavailable.</span></div>}<div className="app-preview-ribbon"><span>FRESH FROM THE OVEN</span><span>Slow dough · bright ingredients · straight to your door</span></div><div className="app-workspace"><Sidebar /><main id="main-content" className="app-main">{children}</main></div><footer className="app-footer"><span>Pomodoro — made for the love of pizza.</span><span>Hand-stretched · Hearth-baked · Delivered with care</span></footer>{toast && <div className="app-toast" role="status">{toast}</div>}</div>
}
