export function PageHeading({ eyebrow, title, copy, action }) { return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1>{copy && <p>{copy}</p>}</div>{action}</div> }
export function Loading({ label = 'Loading…' }) { return <div className="state-card loading-state" role="status"><span className="spinner" />{label}</div> }
export function ErrorMessage({ error, onRetry }) { return <div className="notice error-notice" role="alert"><span>{error || 'Something went wrong. Please try again.'}</span>{onRetry && <button onClick={onRetry}>Try again</button>}</div> }
export function EmptyState({ title, copy, action }) { return <div className="state-card empty-state"><span className="empty-mark">✳</span><h2>{title}</h2><p>{copy}</p>{action}</div> }
export function Notice({ children, tone = 'info' }) { return <div className={`notice ${tone}-notice`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div> }
export function Price({ value }) { return new Intl.NumberFormat('en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 2 }).format(Number(value || 0) / 1) }
export function StatusPill({ status }) { return <span className={`order-status status-${String(status).replaceAll('_', '-')}`}>{String(status || 'unknown').replaceAll('_', ' ')}</span> }

export { AppShell } from '../layouts/AppShell.jsx'
export { Sidebar } from '../layouts/Sidebar.jsx'
