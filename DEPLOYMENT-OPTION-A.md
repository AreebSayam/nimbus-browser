# Deployment Guide — Option A (Frontend Hosting + Backend Tunnel)

## Topology

- **Frontend:** build the React/Vite app and publish the `frontend/dist/` output on a static frontend host.
- **Backend:** run the Express + Playwright + Chromium backend on the Windows machine that owns the browser runtime.
- **Connection:** expose backend port `3001` through an HTTPS tunnel that supports WebSocket upgrades. Keep the Windows machine awake and the backend/tunnel processes running during the demo.
- **Persistence:** keep `backend/checkpoints/`, `backend/profiles/` and `backend/downloads/` on the same private disk. Do not delete or reset these folders between sessions if recovery/workspaces must persist.

This is a controlled demonstration topology, not a highly available cloud browser service. The local machine is the compute host and single point of failure.

## Configuration sequence

1. Choose and configure a static frontend host. Set its build command to `npm ci && npm run build` with the working directory `frontend`; publish `frontend/dist/`.
2. Configure the frontend build variable `VITE_API_URL` to the backend tunnel's HTTPS origin (scheme + host, no path). This value is public and must not contain secrets.
3. On the Windows backend machine, create `backend/.env` from `.env.example` and set:

```env
PORT=3001
FRONTEND_ORIGIN=https://YOUR-FRONTEND-HOST
MAX_SESSIONS=2
MAX_TABS_PER_SESSION=8
SESSION_TTL_MS=3600000
IDLE_TIMEOUT_MS=1800000
```

4. Install backend dependencies and Chromium:

```powershell
cd backend
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd test
npm.cmd run verify:static
npm.cmd run browser:check
npm.cmd start
```

5. Start the HTTPS tunnel to `http://localhost:3001`. Configure it to support WebSocket traffic. Apply an access policy/allowlist compatible with browser API requests and Socket.IO handshakes; a tunnel landing-page login that blocks cross-origin API/WebSocket requests is not sufficient.
6. Rebuild/redeploy the frontend with the exact backend tunnel HTTPS origin in `VITE_API_URL`.
7. Test the deployed frontend from a separate browser/device. Verify API session creation, Socket.IO connect, browser frame streaming, navigation, two tabs, profile switching, workspace save/restore, downloads, frontend refresh and backend restart recovery.
8. Confirm the backend's storage folders survive process restart and host restart. Verify the recovery history and workspace records remain present.

## Critical release gate

Do not make the backend tunnel unrestricted/public merely to make the demo URL work. This application does not yet provide real user accounts or infrastructure-level egress enforcement. App-level DNS validation has a DNS-rebinding/TOCTOU limitation. A publicly reachable remote browser can be abused to access internal services if the deployment network does not enforce outbound restrictions.

Before any external audience can use the service, the deployment must provide all of the following:

- HTTPS and WebSocket support.
- Access control or a restricted audience compatible with the app's HTTP and Socket.IO traffic.
- Network/container egress filtering at connection time, blocking loopback, private, link-local, metadata and other internal destinations.
- Provider-level rate limits/abuse monitoring.
- Private persistent storage and a tested backup/restore procedure.
- One backend instance only; current session state and writer locks are process-local.

If the tunnel/access provider cannot meet these controls, use the project locally on the demo machine rather than expose the backend publicly.

## Availability and capacity expectations

The backend runs on the Windows machine and stops being available when it sleeps, loses internet, closes Chromium or terminates the tunnel. The default limit is two concurrent sessions and eight tabs per session. This is a demo capacity limit, not a measured performance guarantee. No public deployment has been performed as part of Phase 11 packaging because no hosting/tunnel account or access policy was supplied.
