# Fix Windows Native Integration and profile verification

Manage multiple authorized Codex profiles and manually switch between accounts for separate projects and workflows.

This change packages a native Windows EXE for Codex Account Profiles, resolves the official bundled CLI, hides console windows, and cleans up the process tree. It adds configurable account RPC deadlines, serializes login verification, and keeps launcher state attached to its VS Code window. The profile view confirms the active account from the backend response.

The initial RPC handshake follows client ordering. Native Integration launches the selected profile without waiting for startup probes, so configuration, history, and the composer can load promptly. In isolated tests with simulated high network latency, the problematic 0.5.5 startup took about 33.7 seconds and reproduced a manager storage error. The corrected 0.5.6 startup took about 1.1–1.3 seconds in the test environment. Startup times vary by system and connection.

## 0.5.6 physical validation

**Tested on Windows 10 and Windows 11 (x64).**

Manual validation of 0.5.6 on two physical computers covered VSIX installation, Native Integration, account identity synchronization, conversation history, ordinary message submission, profile persistence after restarting VS Code, and the absence of unwanted console windows. The automated suite passed 104 tests with zero failures and one POSIX-specific test skipped.

A separate 0.5.7 commit removes quota-triggered account switching and multi-account startup probes. The Windows fixes can be reviewed independently of this policy change. The 0.5.7 suite passed 100 tests with zero failures and one POSIX-specific test skipped. Physical acceptance of the new build is pending. The build-tool audit reported two moderate entries tied to one `minimatch` advisory. The production-only npm audit returned zero findings. Windows ARM64 and x86, full Linux and macOS compatibility for this release, and future official Codex versions remain unverified.

Related to [upstream issue #1](https://github.com/tahaluh/codex-account-profiles/issues/1). The reporter's setup has not been independently verified.
