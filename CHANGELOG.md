# Changelog

All notable changes to Codex Account Profiles are documented here.

## Unreleased

- Restore automatic switching as an opt-in: `autoSwitch` (default off) and the related `startupSelectionMode`, `startupProbePrompt`, `confirmBeforeSwitch`, `minimumRemainingPercent` and `cooldownMinutes` settings. With it off, behavior matches 0.5.7: no startup probes, no prompts, no automatic switching. An `autoSwitch` value already saved in your settings applies again.
- With it on: failed messages are still not resent; Native Integration still never probes during startup; `confirmBeforeSwitch` applies to the profile Start Codex picks from quota; a switch made by the launcher stays selected for the workspace.
- Cancel an in-flight automatic selection when `autoSwitch` is turned off, before it can queue a profile change.
- Run on Linux only. Not tested on a real Windows computer.

## 0.5.7

- Remove automatic account rotation on quota exhaustion and multi-account startup probes. Require an explicit profile choice when starting a Codex terminal.
- Forward quota errors to the client. Reject a turn submitted during a profile change and keep conversation restoration separate from message submission.
- Preserve Windows Native Integration, workspace profile selection, active account confirmation, and shared local conversation history.
- Automated validation passed 100 tests with zero failures and one POSIX-specific test skipped. **Tested on Windows 10 and Windows 11 (x64).** All 20 physical acceptance checks passed, including independent window selections, workspace persistence, manual switching without a reload, account identity, quota display, history, message submission, and console window suppression.

## 0.5.6

**Tested on Windows 10 and Windows 11 (x64).** Manual validation covered installation, Native Integration, account identity, history, message submission, restart persistence, and console window suppression. The automated suite passed 104 tests with zero failures and one POSIX-specific test skipped.

- Keep startup quota probes out of the official Codex app-server handshake. Native Integration starts with the workspace selection or the first enabled profile when no selection exists.
- Forward the client's initial RPC handshake without adding an account request or replacing its `initialized` notification. Confirm the profile from the client's account response.

## 0.5.5

- Attribute Windows Native Integration to the VS Code extension host across the native launcher. Keep live runtime files and switch requests isolated by window and launcher session.
- Restore the workspace's selected profile on startup and show selection, switching, errors and confirmed activity separately. Verify profile authorization using the running backend's account RPC and notify the Codex UI when a switch completes.

## 0.5.4

- Prefer the official extension's bundled CLI for Windows Native Integration. Wait briefly for the current path when the previous executable has disappeared during an update.
- Document migration from the manual Windows v2 launcher and preserve the original CLI setting across repeated enable and disable cycles.
- Update the development-only VSIX packager and its lockfile.

- Resolve native Windows Codex executables in npm installations and in the official VS Code extension. Hide console windows for background processes and launch with literal argument vectors.
- Build and package a Windows x64 EXE for Native Integration. Pass through standard streams and exit codes, terminate the process tree on shutdown, migrate legacy launcher paths, and restore the previous VS Code setting when disabled.
- Refresh bundled CLI discovery when the official extension changes.
- Use a configurable 60-second account RPC timeout and a separate 15-second initialization deadline. Cancel active RPCs when verification is interrupted.
- Share login verification between poll and terminal-close events. Save a completed profile once, serialize registry updates and preserve committed profiles if refreshing the launcher registry fails.
- Run synthetic Windows regression tests for the EXE, account RPCs, and the profile registry.

## 0.5.3

- Verify imported credentials with an authenticated quota request instead of treating cached identity as proof of a usable login. Report verified, re-authentication-required, unverified, duplicate, invalid, and failed entries separately.
- Recreate imported profiles in destination-local directories; preserve existing credentials and skip duplicate profiles instead of multiplying account cards.
- Report profiles omitted from an export and reject an empty credential backup. Clarify that profile backups do not install Codex, migrate chat history, or copy VS Code configuration.
- Resolve Windows npm Codex launchers through their JavaScript entrypoint without shell interpolation. Use the official extension's bundled Codex binary when a separate CLI installation is unavailable.
- Generate a Windows `.cmd` native-integration launcher, repair older extensionless launcher settings, and avoid privileged file symlinks when preparing Windows profile homes.
- Show actionable import/setup errors in account cards, prevent selection of imported logins known to require authentication, and clear import warnings after verified quota access.
- Wait for changed credentials and verified access before reporting re-authentication success; a cached identity no longer completes the login prematurely.
- Accept passwords from older encrypted backups during decryption while retaining the minimum length for newly exported encrypted backups.

## 0.5.2

- Fix the PowerShell "unexpected token login" error from Add and Re-authenticate by invoking quoted executable paths with the call operator and literal argument escaping.
- Format terminal commands for the actual shell, including PowerShell on non-Windows hosts, rather than choosing escaping solely by operating system.
- Apply the same shell handling to Start with Available Profile.

