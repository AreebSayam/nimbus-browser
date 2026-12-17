import { useEffect, useState, type FormEvent, type ReactNode } from 'react'

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/+$/, '')
const LOGIN_TOKEN_KEY = 'opera-login-token'

type Status = 'checking' | 'open' | 'login' | 'error'

// Shows a login screen first when the backend requires accounts.
// When login is not required (local development) it renders the app directly.
export default function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('checking')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function check() {
      try {
        const response = await fetch(`${API_BASE_URL}/auth/config`, { cache: 'no-store' })
        const data = await response.json()
        if (cancelled) return
        if (!data.loginRequired || sessionStorage.getItem(LOGIN_TOKEN_KEY)) setStatus('open')
        else setStatus('login')
      } catch {
        if (!cancelled) setStatus('error')
      }
    }
    check()
    return () => { cancelled = true }
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Login failed.')
      if (data.loginToken) sessionStorage.setItem(LOGIN_TOKEN_KEY, data.loginToken)
      setPassword('')
      setStatus('open')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.')
    } finally {
      setBusy(false)
    }
  }

  if (status === 'open') return <>{children}</>

  return (
    <div className="auth-gate">
      <style>{`
        .auth-gate{min-height:100vh;display:flex;align-items:center;justify-content:center;background:#121216;color:#f2f2f5;font-family:system-ui,'Segoe UI',Roboto,sans-serif;padding:16px;box-sizing:border-box}
        .auth-card{width:100%;max-width:360px;background:#1c1c22;border:1px solid #2e2e38;border-radius:14px;padding:28px;box-shadow:0 10px 30px rgba(0,0,0,.4)}
        .auth-card h1{margin:0 0 4px;font-size:22px;color:#fff}
        .auth-card p{margin:0 0 20px;font-size:14px;color:#a5a5b3}
        .auth-card label{display:block;font-size:13px;margin:12px 0 6px;color:#c9c9d4}
        .auth-card input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #3a3a46;background:#121216;color:#fff;font-size:15px}
        .auth-card input:focus{outline:2px solid #ff1b2d;border-color:transparent}
        .auth-card button{width:100%;margin-top:20px;padding:11px;border:0;border-radius:8px;background:#ff1b2d;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
        .auth-card button:disabled{opacity:.6;cursor:default}
        .auth-error{margin-top:14px;font-size:13px;color:#ff7b86}
      `}</style>
      <form className="auth-card" onSubmit={submit}>
        <h1>Opera Cloud Browser</h1>
        {status === 'checking' && <p>Connecting…</p>}
        {status === 'error' && (
          <>
            <p>Cannot reach the server. It may be waking up; wait a moment and retry.</p>
            <button type="button" onClick={() => window.location.reload()}>Retry</button>
          </>
        )}
        {status === 'login' && (
          <>
            <p>Log in to continue.</p>
            <label htmlFor="auth-user">Username</label>
            <input id="auth-user" value={username} onChange={(e) => setUsername(e.target.value)}
              autoComplete="username" autoCapitalize="none" required autoFocus />
            <label htmlFor="auth-pass">Password</label>
            <input id="auth-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password" required />
            <button type="submit" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
            {error && <div className="auth-error" role="alert">{error}</div>}
          </>
        )}
      </form>
    </div>
  )
}
