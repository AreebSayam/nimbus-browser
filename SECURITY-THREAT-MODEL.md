# Security Threat Model — Phase 11

## Scope and trust boundaries

The system consists of a browser-based React frontend, an Express/Socket.IO backend, Playwright Chromium, and local/persistent filesystem storage. The frontend is not the browser engine: the backend owns the remote pages and streams rendered frames and receives user input.

Trust boundaries:

1. User browser ↔ frontend origin.
2. Frontend origin ↔ backend HTTP API and Socket.IO.
3. Backend ↔ Chromium pages and their network destinations.
4. Backend process ↔ checkpoint/profile/workspace/download files.
5. Backend host ↔ hosting/tunnel provider and its network perimeter.

## Assets

- Session tokens and recovery IDs.
- Visited URLs, page titles, tab order and scroll/zoom state.
- Website cookies, local storage and IndexedDB captured by Playwright storage state.
- Named workspace snapshots and version history.
- Downloaded files.
- Backend host network and process resources.

## Implemented controls

- Random session tokens; session tokens are kept in frontend `sessionStorage`.
- Recovery identity validation and bearer recovery ID stored in `localStorage`.
- Exact frontend-origin allowlist for browser-facing requests and Socket.IO.
- Authenticated session checks on profile, workspace and WorkGuard APIs.
- Per-process guest-session creation rate limiter and concurrent-session cap.
- Per-session Playwright BrowserContexts and profile-scoped storage snapshots.
- URL parsing/DNS checks for public HTTP(S) targets, plus request interception for routed page requests.
- Checkpoint schema/age/tab validation, atomic file writes, previous-generation fallback and seven-day checkpoint expiry.
- Workspace input validation: bounded names, tab counts, zoom, unique tab IDs, no embedded credentials, no non-HTTP(S) schemes other than `about:blank`; destinations are rechecked before a workspace restore replaces current tabs.
- Download identifier validation and profile-scoped download directories.
- API response security headers and bounded JSON body size.
- Private file creation modes on POSIX systems; Windows ACLs are not verified by this indicator.
- `.gitignore` excludes environment files and backend runtime data directories.

## Known residual risks / not implemented

- **No real account identity system.** Guest recovery IDs are bearer secrets. Origin checks are not authentication. A party who obtains a recovery ID and can reach the backend may access its associated recovery data.
- **No infrastructure egress enforcement in application code.** DNS validation followed by Chromium's own later DNS resolution creates a DNS-rebinding/time-of-check-to-time-of-use gap. The hosting/container network must block internal destinations at connection time.
- **No distributed coordination.** Session maps, guest rate limits, profile locks and history write queues are process-local. Use one backend instance; multi-replica operation is unsupported.
- **No independent security audit or penetration test.** Dashboard flags describe code-level controls only.
- **No Windows ACL audit or at-rest encryption.** Protect runtime folders using OS permissions and encrypted/private disk storage.
- **No automated abuse detection, CAPTCHA, quotas by account, or billing controls.** Provider-level controls are required before public exposure.
- **No guarantee of browser-state snapshot completeness.** JavaScript heap, unsaved form state, in-flight downloads, back/forward history and expiring server-side sessions are outside WorkGuard's guarantee.
- **No multi-device profile/workspace sync.** Data is scoped to the recovery identity and backend storage.

## Security posture

Suitable for local development and controlled, supervised demonstrations after host-level restrictions are applied. Not suitable as an unrestricted public multi-tenant browser service until real identity/access control, connection-time egress filtering, durable shared coordination and security testing are added.