## 0.5.1

- Show account cards as the default main view. Move Reset planner and Upcoming resets & expiries into separate views opened from the More menu.
- Add Back to accounts actions and preserve the selected view during background refreshes.

## 0.5.0

- Add an upcoming reset/expiry agenda covering all reported quota windows and available banked credits for enabled profiles.
- Notify about newly observed quota renewals and banked reset credits nearing expiry; configure the warning lead time from 1 to 168 hours.
- Persist bounded, account-local notification receipts to avoid duplicate alerts across VS Code windows. First-run history establishes a baseline; old events are not replayed.
- Export future dates from recent successful reads to RFC 5545 `.ics` calendars, using UTC, stable opaque event IDs, escaped text, and UTF-8 line folding.
- Copy the upcoming schedule as plain text, marking cached data. Both export actions are available in the profile view and Command Palette.
- Keep reminders passive: they never redeem credits or change accounts. Calendar files are snapshots and do not invent recurrence or subscribe to a service.
- Add tests for concurrent notification delivery, stale/out-of-order data, expiry thresholds, calendar validity, text injection, and multibyte line folding.

## 0.4.0

- Add a reset planner comparing every account's next quota-window reset, last observed renewal, and available banked resets, with dates in the local timezone.
- Add account ordering by next reset or remaining quota while preserving manual account selection.
- Display grant and expiry dates for banked reset credits when Codex supplies their details.
- Apply a selected banked reset through the official Codex account RPC after explicit account-specific confirmation; show authoritative results and refresh limits afterward.
- Persist idempotency keys for uncertain reset attempts so retrying after a timeout or VS Code restart cannot consume a second credit. Pending attempts remain visible even when the displayed balance becomes zero.
- Track account-local quota renewals and successful redemption confirmations in a bounded history. Observed renewals carry a time interval rather than an invented exact reset timestamp; the first observation never fabricates past history.
- Add a separate external link to the public Codex reset tracker for global announcements. Account data is not submitted to that tracker.
- Mark elapsed reset dates as needing a refresh instead of displaying a misleading countdown.
- Serialize overlapping profile-view refreshes and preserve expanded history/credit details during background updates.

## 0.3.18

- Fix account switches timing out or reverting because a closed, empty, or paginated conversation failed a full-history preflight check.
- Resume conversations with metadata-only `excludeTurns: true`; defer missing rollouts, and recreate only empty sessions on demand while preserving client thread identity.
- Remove quota probes from manual switches so a slow or unavailable quota endpoint cannot block changing accounts.
- Cancel outstanding read-only queries during a switch and forward server-initiated requests and client replies during restoration.
- Correlate switch results with unique request IDs, publish launcher heartbeat/progress, show waiting versus switching, and clear abandoned pending states with actionable errors.
- Discover launchers started before extension activation using their owning extension-host PID, and retain selected accounts across restarts.
- Select the next account immediately when Codex is not running, instead of leaving an unconsumed request pending.
- Handle terminal turn-start responses, drain quota-client diagnostics, clean RPC listeners, and bound optional background token refresh.
- Add regression coverage for empty tabs, metadata-only restoration, hung quota reads, request correlation, restoration elicitation, and stale pending state; include an offline smoke test against the installed Codex binary.

## 0.3.17

- Keep credentials in each account home while sharing conversation files, user configuration, and the Codex SQLite directory; concurrent VS Code windows no longer hold a global authentication lock.
- Separate runtime status, account selection, and switch requests per VS Code window.
- Restore newly created and forked conversations as well as resumed conversations after a profile switch.
- Wait for every conversation restoration acknowledgement, report restoration failures, and recover the previous account instead of reporting a false success.
- Verify that conversations are saved before stopping a backend; an unsaved empty conversation cancels the switch while keeping its live backend available.
- Release pending turns when `turn/start` is rejected and track concurrent turns by request, thread, and turn identifiers.
- Open terminal sessions through the same launcher and shared history as the IDE integration.
- Preserve pre-existing account-local history/configuration in `.before-shared-*` backups and leave global credentials untouched.
- Use ephemeral startup probes and force file-based credential storage for managed logins and quota probes.
- Add integration regressions for continuing conversations, delayed/failed restoration, rejected turns, multiple windows, terminal launches, and history preservation.

## 0.3.16

- Run add-account and re-authentication launchers in Electron's Node mode so VS Code Snap installations do not initialize graphics drivers in the login terminal.
- Clear `ELECTRON_RUN_AS_NODE` before starting Codex so the login browser and other child processes inherit a normal environment.

## 0.3.15

- Install the native Codex launcher at a stable global-storage path and repair obsolete versioned extension paths after upgrades.
- Migrate legacy `codexAccountSwitcher` preferences so automatic switching remains enabled after the settings namespace change.
- Read and display an account's quota immediately after a successful add-account login.
- Keep manual and automatic account switches queued until the active Codex turn reports `turn/completed`.
- Verify each saved profile against its isolated authentication home when reading identity and quota data.

