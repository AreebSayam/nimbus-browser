import { useEffect, useState, type FormEvent, type ReactNode } from 'react'

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/+$/, '')
const LOGIN_TOKEN_KEY = 'opera-login-token'

type Status = 'checking' | 'open' | 'login' | 'error'
type Mode = 'login' | 'signup'

// Shows a sign-in / create-account screen first when the backend requires accounts.
export default function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('checking')
  const [mode, setMode] = useState<Mode>('login')
  const [signupEnabled, setSignupEnabled] = useState(true)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function check() {
      try {
        const response = await fetch(`${API_BASE_URL}/auth/config`, { cache: 'no-store' })
        const data = await response.json()
        if (cancelled) return
        setSignupEnabled(data.signupEnabled !== false)
        if (!data.loginRequired || sessionStorage.getItem(LOGIN_TOKEN_KEY)) setStatus('open')
        else setStatus('login')
      } catch {
        if (!cancelled) setStatus('error')
      }
    }
    check()
    return () => { cancelled = true }
  }, [])

  function switchMode(next: Mode) {
    setMode(next)
    setError('')
    setPassword('')
    setConfirm('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (mode === 'signup' && password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/auth/${mode === 'signup' ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || (mode === 'signup' ? 'Sign-up failed.' : 'Login failed.'))
      if (data.loginToken) sessionStorage.setItem(LOGIN_TOKEN_KEY, data.loginToken)
      sessionStorage.setItem('opera-username', data.username || username.trim().toLowerCase())
      if (data.createdAt) sessionStorage.setItem('opera-account-since', String(data.createdAt))
      else sessionStorage.removeItem('opera-account-since')
      // Browser data is kept per account, so forget the previous account's profile id.
      localStorage.removeItem('opera-active-profile-id')
      localStorage.removeItem('opera-recovery-id')
      sessionStorage.removeItem('opera-session-token')
      setPassword('')
      setConfirm('')
      setStatus('open')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  if (status === 'open') return <>{children}</>

  const signup = mode === 'signup'

  return (
    <div className="auth-gate">
      <style>{`
        .auth-gate{min-height:100vh;display:flex;align-items:center;justify-content:center;background:#121216;color:#f2f2f5;font-family:system-ui,'Segoe UI',Roboto,sans-serif;padding:16px;box-sizing:border-box}
        .auth-card{width:100%;max-width:360px;background:#1c1c22;border:1px solid #2e2e38;border-radius:14px;padding:28px;box-shadow:0 10px 30px rgba(0,0,0,.4)}
        .auth-card h1{margin:0 0 4px;font-size:22px;color:#fff}
        .auth-card p{margin:0 0 20px;font-size:14px;color:#a5a5b3}
        .auth-card label{display:block;font-size:13px;margin:12px 0 6px;color:#c9c9d4}
        .auth-card input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #3a3a46;background:#121216;color:#fff;font-size:15px}
        .auth-card input:focus{outline:2px solid #6d5dfc;border-color:transparent}
        .auth-card button.auth-primary{width:100%;margin-top:20px;padding:11px;border:0;border-radius:8px;background:#6d5dfc;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
        .auth-card button:disabled{opacity:.6;cursor:default}
        .auth-error{margin-top:14px;font-size:13px;color:#ff7b86}
        .auth-hint{margin-top:6px;font-size:12px;color:#8a8a99}
        .auth-switch{margin-top:18px;text-align:center;font-size:13px;color:#a5a5b3}
        .auth-switch button{background:none;border:0;color:#a99dff;cursor:pointer;font-size:13px;font-weight:600;padding:0}
      `}</style>
      <form className="auth-card" onSubmit={submit}>
        <h1>Nimbus Browser</h1>
        {status === 'checking' && <p>Connecting…</p>}
        {status === 'error' && (
          <>
            <p>Cannot reach the server. It may be waking up; wait a moment and retry.</p>
            <button type="button" className="auth-primary" onClick={() => window.location.reload()}>Retry</button>
          </>
        )}
        {status === 'login' && (
          <>
            <p>{signup ? 'Create your free account.' : 'Sign in to continue.'}</p>
            <label htmlFor="auth-user">Username</label>
            <input id="auth-user" value={username} onChange={(e) => setUsername(e.target.value)}
              autoComplete="username" autoCapitalize="none" required autoFocus
              {...(signup ? { minLength: 3, maxLength: 32 } : {})} />
            {signup && <div className="auth-hint">3-32 characters: letters, numbers, . - _</div>}
            <label htmlFor="auth-pass">Password</label>
            <input id="auth-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete={signup ? 'new-password' : 'current-password'} required
              {...(signup ? { minLength: 8, maxLength: 128 } : {})} />
            {signup && <div className="auth-hint">At least 8 characters</div>}
            {signup && (
              <>
                <label htmlFor="auth-confirm">Confirm password</label>
                <input id="auth-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password" required />
              </>
            )}
            <button type="submit" className="auth-primary" disabled={busy}>
              {busy ? (signup ? 'Creating account…' : 'Signing in…') : (signup ? 'Create account' : 'Sign in')}
            </button>
            {error && <div className="auth-error" role="alert">{error}</div>}
            {signupEnabled && (
              <div className="auth-switch">
                {signup ? 'Already have an account? ' : 'New here? '}
                <button type="button" onClick={() => switchMode(signup ? 'login' : 'signup')}>
                  {signup ? 'Sign in' : 'Create an account'}
                </button>
              </div>
            )}
          </>
        )}
      </form>
    </div>
  )
}
