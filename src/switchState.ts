export interface PendingSwitch { accountId: string; requestedAt: number; requestId?: string; runtimeId?: string; previousSelection?: string }
export interface SwitchResult { accountId?: string; requestId?: string; success?: boolean; completedAt?: number; error?: string; runtimeId?: string }
export interface LauncherState { updatedAt?: number; startedAt?: number; phase?: string; accountId?: string; pid?: number; hostPid?: number; runtimeId?: string; error?: string; activeTurns?: boolean }
export interface SwitchProgress { requestId?: string; accountId?: string; updatedAt?: number; phase?: string; runtimeId?: string }
export interface CurrentAccount { accountId?: string; startedAt?: number; runtimeId?: string }
export interface DisplayedAccount { accountId?: string; selectedId?: string; pendingId?: string; pendingLabel?: string; error?: string }

export function ownedLauncher(launcher: LauncherState | undefined, hostPid: number, hostStartedAt: number,
  isRunning: (pid: number) => boolean, now = Date.now()): LauncherState | undefined {
  if (launcher?.hostPid !== hostPid || !launcher.runtimeId || !launcher.pid || !Number.isSafeInteger(launcher.pid)
    || launcher.pid <= 0 || !Number.isFinite(launcher.startedAt) || !Number.isFinite(launcher.updatedAt)
    || !launcher.startedAt || !launcher.updatedAt
    || launcher.startedAt < hostStartedAt - 1000 || launcher.startedAt > launcher.updatedAt
    || launcher.updatedAt > now || now - launcher.updatedAt >= 10000 || !isRunning(launcher.pid)) return;
  return launcher;
}

export function confirmedAccount(launcher: LauncherState | undefined, current: CurrentAccount | undefined): CurrentAccount | undefined {
  if (launcher?.accountId && launcher.runtimeId && current?.runtimeId === launcher.runtimeId
    && current.accountId === launcher.accountId && (current.startedAt ?? 0) >= (launcher.startedAt ?? 0)) return current;
}

export function evaluateSwitch(pending: PendingSwitch, current: CurrentAccount | undefined,
  result: SwitchResult | undefined, launcher: LauncherState | undefined, progress: SwitchProgress | undefined, now = Date.now()) {
  const live = launcher && now - (launcher.updatedAt || 0) < 10000 && (!pending.runtimeId || launcher.runtimeId === pending.runtimeId);
  const matchingResult = result?.accountId === pending.accountId && (pending.requestId
    ? result.requestId === pending.requestId : (result.completedAt || 0) >= pending.requestedAt)
    && (!pending.runtimeId || (live && result.runtimeId === pending.runtimeId));
  if (matchingResult && !result?.success) return { done: true, error: result?.error || "Profile switch failed." };
  if (matchingResult && (!pending.runtimeId || (current?.runtimeId === pending.runtimeId && current.accountId === pending.accountId))) return { done: true };
  if (!pending.runtimeId && current?.accountId === pending.accountId && (current.startedAt || 0) >= pending.requestedAt) return { done: true };
  const matchingProgress = progress && (!pending.runtimeId || progress.runtimeId === pending.runtimeId)
    && (pending.requestId ? progress.requestId === pending.requestId : progress.accountId === pending.accountId);
  if (live && launcher.phase === "busy" && launcher.activeTurns !== false) return { done: false, label: "Waiting for current response" };
  if (live && launcher.phase === "busy" && launcher.activeTurns === false && now - pending.requestedAt >= 60000) {
    return { done: true, error: "Codex is not answering a pending operation. Reload the VS Code window and retry the profile switch." };
  }
  if (live && matchingProgress && now - (progress.updatedAt || 0) < 90000) {
    return { done: false, label: progress.phase === "waiting" ? "Waiting for current response" : "Switching account" };
  }
  if (now - pending.requestedAt < 15000) return { done: false, label: "Connecting to Codex" };
  return { done: true, error: live
    ? "Codex did not complete the profile switch. Retry, or reload the VS Code window if it persists."
    : "The Codex launcher is not connected to this window. Reload the VS Code window, open Codex, and retry." };
}