## 0.3.14

- Wait for the previous backend to exit before changing the shared authentication link.
- Restart an unexpectedly exited backend behind the persistent proxy connection.
- Reload account and switching settings while a Codex session is running.
- Keep queued switches visible until the launcher confirms success or failure.
- Deduplicate concurrent quota requests and preserve unrelated cache updates.
- Ask before enabling native integration and allow restoring the previous CLI setting.
- Avoid replacing unchanged account view HTML during background refreshes.
- Remove unused threshold and backend-restart settings.

## 0.3.13

- Split account view behavior, HTML rendering, quota presentation, and extension state types into focused modules.
- Add presentation and webview template regression tests without changing account selection or turn-boundary behavior.

## 0.3.12

- Restore the original Marketplace identifier so upgrades retain extension state and replace earlier versions.
- Recover profiles created by the temporary 0.3.11 extension identifier when needed.
- Preserve live authentication locks until the owning process exits.
- Require a confirmed rate-limit event and completed turn before switching accounts automatically.
- Delete managed local authentication data when a profile is removed.
- Add a nonce-based webview content security policy and render imported names as text.
- Process manual backend switches while Codex is idle and recover cleanly if a replacement backend fails to start.
- Keep the reset summary focused on available reset credits and remove the general next-reset line.
- Tighten the More menu alignment and dropdown presentation in the account toolbar.

## 0.3.8

- Run Codex login through the extension launcher so stale auth homes can be repaired before credentials are saved.

## 0.3.6

- Rename the Marketplace extension identifier to `tahaluh-codex-account-profiles`.
- Rename contributed command and settings namespaces to `codexAccountProfiles`.
- Rename the bundled launcher to `codex-account-profiles`.

## 0.3.5

- Simplify the account dashboard header and card layout.
- Hide export and backup import under the secondary menu.
- Remove the top summary cards and keep the current account first in the list.

## 0.3.4

- Fix launcher fallback storage so Codex always reads the published extension's account registry when VS Code does not pass runtime env.
- Add proxy-side cooldown after a quota exhaustion event to prevent rapid switching between the same accounts.

## 0.3.3

- Stop prompting to reload VS Code on shared `auth.json` changes.
- Keep dashboard and status bar sync silent so proxy auth swaps do not create alert loops.

## 0.3.2

- Tighten dashboard spacing for account identity, usage meters, reset times, and metadata.
- Shorten quota reset labels in compact metric cards.

## 0.3.1

- Replace the compact account list with a dashboard-style view.
- Add active-account summary, account counts, availability counts, usage meters, and expandable quota details.
- Add dashboard quick actions for refresh, add account, import current auth, backup import/export, and settings.
- Show per-account quota cache age and token refresh state in the dashboard.

## 0.3.0

- Add `Codex: Re-authenticate Profile` for refreshing an existing saved profile through `codex login`.
- Detect external shared `auth.json` changes and prompt to reload VS Code when Codex may need to re-read auth state.
- Add experimental background OAuth token refresh for saved profiles with refresh tokens.
- Load proxy settings from `CODEX_HOME/.env` for Codex-related extension workflows.
- Add separate automatic switch thresholds for 5-hour and weekly quota windows.
- Apply the existing cooldown setting when selecting fallback accounts after quota exhaustion.
- Add Node test coverage for proxy parsing, JWT expiry, and quota threshold behavior.

## 0.2.0

- Add a status bar item showing the active Codex account and cached quota.
- Add `Codex: Import Current Profile` for adopting an existing global `auth.json`.
- Add JSON account backup import and export commands with token safety warnings.
- Reuse quota results across VS Code windows through a shared local cache.
- Refresh saved account quotas one profile at a time in the background.
- Add auth locking and atomic runtime writes in the launcher.
- Keep queued backend switches reflected in the account view and status bar.

## 0.1.4

- Rename the GitHub repository to `codex-account-profiles`.
- Update package metadata and support links to the new repository URL.

## 0.1.3

- Improve Marketplace and GitHub documentation.
- Add open source contribution and security guidance.
- Clarify local authentication handling, shared chat behavior, and responsible use.
- Update package metadata for discoverability.

## 0.1.2

- Rename the Marketplace display name to `Codex Account Profiles`.

## 0.1.1

- Publish under the `tahaluh` Marketplace publisher.
- Use a Marketplace-safe extension identifier.
- Keep Codex chats and sessions in the shared Codex home while switching only account authentication.
- Move account switch confirmation into the extension view.

## 0.1.0

- Initial release.
- Add local Codex account profile management.
- Add quota-aware account selection.
- Add VS Code commands and Activity Bar view for Codex accounts.
- Add launcher script for integrations that accept a custom Codex executable.
