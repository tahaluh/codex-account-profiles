# Windows compatibility

**Tested on Windows 10 and Windows 11 (x64).**

Manual validation on two physical computers confirmed VSIX installation, Native Integration, account identity synchronization, conversation history preservation, normal message submission, profile persistence across restarts, and the absence of unwanted console windows. Migration from the experimental v2 launcher was also verified. The automated suite passed 104 tests with zero failures and one POSIX-specific test skipped.

Windows ARM64 and x86, full Linux and macOS compatibility for this release, long-term stability, and future versions of the official Codex extension remain unverified.

## Launcher and startup

The packaged Windows EXE starts the existing JavaScript proxy without a shell and passes through standard streams and exit codes. A Windows Job Object cleans up the process tree. The proxy prefers the CLI bundled with the current official Codex extension. Runtime ownership is checked against the VS Code extension host, and account identity is confirmed from the active backend's `account/read` response.

Native Integration starts with the selected profile for the workspace or the first enabled profile if none has been selected. Conversation files and the SQLite state remain in the shared Codex home. In isolated tests simulating high network latency, the 0.5.5 startup took about 33.7 seconds and reproduced a manager storage error. The corrected 0.5.6 startup took about 1.1–1.3 seconds under the same test conditions. Startup times vary by environment.

See the [README](README.md#installation) for installation, migration, and rollback. The upstream launcher and extension also contain optional quota-triggered automatic account switching, disabled by default, and standalone startup probes. The Windows update does not add quota-triggered switching or replay failed user requests.

The last build-tool audit reported two moderate entries for the same `minimatch` advisory in the packaging toolchain. The production-only npm audit reported zero findings. [Advisory GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)
