# Windows Compatibility — 0.5.4

Proposed tag `v0.5.4-winfix.1`. Mark the GitHub release as **Pre-release** while visual Windows checks are pending.

This is an independent, unofficial Windows x64 build of Codex Account Profiles. It retains the upstream extension ID for profile compatibility. Installing the VSIX replaces an installed extension with the same ID in the selected VS Code instance.

## Changes

- Package a Windows x64 EXE with shell-free arguments, standard stream forwarding and Windows Job Object cleanup.
- Prefer the CLI bundled with the official Codex extension for Windows Native Integration. A cold start can wait up to five seconds for VS Code to publish the new CLI path after an update removes the previous executable.
- Resolve global npm Codex executables for standalone use and provide a local CLI fallback.
- Give account requests a configurable 60-second default timeout and cancel outstanding requests when verification is interrupted.
- Serialize account verification and profile registration. Preserve an already saved profile if the launcher registry refresh fails.
- Document migration from the manual v2 launcher and preserve the original Codex CLI setting across repeated enable and disable cycles.

## Using Codex over a VPN

Account verification timeouts observed on a VPN connection helped motivate this release. On a high-latency connection, `codexAccountProfiles.accountRequestTimeoutSeconds` gives account replies up to 60 seconds by default. Adjust it in VS Code Settings if replies are still timing out. Validation used a synthetic app-server to test slow responses and cancellation. Network and VPN routing still determine service availability.

## Install or roll back

Use **Extensions: Install from VSIX...** in an isolated VS Code instance for evaluation. If the user-level `chatgpt.cliExecutable` points to the manual v2 launcher, reset it or restore the original custom CLI value before enabling the packaged integration. For rollback, run **Codex: Disable Native Integration**, verify that the original setting returned, and reload the window. Keep profile storage and Codex home directories during migration and rollback.

## Validation

The Windows x64 suite passed 99 tests with one POSIX-only test skipped. An isolated VS Code installation activated the extensions and initialized the official Codex app-server after simulated removal of the previous CLI path. Rollback and retention of synthetic profile and history files were verified. Visual confirmation of popup-free startup and the signed-in experience remains pending.

Artifact `codex-account-profiles-0.5.4-winfix.1-win32-x64.vsix`

SHA-256 `ad7035358cd04ad80563949fa1d7dab830a13da793d909678635ceeb5ed5382c`
