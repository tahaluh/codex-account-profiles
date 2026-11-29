# Codex Account Profiles 0.5.6 — Windows 10 & 11 Compatibility Update

**Tested on Windows 10 and Windows 11 (x64).**

This is an independent fork build of Codex Account Profiles. It retains the upstream extension ID, so installing the VSIX replaces the copy with that ID in the selected VS Code instance.

- Adds a native Windows launcher, bundled CLI discovery, console window suppression, and process-tree cleanup.
- Makes account RPC timeouts configurable and prevents overlapping login checks from racing to register a profile.
- Keeps Native Integration runtime state local to the VS Code window and confirms the active account from the running backend.
- Keeps startup probes out of the official Codex handshake, allowing the client to load configuration and history promptly on high-latency connections.

Manual validation on two physical computers confirmed installation, Native Integration, account identity synchronization, preservation of existing conversations, normal message submission, profile persistence across restarts, and startup without unwanted console windows. The automated suite passed 104 tests with zero failures and one POSIX-specific test skipped.

Install the VSIX through **Extensions: Install from VSIX...**, then reload VS Code. If you used the experimental v2 launcher, reset the old user-level `chatgpt.cliExecutable` override before running **Codex: Enable Native Integration**. For rollback, run **Codex: Disable Native Integration** and reload. Keep the existing user data, profile directories, and Codex home.

Windows ARM64 and x86, full Linux and macOS compatibility for this release, long-term stability, and future official Codex versions remain unverified.

Artifact `codex-account-profiles-0.5.6-win32-x64.vsix`

SHA-256 `c2551e1820d416f874bc5ae36503043362cf30489bf2d524447805f3275b646a`
