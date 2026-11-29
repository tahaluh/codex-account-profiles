# Codex Account Profiles 0.5.7 — Windows 10 & 11 Compatibility

Manage multiple authorized Codex profiles and manually switch between accounts for separate projects and workflows.

This is an independent fork build of Codex Account Profiles. It retains the upstream extension ID, so installing the VSIX replaces the copy with that ID in the selected VS Code instance.

- Adds a native Windows launcher, bundled CLI discovery, console window suppression, and process-tree cleanup.
- Makes account RPC timeouts configurable and prevents overlapping login checks from racing to register a profile.
- Keeps Native Integration runtime state local to the VS Code window and confirms the active account from the running backend.
- Keeps startup probes out of the official Codex handshake, allowing the client to load configuration and history promptly on high-latency connections.

## 0.5.7 validation

**Tested on Windows 10 and Windows 11 (x64).**

All 20 manual checks passed across two physical computers. The checks covered upgrading over 0.5.6, opening existing conversations, submitting messages and receiving responses, switching profiles in both directions without reloading VS Code, confirming account identity in Codex, viewing informational quotas, choosing profiles independently in separate windows, restoring the workspace selection after restart, and starting without unwanted console windows. The 0.5.7 automated suite passed 100 tests with zero failures and one POSIX-specific test skipped.

Version 0.5.7 uses explicit manual profile selection. It removes quota-triggered account rotation and multi-account startup probes. Quota displays are informational. Usage-limit errors return to the client, and the launcher does not resubmit requests through another account.

Profile credentials stay in separate account homes. Conversation history and attachments are shared when profiles use the same Codex home. Workspace profile selection does not enforce access control over that history.

Install the VSIX through **Extensions: Install from VSIX...**, then reload VS Code. If you used the experimental v2 launcher, reset the old user-level `chatgpt.cliExecutable` override before running **Codex: Enable Native Integration**. For rollback, run **Codex: Disable Native Integration** and reload. Keep the existing user data, profile directories, and Codex home.

Windows ARM64 and x86, full Linux and macOS compatibility for this release, long-term stability, and future official Codex versions remain unverified.

Artifact `codex-account-profiles-0.5.7-win32-x64.vsix`

SHA-256 `033ca66378358155d99ec7d14255b35d12032c762d36fe34cf850f1cfbb2badd`.
