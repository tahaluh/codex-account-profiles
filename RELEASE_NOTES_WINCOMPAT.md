# Codex Account Profiles 0.5.7 — Windows 10 & 11 Compatibility Update

Manage multiple authorized Codex profiles and manually switch between accounts for separate projects and workflows.

This is an independent fork build of Codex Account Profiles. It retains the upstream extension ID, so installing the VSIX replaces the copy with that ID in the selected VS Code instance.

- Adds a native Windows launcher, bundled CLI discovery, console window suppression, and process-tree cleanup.
- Makes account RPC timeouts configurable and prevents overlapping login checks from racing to register a profile.
- Keeps Native Integration runtime state local to the VS Code window and confirms the active account from the running backend.
- Keeps startup probes out of the official Codex handshake, allowing the client to load configuration and history promptly on high-latency connections.

## 0.5.6 physical validation

**Tested on Windows 10 and Windows 11 (x64).**

Manual validation of 0.5.6 on two physical computers confirmed installation, Native Integration, account identity synchronization, preservation of existing conversations, normal message submission, profile persistence across restarts, and startup without unwanted console windows. The automated suite passed 104 tests with zero failures and one POSIX-specific test skipped.

The 0.5.7 candidate removes automatic account rotation on quota exhaustion and removes multi-account startup probes. Workspace selections persist across restarts. Quota errors stay with the active profile and the launcher does not replay the failed request. The 0.5.7 automated suite passed 100 tests with zero failures and one POSIX-specific test skipped. Physical acceptance of 0.5.7 is pending.

Install the VSIX through **Extensions: Install from VSIX...**, then reload VS Code. If you used the experimental v2 launcher, reset the old user-level `chatgpt.cliExecutable` override before running **Codex: Enable Native Integration**. For rollback, run **Codex: Disable Native Integration** and reload. Keep the existing user data, profile directories, and Codex home.

Windows ARM64 and x86, full Linux and macOS compatibility for this release, long-term stability, and future official Codex versions remain unverified.

Artifact `codex-account-profiles-0.5.7-win32-x64.vsix`

SHA-256 `033ca66378358155d99ec7d14255b35d12032c762d36fe34cf850f1cfbb2badd`.
