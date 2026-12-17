# Nimbus Browser

Nimbus Browser is an educational cloud-browser project with an Opera-inspired browser interface and a remote Chromium engine controlled through Playwright. It includes isolated browser profiles, bookmarks, history, downloads, named workspaces, and **WorkGuard** session checkpoint and recovery features.

> **Project status:** supervised-demo / competition candidate. It is not production-certified and must not be exposed as an unrestricted public browser. Review the [security notes](SECURITY-THREAT-MODEL.md) and deployment release gates before hosting it.

## Screenshots

These are genuine screenshots captured from the running application.

| Browser home | Profile management |
|---|---|
| ![Nimbus browser home](screenshots/01-browser-home.png) | ![Profile management](screenshots/02-profile-management.png) |

| Settings and WorkGuard | Bookmarks |
|---|---|
| ![Settings and WorkGuard](screenshots/03-settings-workguard.png) | ![Bookmarks](screenshots/04-bookmarks.png) |

| Downloads | Browsing a live website |
|---|---|
| ![Downloads](screenshots/05-downloads.png) | ![Live webpage](screenshots/06-live-webpage.png) |

## Main features

- Remote Chromium browsing through Playwright, with tab creation, navigation, switching, closing, zoom, find-in-page, and streamed browser frames.
- Browser profiles with separate Playwright contexts and profile-scoped data.
- Bookmarks, browsing history, downloads, and configurable sidebar tools.
- Named workspaces: save, restore, rename, duplicate, delete, export/import, and bounded version history.
- WorkGuard checkpoints, recovery history, fallback to a previous valid checkpoint, and recovery-confidence reporting.
- A non-destructive Recovery Lab for testing recovery scenarios.
- Backend unit tests, static verification, and a Chromium BrowserContext isolation diagnostic.

## Technology stack

- **Frontend:** React, TypeScript, Vite, Lucide
- **Backend:** Node.js, Express, Socket.IO
- **Browser automation:** Playwright and Chromium
- **Validation:** Zod
- **Deployment options:** Docker/Caddy on an Ubuntu VM, or a restricted frontend-hosting + backend-tunnel demo setup

## Repository structure

```text
nimbus-browser/
├── backend/                  # Express API, Socket.IO, Playwright, tests
│   ├── .env.example
│   ├── package.json
│   └── package-lock.json
├── frontend/                 # React + TypeScript + Vite application
│   ├── .env.example
│   ├── package.json
│   └── package-lock.json
├── deploy/
│   ├── AZURE-VM-GUIDE.md      # Azure VM deployment instructions
│   └── azure/                 # Docker Compose, Caddy, setup script, env template
├── scripts/                   # Static verification script
├── screenshots/               # Actual application screenshots used above
├── Dockerfile
├── .dockerignore
├── .gitignore
├── LICENSE
├── README.md
├── USER-MANUAL.md
├── OPERATOR-MANUAL.md
├── SECURITY-THREAT-MODEL.md
└── DEPLOYMENT-OPTION-A.md
```

## Run locally on Windows

### Requirements

- Windows 10/11
- Node.js 22.12 or newer (Node.js 24 is suitable)
- npm
- Internet access for the initial dependency and Chromium installation

### Quick start

1. Download or clone this repository.
2. Open PowerShell in the repository root.
3. Start the backend in one PowerShell window:

   ```powershell
   .\START-BACKEND.ps1
   ```

4. Start the frontend in a second PowerShell window:

   ```powershell
   .\START-FRONTEND.ps1
   ```

5. Open the Vite URL printed in the frontend terminal (normally `http://localhost:5173`).

The backend launcher creates `backend/.env` from `backend/.env.example` if it does not exist. For local development, the frontend API defaults to `http://localhost:3001`. Local development does not require login accounts unless `APP_USERS` is configured.

### Manual installation

Backend:

```powershell
cd backend
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd start
```

Frontend, in a second PowerShell window:

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

## Configuration

Copy the relevant example file and change values for your environment:

- `backend/.env.example` → `backend/.env`
- `frontend/.env.example` → `frontend/.env`
- `deploy/azure/.env.example` → `deploy/azure/.env` (Azure deployment only)

Important backend variables:

| Variable | Purpose |
|---|---|
| `PORT` | Backend HTTP port; defaults to `3001` locally |
| `FRONTEND_ORIGIN` | Exact frontend origin, including scheme and optional port, without a path |
| `MAX_SESSIONS` | Concurrent browser-session limit |
| `MAX_TABS_PER_SESSION` | Maximum tabs per session |
| `SESSION_TTL_MS` | Absolute session lifetime |
| `IDLE_TIMEOUT_MS` | Idle-session timeout |
| `APP_USERS` | Optional login accounts; required for production mode |
| `AUTH_SECRET` | Secret used to sign login tokens; required when production login is enabled |

Frontend:

- `VITE_API_URL` — public backend origin, such as `http://localhost:3001`. Do not put secrets in frontend environment variables.

**Never commit real `.env` files, passwords, tokens, browser profiles, checkpoints, or downloaded user files.** The `.gitignore` excludes these; the `.env.example` files contain placeholders only.

## Verification

Run backend tests and static checks:

```powershell
cd backend
npm.cmd ci
npm.cmd test
npm.cmd run verify:static
```

Run the actual Chromium context-isolation diagnostic (requires the Playwright Chromium binary):

```powershell
npm.cmd run browser:check
```

Check the frontend:

```powershell
cd frontend
npm.cmd ci
npm.cmd run build
npm.cmd run lint
```

`RUN-PHASE-11-VERIFICATION.ps1` provides a repeatable Windows verification sequence. See the operator manual for troubleshooting.

## Deployment

Two documented approaches are included:

- [Azure VM deployment guide](deploy/AZURE-VM-GUIDE.md) — Dockerized backend with Caddy HTTPS and a separately hosted frontend.
- [Restricted tunnel deployment guide](DEPLOYMENT-OPTION-A.md) — frontend hosting with the backend running on a controlled Windows host.

**Security release gate:** This project runs a remote browser and can be abused if exposed carelessly. Application URL/DNS checks alone do not fully prevent DNS-rebinding/time-of-check/time-of-use attacks. Before any external access, enforce outbound network filtering at the infrastructure/container layer to block loopback, private, link-local, metadata, and other internal destinations. Also use HTTPS, access restrictions, provider-level rate limits, private persistent storage, backups, and a single backend instance. If these controls cannot be provided, run the project locally for demonstrations only.

No public deployment, end-to-end hosting test, or production security certification is claimed by this repository.

## Documentation

- [User manual](USER-MANUAL.md)
- [Operator manual](OPERATOR-MANUAL.md)
- [Security threat model](SECURITY-THREAT-MODEL.md)
- [Restricted tunnel deployment](DEPLOYMENT-OPTION-A.md)
- [Azure VM deployment](deploy/AZURE-VM-GUIDE.md)

## License

This project is provided under the [MIT License](LICENSE).
