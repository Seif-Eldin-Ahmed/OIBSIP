const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api').replace(/\/$/, '')
let accessToken = null
let refreshPromise = null

export function setAccessToken(token) { accessToken = token || null }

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
