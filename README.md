# Codex Account Profiles

[![Visual Studio Marketplace](https://img.shields.io/visual-studio-marketplace/v/tahaluh.tahaluh-codex-account-switcher?label=VS%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=tahaluh.tahaluh-codex-account-switcher)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Manage multiple authorized Codex profiles and switch between accounts for separate projects and workflows. Switching is manual by default, with an opt-in automatic mode.

It lets you add accounts with the official `codex login` flow, view quota signals returned by Codex, and choose which authenticated profile should be used by the Codex VS Code integration. Chats and session history stay in the shared Codex home while authentication is switched per selected profile.

## Why This Exists

Codex stores local state under `CODEX_HOME`. That is useful for isolated profiles, but it can also split chat history when all you want is to switch authentication. This extension keeps account credentials isolated while preserving a common Codex workspace experience.

Typical uses:

- Keep personal, work, and client Codex accounts separate.
- See available rate-limit windows before choosing a profile.
- Switch the active Codex account from a VS Code Activity Bar view.
- Keep Codex chats and sessions available across profile changes.

## Features

### Manual Account Switching and Workspace Profile Management

Use the Codex Profiles view or **Codex: Switch Profile** to choose a profile. Native Integration applies the choice when the current turn finishes, without reloading VS Code. Separate VS Code windows can use independent selections. The workspace selection persists across restarts. Quota information is for reference unless you enable [automatic switching](#automatic-switching-opt-in).

- Add accounts through the official `codex login` browser flow.
- Store each account credential in an isolated local profile.
- Keep Codex chats and session history in the shared Codex home.
- Show known short and weekly rate-limit windows when Codex exposes them.
- Show the active account and cached quota in the VS Code status bar.
- Use a dashboard view with active-account summary, usage meters, quota details, and account actions.
- Switch accounts from a dedicated Activity Bar panel.
- Confirm account switches inline inside the extension view.
- Switch the active Codex backend without reloading VS Code, after the in-flight turn reaches a terminal state.
- Refresh saved account quotas in the background one account at a time.
- Reuse recent quota checks across VS Code windows through a shared local cache.
- Import the current global Codex `auth.json` as a managed profile.
- Re-authenticate a saved profile without deleting it.
- Export and import JSON backups for trusted local storage.
- Detect external `auth.json` changes and prompt to reload when the current Codex session may need it.
- Load Codex proxy variables from `CODEX_HOME/.env` for extension and launcher workflows.
- Optionally refresh saved OAuth tokens in the background when a refresh token is present.

### Automatic switching (opt-in)

`codexAccountProfiles.autoSwitch` is off by default. While it is off, profiles change only when you choose one: nothing probes your accounts at startup, no prompt is sent on your behalf, and a quota error stays with the active profile.

When you turn it on:

- After a confirmed limit event, at the end of the turn, the extension checks the active profile's quota and switches to another enabled profile with its full quota available. A profile that hit a limit is skipped for `cooldownMinutes`. The switch is not confirmed, and the new profile stays selected for the workspace.
- The failed message is **not** resent. Submit it again when ready. A message sent while the backend is changing is rejected for the same reason.
- **Codex: Start with Selected Profile** picks the profile with the most remaining quota (at least `minimumRemainingPercent`) and asks first if `confirmBeforeSwitch` is on.
- A standalone launcher run without a selected profile checks every enabled account before starting. With `startupSelectionMode` `2` (the default), **this sends `startupProbePrompt` to each account, which consumes quota**; `1` only reads quotas. Native Integration never probes during startup and uses the workspace selection or the first enabled profile.

## Reset planner and history

Account cards are the default main view. Open **More → Reset planner** to compare all saved accounts in one reset planner. It shows the next reported window reset, the most recent account-local reset observation, and the banked reset balance. Each account card retains all reported window dates and includes banked-credit grant/expiry details when Codex returns them. Dates use your local timezone.

Choose **Next reset first** or **Most quota first** from the Order menu, then use the account's normal switch button. Sorting changes the view; it never switches accounts automatically. The earliest window reset does not necessarily restore every account limit. Passed reset timestamps are marked as needing a quota refresh.

**Use a banked reset…** lets you choose an available reset, see its expiry, and confirm the exact account before spending it. If Codex only reports the balance, the service chooses the next available credit. Nothing is redeemed automatically. Codex reports whether a reset was applied, already redeemed, unnecessary, or unavailable; the extension then reads the official limits again. A network failure retains the same redemption key on disk so **Check / retry previous reset…** verifies the same attempt rather than spending another credit. That retry remains accessible even if the banked balance subsequently reads zero.

Reset history is stored locally per account in `profile-reset-history.json`, limited to 50 events. Observed quota renewals require both increased remaining quota and a forward window-boundary change. They are labeled with the observation interval, because polling cannot establish an exact historical reset time. The first quota observation establishes a baseline and creates no past events. Successful redemptions performed through the extension are recorded separately. History begins when this version checks the account and does not reconstruct resets from before installation.

The **Public reset tracker** button opens the independent Codex reset tracker in your browser for global announcements. That site is separate from your account's observed history; the extension does not scrape its data, send it credentials or account details, or claim a predicted global reset time.

## Reset agenda, reminders, and calendar

Open **More → Upcoming resets & expiries** to see all reported quota windows and banked-credit expiries for enabled accounts in chronological order. Cached entries are labeled. Expanded agenda/history sections stay open during background refreshes.

The extension can notify you when a new quota renewal is observed and when an available banked reset approaches expiry (24 hours by default, configurable from 1 to 168 hours). Notifications never apply credits or switch accounts. Initial history is treated as a baseline; old events are not replayed. A small account-local notification ledger prevents the same event from generating alerts in multiple VS Code windows. Checks happen while VS Code is running and the account is being polled; there is no background service after VS Code closes. Use **More → Reset notifications** to adjust or disable reminders.

In the upcoming resets view, use **Export calendar (.ics)** to save a file you can import into a calendar. Only future dates from recent successful quota reads are exported. Dates are a snapshot, not an automatic subscription or guaranteed reset schedule; no recurring events are guessed. Calendar events include account nicknames and reported dates, with no login tokens, email fields, or raw account/credit identifiers. **Copy schedule** copies a plain-text overview with stale entries labeled. Both actions are also available in the Command Palette.

## Installation

**Tested on Windows 10 and Windows 11 (x64).** All 20 manual acceptance checks passed for the manual-switching 0.5.7 build. The later opt-in `autoSwitch` changes have not been tested on a real Windows computer.

This independent fork of [Codex Account Profiles](https://github.com/tahaluh/codex-account-profiles) provides a native Windows launcher, bundled CLI discovery, process-tree cleanup, and reliable profile verification and startup. The Marketplace listing above belongs to the upstream project.

1. Install the official OpenAI Codex extension.
2. Download the Windows x64 VSIX from the [0.5.7 release](https://github.com/dsm2201/codex-account-profiles/releases/tag/v0.5.7-winfix.1). That package predates the `autoSwitch` option; build from this repository to get it.
3. Choose **Extensions: Install from VSIX...** in VS Code, select the package, and reload the window. The fork retains the upstream extension ID, so installation replaces the copy with that ID in the chosen VS Code instance.
4. For Native Integration, run **Codex: Enable Native Integration**, reload the window, and open Codex.

The VSIX includes the launcher. Native Integration uses the CLI bundled with a supported official Codex extension. The C# compiler is required only when building from source.

### Upgrade an existing installation

Install the Windows x64 VSIX in the same VS Code profile, then reload the window. If Codex started while the extension was replacing its launcher, reload again after the launcher-path notification. Choose the desired account once in each workspace and wait for **Current** in Codex Profiles. A new empty window may need its own selection. The extension verifies the running backend before labeling a profile as current. Profile directories, conversation history and the VS Code user-data directory should be kept in place.

### Slow connections and VPNs

This Windows compatibility work was motivated in part by account verification timeouts observed while using Codex over a VPN. If your connection through a VPN has high latency, the longer account RPC timeout gives a slow reply time to arrive. The default is 60 seconds. To adjust it, search VS Code Settings for `codexAccountProfiles.accountRequestTimeoutSeconds`. Automated tests cover slow replies and cancellation using a synthetic app-server. Connection quality and availability depend on your network and VPN route.

### Migrate from the manual Windows v2 launcher

If your user-level `chatgpt.cliExecutable` points to the manually installed `codex-account-profiles-v2.exe`, reset that setting before enabling the packaged integration. Use **Preferences: Open User Settings**, search for `chatgpt.cliExecutable`, and choose **Reset Setting**. If you had a separate custom CLI setting before the manual install and want it restored on rollback, restore that original value before enabling the packaged integration.

Install the VSIX, reload, and run **Codex: Enable Native Integration**. The command records the current user setting in extension storage for rollback. Reload once more and open Codex. Keep the existing VS Code user data, profile directories, and Codex home in place during the migration. If a workspace setting overrides `chatgpt.cliExecutable`, clear that override in the test workspace before enabling the user-level integration.

### Rollback

To roll back, first run **Codex: Disable Native Integration** and reload VS Code. The command restores the previous user-level `chatgpt.cliExecutable` value. Then install a trusted previous VSIX or choose **Install Another Version...** for the upstream extension and reload. Keep the VS Code user data directory to retain your profiles. If the command is unavailable, restore your previous user-level `chatgpt.cliExecutable` value in Settings, or reset the setting if it was previously unset.

## Getting Started

1. Install the official OpenAI Codex VS Code extension.
2. Install Codex Account Profiles.
3. Open the VS Code Command Palette.
4. Run `Codex: Add Account Profile`.
5. Complete the official `codex login` flow in the browser.
6. Give the account a local nickname.
7. Open the `Codex Profiles` Activity Bar view and select the profile to use.

The extension asks before configuring the Codex extension's CLI executable setting to use its launcher. The previous global value is preserved and can be restored with `Codex: Disable Native Integration`.

## Commands

| Command | Description |
| --- | --- |
| `Codex: Add Account Profile` | Add a new Codex profile through `codex login`. |
| `Codex: Import Current Profile` | Import the current global Codex `auth.json` as a managed profile. |
| `Codex: Re-authenticate Profile` | Run `codex login` again for a saved profile. |
| `Codex: Export Profiles` | Export saved local account profiles to a JSON backup. |
| `Codex: Import Profiles` | Import saved account profiles from a JSON backup. |
| `Codex: Remove Profile` | Remove a saved local profile entry. |
| `Codex: Export Reset Calendar (.ics)` | Export fresh upcoming quota-reset and banked-expiry dates. |
| `Codex: Copy Reset Schedule` | Copy upcoming reported dates as text. |
| `Codex: Show Profile Limits` | Show cached quota information for saved profiles. |
| `Codex: Switch Profile` | Pick the account used by the next Codex session. |
| `Codex: Start with Selected Profile` | Start Codex in a terminal with a profile you choose, or with the one picked from quota when `autoSwitch` is on. |
| `Codex: Enable Native Integration` | Point the Codex extension at the account profiles launcher. |
| `Codex: Disable Native Integration` | Restore the previous global Codex CLI executable setting. |
| `Codex: Open Launcher Folder` | Reveal the installed extension folder. |

## Settings

| Setting | Default | Description |
| --- | ---: | --- |
| `codexAccountProfiles.autoSwitch` | `false` | Opt in to [automatic switching](#automatic-switching-opt-in). The settings in the next five rows apply only when it is on. |
| `codexAccountProfiles.startupSelectionMode` | `2` | Standalone launches without a selection: `1` reads quotas only; `2` first sends the startup probe prompt to each account. |
| `codexAccountProfiles.startupProbePrompt` | `Reply with OK.` | Prompt sent once per account in startup selection mode `2`. |
| `codexAccountProfiles.confirmBeforeSwitch` | `true` | Ask before Start Codex uses the profile picked from quota. |
| `codexAccountProfiles.minimumRemainingPercent` | `1` | Minimum remaining quota for Start Codex to pick a profile. |
| `codexAccountProfiles.cooldownMinutes` | `10` | Minutes to avoid retrying a profile after a rate-limit failure. |
| `codexAccountProfiles.cacheTtlSeconds` | `60` | How long cached rate-limit data may be reused. |
| `codexAccountProfiles.accountRequestTimeoutSeconds` | `60` | Per-request account app-server timeout in seconds, from 1 to 300. Initialization has a separate 15-second limit. |
| `codexAccountProfiles.refreshIntervalSeconds` | `60` | How often enabled account limits are refreshed in the background. |
| `codexAccountProfiles.showStatusBar` | `true` | Show the active Codex account and cached quota in the status bar. |
| `codexAccountProfiles.notifyQuotaRenewed` | `true` | Notify once when a new account-local quota renewal is observed. |
| `codexAccountProfiles.notifyResetExpiring` | `true` | Warn once about available banked credits nearing expiry. |
| `codexAccountProfiles.resetExpiryWarningHours` | `24` | Expiry reminder lead time, from 1 to 168 hours. |
| `codexAccountProfiles.accountSortOrder` | `current` | Order profiles by current account, next reset, or remaining quota. |
| `codexAccountProfiles.backgroundTokenRefresh` | `false` | Experimentally refresh saved OAuth access tokens in the background when possible. |

## Moving profiles to another computer

Install the same current version of Codex Account Profiles and the official Codex extension on the destination. Import from **More → Import backup** using the password you chose during export. Backups transfer saved file-based logins and profile nicknames, not chats, CLI installation files, machine paths, or VS Code settings. A newer authentication session may still require browser login on the destination.

The import summary distinguishes verified accounts, profiles needing **Re-authenticate**, unverified profiles (such as a missing CLI or connection failure), existing duplicates, invalid credentials, and failed writes. Imported accounts receive new destination-local directories. Existing credentials are never overwritten by reimporting an older backup. Use **Refresh** to recheck an existing/imported profile after correcting installation or connectivity problems.

On Windows, the extension can run the native Codex executable from a global npm installation or use the official extension's bundled binary. It prefers those executables over the legacy npm JavaScript entrypoint. If neither a compatible bundled binary nor a usable CLI installation is available, install `@openai/codex` and reload VS Code. Windows profile homes use hard links or copy fallback for user files and directory junctions for conversation folders.

Exports list profiles skipped because no usable `auth.json` was found; they no longer silently produce an empty backup. Encrypted backups are still compatible with previous versions. Re-authentication is verified only after credentials actually change and Codex can read account quotas. Keep the profile and use **Re-authenticate** if transferred credentials have expired or been revoked; reimporting the same snapshot cannot renew them.

## How It Works

Each added account receives its own profile directory under VS Code global storage. Codex writes that profile's `auth.json` through its normal login flow.

When Codex is launched through this extension's launcher:

1. Codex starts in the selected account's own home, so credentials stay isolated and token updates stay with that account.
2. Conversation folders and user configuration link to the shared Codex home (`~/.codex`, or `CODEX_SHARED_HOME`). Codex's `sqlite_home` points to the same shared directory. Terminal launches use this same history.
3. Each VS Code window has its own runtime status and switch-request directory. No session-long global authentication lock is needed, and global `auth.json` is never replaced.
4. At a safe turn boundary, the launcher stops the old backend to release Codex's conversation writer locks and resumes conversations in the new backend using metadata-only responses. It does not load full chat histories, and a manual switch does not check quotas. If restoration encounters a substantive error, the previous account is recovered.

An empty or closed tab without a saved rollout no longer cancels the whole switch. Missing conversations are deferred until used; empty sessions are recreated on demand with their original client identity. A conversation with accepted user turns is never replaced by an empty session. If its history is unavailable, the request reports an error and asks you to reopen it from history. Pre-existing account-local conversation/configuration paths are preserved as `.before-shared-*` backups when shared links are first installed. Different windows can use separate conversations concurrently; Codex's own writer lock still protects a conversation already open elsewhere.

The profile view distinguishes waiting for the current response from switching accounts. Each switch carries a unique request ID; stale results cannot complete a newer request. A disconnected launcher or a stalled switch clears pending with an actionable message. If Codex is closed, the choice is saved for its next session.

Profile credentials are isolated. Local chat history, attachments and the conversation index are shared by profiles that use the same shared Codex home. Workspace profile selection does not enforce access control over shared history. Use separate Codex homes if your workflows require separate local conversation stores.

These account profiles manage authentication homes. Codex CLI `--profile` configuration layers are a separate feature.

The extension does not print or upload token contents. Authentication stays on the local machine and is handled by the official Codex CLI. Account backup files intentionally contain local auth data, so only export them to trusted storage and do not share them.

Background token refresh is disabled by default. When enabled, the extension uses the saved local OAuth `refresh_token` from the account profile and writes the refreshed token back to that same local `auth.json`.

## Responsible Use

This project manages local profiles that you are authorized to use. By default, choosing a different profile is a manual action and quota errors remain with the active profile. Quota-triggered switching and startup probes run only if you enable `autoSwitch`. The extension never automatically resubmits a failed request through another account. It is not intended to bypass provider policies, account limits, or terms of service. Use only accounts and organizations where you have permission to run Codex.

## Development

Requirements:

- Node.js 22 or newer
- VS Code 1.96 or newer
- The Windows .NET Framework x64 C# compiler when building on Windows

Local workflow:

```bash
npm ci
npm test
npm run test:native  # optional: installed Codex binary, synthetic history, no model prompts
npm run package
```

The VS Code entrypoint is `src/extension.ts`. Windows x64 starts the shared JavaScript launcher through the EXE built from `native/WindowsLauncher.cs`. The EXE inherits the three standard streams, propagates the child exit code and uses a Windows Job Object to terminate descendants when it exits. VS Code supplies the official extension path on activation and on extension changes. Windows Native Integration prefers that bundled CLI so it starts with the backend shipped for the official UI. If the saved binary is unavailable at cold start, the launcher waits up to five seconds for the registry to refresh and then tries the local CLI. Reload the window if VS Code has yet to activate the updated installation. Linux and macOS use `bin/codex-account-profiles` directly.

The automated suite covers switching with `autoSwitch` both off and on. With `autoSwitch` restored, it has only been run on Linux. Before that change, the 0.5.7 automated suite passed 100 tests with zero failures and one POSIX-specific test skipped. Manual acceptance passed on two physical computers running Windows 10 x64 and Windows 11 x64. See [Windows compatibility](WINDOWS_COMPATIBILITY.md) for test scope and limits.

## Contributing

Issues and pull requests are welcome. Please keep changes focused, describe the behavior being changed, and avoid including account data, tokens, logs with secrets, or `auth.json` contents.

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines.

## Security

If you find a security issue, please do not open a public issue with secrets or exploit details. See [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
