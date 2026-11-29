# Fix Windows Native Integration and profile verification

Manage multiple authorized Codex profiles and manually switch between accounts for separate projects and workflows.

This change packages a native Windows EXE for Codex Account Profiles, resolves the official bundled CLI, hides console windows, and cleans up the process tree. It adds configurable account RPC deadlines, serializes login verification, and keeps launcher state attached to its VS Code window. The profile view confirms the active account from the backend response.

The initial RPC handshake follows client ordering. Native Integration launches the selected profile without waiting for startup probes, so configuration, history, and the composer can load promptly. In isolated tests with simulated high network latency, the problematic 0.5.5 startup took about 33.7 seconds and reproduced a manager storage error. The corrected 0.5.6 startup took about 1.1–1.3 seconds in the test environment. Startup times vary by system and connection.

## Profile selection

Version 0.5.7 separates manual account switching from quota reporting. It removes automatic quota-triggered rotation and multi-account startup probes. A quota error returns to the active client, and failed requests are never automatically resubmitted through another account.

The Windows runtime ownership and RPC startup fixes are in separate commits from the manual-selection change. Profile selection is independent across VS Code windows and persists for the workspace.

Profile credentials stay in separate account homes. Conversation history and attachments are shared when profiles use the same Codex home. Workspace profile selection does not enforce access control over that history.

## 0.5.7 validation

**Tested on Windows 10 and Windows 11 (x64).**

All 20 manual checks passed across two physical computers. The checks covered upgrading over 0.5.6, opening existing conversations, submitting messages and receiving responses, switching profiles in both directions without reloading VS Code, confirming account identity in Codex, viewing informational quotas, choosing profiles independently in separate windows, restoring the workspace selection after restart, and starting without unwanted console windows. The 0.5.7 automated suite passed 100 tests with zero failures and one POSIX-specific test skipped.

The build-tool audit reported two moderate entries tied to one `minimatch` advisory. The production-only npm audit returned zero findings. Windows ARM64 and x86, full Linux and macOS compatibility for this release, and future official Codex versions remain unverified.

Related to [upstream issue #1](https://github.com/tahaluh/codex-account-profiles/issues/1). The reporter's setup has not been independently verified.
