# Fix Windows Native Integration and profile verification

This PR packages a Windows x64 launcher for Native Integration with the official Codex extension. Related to [issue #1](https://github.com/tahaluh/codex-account-profiles/issues/1). The reporter's exact setup still needs verification.

The work was motivated in part by account verification timing out on a VPN connection. The configurable account RPC timeout gives slow responses more time on high-latency connections, including some VPN routes. The tests simulate slow app-server responses and cancellation.

## Changes

- Launch the existing JavaScript proxy through a Windows EXE. Use Windows argument quoting, inherit the standard streams, propagate the exit code and use a Job Object to clean up descendants.
- Prefer the official extension's bundled CLI for Native Integration. Refresh the path through the VS Code extension API and wait briefly at cold start if an update removed the previously registered executable. Standalone flows retain their native npm CLI preference.
- Give account RPCs a configurable timeout and a separate initialization deadline. Cancel child processes when verification is interrupted.
- Share profile verification across polling and terminal closure, finalize once, and preserve registered profiles if the launcher registry refresh fails.
- Preserve the existing extension ID. Store the previous user-level CLI setting atomically so repeated enable and disable cycles restore it. Document migration from the manual Windows v2 launcher.
- Update the development-only VSIX packager and resolve the existing high-severity audit findings in the dependency tree.

## Validation

- Windows x64 and Node.js 24.14.1. 99 tests passed, with one POSIX shell test skipped.
- Independent Linux review with Node.js 22 on the preceding revision. 13 tests passed and two Windows-only tests were skipped.
- Installed and activated the VSIX in a separate VS Code user-data and extensions directory with synthetic Codex homes. The official extension opened its sidebar and initialized its app-server after the previous CLI path was made unavailable. Verified the process tree from the packaged launcher to the current bundled CLI, settings rollback, and retention of the synthetic profile and history files.
- Verified the Windows x64 VSIX manifest and packaged runtime files. Visual Windows startup and signed-in UI checks remain open.

The residual audit entries are moderate and both refer to the same `minimatch` advisory in the development-only packaging toolchain. The production-only audit reported zero findings.
