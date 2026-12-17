# Opera Cloud Browser — Operator Manual

## Runtime requirements

- Node.js 22.12+ (Node 24 is suitable) and npm.
- A persistent Node.js process and Playwright Chromium with OS dependencies.
- Writable, private persistent storage for `backend/checkpoints/`, `backend/profiles/` and `backend/downloads/`.
- HTTPS ingress with WebSocket support for remote access.
- Network/container egress controls that block loopback, private, link-local, metadata and reserved internal destinations.

## Local Windows start

From the project root, run `START-BACKEND.ps1` and `START-FRONTEND.ps1` in separate PowerShell windows. The scripts create `.env` files from examples and run `npm.cmd ci` when dependencies are absent. Review both environment files before use.

## Configuration

Backend `.env`:

- `PORT` — listen port.
- `FRONTEND_ORIGIN` — exact browser-visible frontend origin, no path or trailing slash.
- `MAX_SESSIONS` — concurrent contexts (1–2).
- `MAX_TABS_PER_SESSION` — maximum open tabs (1–10; UI/workspaces are designed around eight).
- `SESSION_TTL_MS` — absolute session lifetime.
- `IDLE_TIMEOUT_MS` — inactivity timeout.

Frontend `.env`:

- `VITE_API_URL` — backend public HTTPS origin for remote use, or localhost for local development.

Never place a backend secret in a `VITE_*` variable.

## Verification

Run from `backend/`:

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run verify:static
npm.cmd run browser:check
```

Run from `frontend/`:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run lint
```

`browser:check` launches actual Playwright Chromium and verifies that two BrowserContexts keep cookies/localStorage separate using a local test server. It does not test the public website, full backend API, or production deployment.

## Health checks

- `GET /health/live`: process liveness.
- `GET /health/ready`: ready only when Chromium is connected.
- `GET /health`: readiness alias.

## Storage and backups

- `backend/checkpoints/`: primary/previous checkpoint generations and recovery history.
- `backend/profiles/`: profile definitions, Playwright storage state and named workspaces.
- `backend/downloads/`: downloaded files grouped by recovery identity/profile.

These directories contain sensitive browsing data. Restrict filesystem access, keep them out of source control, use encrypted/private persistent volumes where available, define retention and backup policies, and test restoration from backups. Profile deletion removes the profile's workspace file, storage snapshots, checkpoints and downloads. Session ending without recovery preservation removes checkpoint generations; profile storage and named workspaces remain.

## Capacity and scaling

The current session map and profile writer locks are process-local. Run a single backend instance. Do not scale horizontally without shared session coordination, distributed locks, durable metadata storage and cross-instance tests. The current product defaults to two concurrent sessions and eight tabs per session; actual capacity depends on host RAM/CPU.

## Security operations

- Keep HTTPS enabled.
- Configure provider-level rate limiting and abuse monitoring; the built-in guest limiter is per-process and per-IP, not a complete abuse-control layer.
- Restrict backend access to the intended frontend and trusted users.
- Apply outbound network egress filtering at the infrastructure/container layer. App-level DNS checks do not eliminate DNS rebinding or TOCTOU risk.
- Anonymous guest recovery IDs are bearer secrets, not account identities. Do not treat Origin checks as authentication.
- Dashboard security flags are implementation-status indicators, not a penetration test or certification. Windows ACLs are not verified by the POSIX mode indicator.

## Troubleshooting

- **Frontend cannot connect:** verify backend process, `VITE_API_URL`, HTTPS scheme, exact `FRONTEND_ORIGIN`, tunnel/proxy WebSocket support and browser console errors.
- **Backend refuses to start:** check `.env` values and confirm Chromium dependencies are installed.
- **Readiness is 503:** inspect backend logs; `/health/ready` requires Chromium to be connected.
- **Recovery is partial:** inspect WorkGuard confidence/history; verify persistent folders, permissions, URL availability and profile storage snapshots.
- **Workspace restore fails:** check the browser connection, saved URL validity and backend logs. Restore pre-validates destinations before closing the current tabs.
- **Downloads disappear after redeploy:** ensure `backend/downloads/` is mounted on persistent storage.

## Shutdown

Stop with Ctrl+C. The backend attempts to persist profile state/checkpoints and close sessions during graceful shutdown. Do not assume a forced process kill has completed these writes.
