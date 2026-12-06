/* eslint react-refresh/only-export-components: off */
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { apiRequest, refreshSession, setAccessToken } from '../services/api.js'
import { isAdminDemoPath } from '../services/admin-demo-data.js'

const AuthContext = createContext(null)
const NavigationContext = createContext(null)
const CartContext = createContext(null)

function readSavedCart() {
  try { return JSON.parse(localStorage.getItem('pomodoro-cart') || '[]') } catch { return [] }
}

export function CartProvider({ children }) {
  const [items, setItems] = useState(readSavedCart)
  useEffect(() => { try { localStorage.setItem('pomodoro-cart', JSON.stringify(items)) } catch { /* cart remains usable for the current tab */ } }, [items])
  const value = useMemo(() => ({ items, add(item) { setItems((old) => [...old, { ...item, key: `${Date.now()}-${Math.random().toString(16).slice(2)}` }]) }, remove(key) { setItems((old) => old.filter((item) => item.key !== key)) }, setQuantity(key, quantity) { setItems((old) => old.map((item) => item.key === key ? { ...item, quantity } : item)) }, clear() { setItems([]) } }), [items])
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export function useCart() {
  const value = useContext(CartContext)
  if (!value) throw new Error('useCart must be used inside CartProvider')
  return value
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(isAdminDemoPath)
  useEffect(() => {
    let active = true
    if (isAdminDemoPath()) return () => { active = false }
    const expireSession = () => { if (active) setUser(null) }
    window.addEventListener('pomodoro:session-expired', expireSession)
    refreshSession().then((payload) => {
      if (active) setUser(payload.user || null)
    }).catch(() => {
      if (active) { setUser(null); setAccessToken(null) }
    }).finally(() => { if (active) setReady(true) })
    return () => { active = false; window.removeEventListener('pomodoro:session-expired', expireSession) }
  }, [])
  const value = useMemo(() => ({ user, ready, setUser, async login(path, credentials) {
    const payload = await apiRequest(path, { method: 'POST', body: credentials, auth: false })
    setAccessToken(payload.accessToken)
    setUser(payload.user)
    return payload
  }, async logout() {
    try { await apiRequest('/auth/logout', { method: 'POST', auth: false }) } finally { setAccessToken(null); setUser(null) }
  } }), [user, ready])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}

export function NavigationProvider({ children }) {
  const [path, setPath] = useState(`${window.location.pathname}${window.location.search}`)
  useEffect(() => {
    const onPop = () => setPath(`${window.location.pathname}${window.location.search}`)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const navigate = (to, { replace = false } = {}) => {
    if (replace) window.history.replaceState({}, '', to)
    else window.history.pushState({}, '', to)
    setPath(`${window.location.pathname}${window.location.search}`)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  return <NavigationContext.Provider value={{ path, navigate }}>{children}</NavigationContext.Provider>
}

export function useNavigation() {
  const value = useContext(NavigationContext)
  if (!value) throw new Error('useNavigation must be used inside NavigationProvider')
  return value
}

export function AppLink({ to, children, className, onClick, ...props }) {
  const { navigate } = useNavigation()
  const destination = isAdminDemoPath() && to.startsWith('/admin') ? to.replace(/^\/admin/, '/admin-demo') : to
  return <a href={destination} className={className} onClick={(event) => {
    onClick?.(event)
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    if (isAdminDemoPath() && !destination.startsWith('/admin-demo')) {
      window.location.assign(destination)
      return
    }
    navigate(destination)
  }} {...props}>{children}</a>
}
