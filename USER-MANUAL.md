# Opera Cloud Browser — User Manual

## Start browsing

1. Open the hosted/local Opera Cloud Browser page.
2. Wait for the browser connection indicator to show **Connected**.
3. Use the address bar to enter a website or search phrase. Only public HTTP and HTTPS destinations are supported.
4. Use the plus button or `Ctrl+T` for a new tab. Use `Alt+T` to create a tab in the current tab island.

The website interface runs in your browser, while the actual web page is rendered by the remote Chromium instance and streamed back to you.

## Tabs and tab islands

- Select a tab to switch to it.
- Use its close control to close it.
- Drag tabs to organize them into tab islands where supported by the interface.
- Tab islands are organization metadata; they do not create separate security profiles.

## Browser profiles

Open the profile control to create, rename, recolor, switch or delete profiles. Each profile has a separate Playwright BrowserContext and profile-scoped browser storage. Switching profiles ends the current session while preserving its recovery data, then starts the selected profile. The Personal/default profile cannot be deleted.

Profiles are local to the same recovery identity and backend storage. They do not sync across devices and are not user accounts.

## Named workspaces

Open **Settings → Named workspaces**.

- **Save current workspace:** saves the current tab URLs/titles, active tab, zoom and tab-island groups.
- **Restore:** replaces the current tabs with the saved workspace after the backend validates the destinations.
- **Save new version:** adds a version of the current browser state to that workspace.
- **Version history:** restore an earlier version. Restoring an older version also appends a new latest version, preserving the rollback action.
- **Rename, Duplicate, Delete:** manage the saved workspace.
- **Export / Import:** move a workspace as a JSON file. The file contains browsing URLs and titles; protect it as private browsing data.

Each profile supports up to 25 workspaces, 10 versions per workspace and eight tabs per saved workspace. Workspaces are stored on the backend for that profile, not synced to other installations.

## Bookmarks, history and downloads

Bookmarks, history and the downloads list are scoped to the selected profile in the frontend. Downloaded files are stored by the backend in the profile's downloads directory and can be saved to the user's device using the download action.

The browser does not promise that in-progress downloads survive a browser/backend crash. A downloaded file is not the same as its entry in the frontend download list.

## WorkGuard

WorkGuard periodically saves a recovery point. It can reconstruct eligible tabs and restore available profile website storage after a backend/Chromium restart, or reconnect to the existing live session after a frontend refresh.

In Settings:

- **Save recovery checkpoint now** requests a manual checkpoint.
- **Refresh reliability report** loads current backend/session/checkpoint metrics.
- **Run Recovery Lab** runs isolated, non-destructive storage/checkpoint/lock simulations.

Recovery confidence distinguishes complete/partial/fresh recovery and reports missing tabs, navigation errors, scroll restoration and whether a profile storage snapshot was restored, unavailable or not previously saved.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+T` | New tab |
| `Alt+T` | New tab in current island |
| `Ctrl+N` | New frontend window (browser policy may block pop-ups) |
| `Ctrl+F` | Find in page |
| `Ctrl+J` | Downloads |
| `Ctrl+Shift+5` | Snapshot current browser frame |
| `Ctrl+Space` | Search open tabs |
| `Alt+P` | Settings |

## Privacy and safety

Do not use anonymous guest sessions for banking, private accounts, confidential documents or other sensitive activity. The recovery identity is a bearer secret in browser local storage. Anyone who obtains it and can reach the backend may be able to access the associated recovery data. Avoid exporting or sharing workspace JSON files containing private URLs.

Only public HTTP/HTTPS websites are supported. Local/private network destinations are blocked by application checks, but the deployment still requires infrastructure-level outbound egress filtering. This project is not an unrestricted public proxy or a certified privacy browser.
