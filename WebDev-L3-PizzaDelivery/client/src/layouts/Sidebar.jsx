import { useState } from 'react'
import { AppLink, useAuth, useNavigation } from '../context/app-context.jsx'
import { isAdminDemoPath } from '../services/admin-demo-data.js'

const customerLinks = [
  { to: '/', label: 'Home', icon: 'home' }, { to: '/menu', label: 'Pizza menu', icon: 'pizza-slice' }, { to: '/builder', label: 'Build a pizza', icon: 'sparkle' }, { to: '/cart', label: 'Your bag', icon: 'bag' },
]
const accountLinks = [{ to: '/account', label: 'Account overview', icon: 'account' }, { to: '/orders', label: 'My orders', icon: 'orders' }]
const adminLinks = [{ to: '/admin', label: 'Overview', icon: 'overview' }, { to: '/admin/orders', label: 'Manage orders', icon: 'arrow' }, { to: '/admin/pizzas', label: 'Manage pizzas', icon: 'pizza' }, { to: '/admin/inventory', label: 'Inventory', icon: 'inventory' }]

const sidebarIconShapes = {
  home: <><path d="m2.25 7 5.75-4.5L13.75 7v6.25a.75.75 0 0 1-.75.75H3a.75.75 0 0 1-.75-.75V7Z" /><path d="M6 14V9.5h4V14" /></>,
  pizza: <><circle cx="8" cy="8" r="6.15" /><path d="M3.55 3.75c2.5.9 4.85 3.1 6.1 6.25" /><circle cx="10.8" cy="5.45" r=".65" /><circle cx="6.1" cy="9.7" r=".65" /><circle cx="10.8" cy="11.1" r=".65" /></>,
  'pizza-slice': <><path d="m2.25 13.15 5.1-10.7a.72.72 0 0 1 1.3 0l5.1 10.7a.72.72 0 0 1-.85 1.02L8 12.9l-4.9 1.27a.72.72 0 0 1-.85-1.02Z" /><circle cx="6.5" cy="8" r=".55" /><circle cx="9.5" cy="6.5" r=".55" /><circle cx="10" cy="10.5" r=".55" /></>,
  sparkle: <><path d="M8 1.8 9.45 6.55 14.2 8l-4.75 1.45L8 14.2l-1.45-4.75L1.8 8l4.75-1.45L8 1.8Z" /><path d="m12.7 1.8.55 1.95 1.95.55-1.95.55-.55 1.95-.55-1.95-1.95-.55 1.95-.55.55-1.95Z" /></>,
  bag: <><path d="M3 5.25h10l.75 8.5H2.25L3 5.25Z" /><path d="M5.5 5.25V4a2.5 2.5 0 0 1 5 0v1.25" /></>,
  account: <><circle cx="8" cy="8" r="6.15" /><circle cx="8" cy="6.1" r="2" /><path d="M4.35 12.5c.7-1.65 2-2.5 3.65-2.5s2.95.85 3.65 2.5" /></>,
  orders: <><path d="M5 3.1h8.25v9.8H5z" /><path d="M2.75 5.25v8.5h8.5M7.2 6h4.1M7.2 8.5h4.1M7.2 11h2.5" /></>,
  overview: <><rect x="2" y="2" width="5" height="5" rx=".6" /><rect x="9" y="2" width="5" height="5" rx=".6" /><rect x="2" y="9" width="5" height="5" rx=".6" /><rect x="9" y="9" width="5" height="5" rx=".6" /></>,
  arrow: <><path d="M4 12 12.5 3.5M6 3.5h6.5V10" /><path d="M3 3.5v9.5h9.5" /></>,
  inventory: <><path d="M2 3h12v10H2zM2 7h12M6 3v4m4-4v4M6 7v6m4-6v6" /></>,
  signin: <><path d="M8.5 3H13v10H8.5" /><path d="M2 8h8M7 5l3 3-3 3" /></>,
  add: <><path d="M8 2.25v11.5M2.25 8h11.5" /></>,
}

export function SidebarIcon({ name }) {
  return <svg className="rail-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">{sidebarIconShapes[name]}</svg>
}

function isActive(path, to) {
  const routePath = path === '/admin/login'
    ? '/login'
    : path === '/admin-demo'
      ? '/admin'
      : path.startsWith('/admin-demo/')
        ? path.replace('/admin-demo', '/admin')
        : path

  return to === '/'
    ? routePath === '/'
    : to === '/admin'
      ? routePath === '/admin'
      : routePath === to || routePath.startsWith(`${to}/`)
}

export function Sidebar() {
  const { user: authUser } = useAuth()
  const { path } = useNavigation()
  const [mobileOpen, setMobileOpen] = useState(false)
  const demo = isAdminDemoPath()
  const user = demo ? null : authUser
  const userIsAdmin = user?.role === 'admin' || user?.role === 'demoAdmin'
  const groups = [
    { title: 'Shop & customize', note: 'ORDERING', entries: customerLinks },
    { title: user ? (userIsAdmin ? 'Admin account' : 'Your account') : 'Your account', note: user ? 'ACCOUNT' : 'SIGN IN', entries: user ? (userIsAdmin ? [{ to: '/admin', label: 'Admin overview', icon: 'account' }] : accountLinks) : [{ to: '/login', label: 'Sign in', icon: 'signin' }, { to: '/register', label: 'Create account', icon: 'add' }] },
    ...(userIsAdmin || demo ? [{ title: demo ? 'Demo restaurant tools' : 'Restaurant tools', note: demo ? 'DEMO' : 'ADMIN', entries: adminLinks }] : []),
  ]
  const closeMobile = () => setMobileOpen(false)
  return <aside className={`app-rail ${mobileOpen ? 'mobile-open' : ''}`}>
    <button className="mobile-nav-toggle" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}><span aria-hidden="true">☰</span> Browse sections <b>{mobileOpen ? '−' : '+'}</b></button>
    <div className="rail-inner">
      <div className="rail-heading"><span>YOUR POMODORO</span><small>{user ? `Signed in as ${user.name}` : 'A little slice of Naples'}</small></div>
      <nav aria-label="Main navigation" className="rail-groups">{groups.map((group) => <NavGroup key={group.title} {...group} path={path} closeMobile={closeMobile} />)}</nav>
      <div className="rail-help"><span className="availability-dot" /> Freshly made, always<small>Order online for delivery</small></div>
    </div>
  </aside>
}

function NavGroup({ title, note, entries, path, closeMobile }) {
  const [expanded, setExpanded] = useState(true)
  return <section className="rail-group"><button className="rail-group-heading" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span><b>{title}</b><small>{note}</small></span><i>{expanded ? '−' : '+'}</i></button>{expanded && <div className="rail-items">{entries.map((entry) => {
    const active = isActive(path.split('?')[0], entry.to)
    return <AppLink key={entry.to} to={entry.to} aria-current={active ? 'page' : undefined} onClick={closeMobile} className={`rail-item ${active ? 'active' : ''}`}><span><SidebarIcon name={entry.icon} /></span>{active && <span className="active-rail-indicator" aria-hidden="true" />}{entry.label}{active && <i />}</AppLink>
  })}</div>}</section>
}
