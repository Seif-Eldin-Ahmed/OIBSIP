import { adminDemoResponse, isAdminDemoPath } from './admin-demo-data.js'
const LOCAL_API_BASE = 'http://localhost:5000/api'
const configuredApiBase = import.meta.env.VITE_API_BASE_URL?.trim()
const API_BASE = (configuredApiBase || (import.meta.env.DEV ? LOCAL_API_BASE : '/api')).replace(/\/$/, '')
let accessToken = null
let refreshPromise = null

export function setAccessToken(token) { accessToken = token || null }

export async function getAuthorizationHeaders() {
  await refreshAccessToken()
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
}

function assertApiBaseConfigured() {
  if (!API_BASE) {
    throw new Error('VITE_API_BASE_URL must be set to the deployed API base URL, including /api.')
  }

  if (import.meta.env.PROD && API_BASE !== '/api') {
    let apiUrl
    try {
      apiUrl = new URL(API_BASE)
    } catch {
      throw new Error('VITE_API_BASE_URL must be an absolute HTTP or HTTPS URL.')
    }

    if (!['http:', 'https:'].includes(apiUrl.protocol) || !apiUrl.hostname) {
      throw new Error('VITE_API_BASE_URL must be an absolute HTTP or HTTPS URL.')
    }

    const hostname = apiUrl.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '')
    const isLoopback = hostname === 'localhost'
      || hostname.endsWith('.localhost')
      || /^127(?:\.\d{1,3}){3}$/.test(hostname)
      || hostname === '0.0.0.0'
      || hostname === '::1'

    if (isLoopback) {
      throw new Error('VITE_API_BASE_URL cannot point to localhost in production.')
    }
  }
}

async function readResponse(response) {
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(payload.message || `Request failed (${response.status})`)
    error.status = response.status
    error.payload = payload
    throw error
  }
  return payload
}

async function refreshAccessToken() {
  assertApiBaseConfigured()

  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
      .then(readResponse)
      .then((payload) => { setAccessToken(payload.accessToken); return payload })
      .catch((error) => { setAccessToken(null); throw error })
      .finally(() => { refreshPromise = null })
  }
  return refreshPromise
}

export async function apiRequest(path, options = {}) {
  if (isAdminDemoPath()) {
    const method = (options.method || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') throw new Error('This action is unavailable in Demo Mode. The experience is read-only.')
    return adminDemoResponse(path)
  }
  assertApiBaseConfigured()

  const { method = 'GET', body, auth = true, retry = true, headers = {} } = options
  const request = () => fetch(`${API_BASE}${path}`, {
    method,
    credentials: 'include',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  let response = await request()
  if (response.status === 401 && auth && retry && !path.startsWith('/auth/refresh')) {
    try {
      await refreshAccessToken()
      response = await request()
    } catch {
      setAccessToken(null)
      window.dispatchEvent(new Event('pomodoro:session-expired'))
    }
  }
  return readResponse(response)
}

export const apiBaseUrl = API_BASE
export const refreshSession = refreshAccessToken
