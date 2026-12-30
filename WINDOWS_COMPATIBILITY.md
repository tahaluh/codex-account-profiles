# Windows compatibility

## Changes since physical validation

Automatic switching was restored after the checks below as an opt-in (`codexAccountProfiles.autoSwitch`, default off). Neither mode of that change has been tested on a real Windows computer or run through the Windows automated suite. The statements below about removed switching and startup probes describe the validated 0.5.7 build, which matches the current default behavior.

## 0.5.7 physical validation

**Tested on Windows 10 and Windows 11 (x64).**

All 20 manual checks passed across two physical computers. The checks covered upgrading over 0.5.6, opening existing conversations, submitting messages and receiving responses, switching profiles in both directions without reloading VS Code, confirming account identity in Codex, viewing informational quotas, choosing profiles independently in separate windows, restoring the workspace selection after restart, and starting without unwanted console windows.

Windows ARM64 and x86, full Linux and macOS compatibility for this release, long-term stability, and future versions of the official Codex extension remain unverified.

## Workspace profiles and local history

Profile credentials are isolated. Local chat history, attachments and the conversation index are shared by profiles that use the same shared Codex home. Workspace profile selection does not enforce access control over shared history. Use separate Codex homes if your workflows require separate local conversation stores.

## Launcher and startup

The packaged Windows EXE starts the existing JavaScript proxy without a shell and passes through standard streams and exit codes. A Windows Job Object cleans up the process tree. The proxy prefers the CLI bundled with the current official Codex extension. Runtime ownership is checked against the VS Code extension host, and account identity is confirmed from the active backend's `account/read` response.

Native Integration starts with the selected profile for the workspace or the first enabled profile if none has been selected. Conversation files and the SQLite state remain in the shared Codex home. In isolated tests simulating high network latency, the 0.5.5 startup took about 33.7 seconds and reproduced a manager storage error. The corrected 0.5.6 startup took about 1.1–1.3 seconds under the same test conditions. Startup times vary by environment.

See the [README](README.md#installation) for installation, migration, and rollback. Version 0.5.7 removes quota-triggered switching from both the launcher and the extension host. It also removes startup prompts and quota-based selection across accounts. A turn submitted during a profile change is rejected and must be submitted explicitly once the chosen profile is ready. Conversation metadata and history still reopen with a manual switch.

The last build-tool audit reported two moderate entries for the same `minimatch` advisory in the packaging toolchain. The production-only npm audit reported zero findings. [Advisory GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)

## 0.5.7 acceptance checklist

1. Use **Extensions: Install from VSIX...** to install the Windows x64 VSIX over 0.5.6 in the test VS Code profile, then reload the window.
2. Verify that Codex and the profile view show the same account. Open an existing conversation and send a normal test message.
3. Select a different authorized profile manually. Wait for the active identity to update without reloading, check the quota display, and reopen a conversation from the shared local history. Restart VS Code and check that the workspace selection and saved profiles persist.
4. Open **Codex: Start with Selected Profile** and verify that it prompts you to pick an account. Observe startup for unwanted console windows.

The automated suite for 0.5.7 passed 100 tests with zero failures and one POSIX-specific test skipped. The suite verifies that quota errors remain on the active profile and that turns submitted during a profile switch are rejected. A separate run using the official Windows CLI verified synthetic history and a completed turn against a local synthetic endpoint.
