import * as vscode from "vscode";
import { terminalCommand } from "./terminalCommand";
import { bundledCodex, cliSettingBackup, disableNativeIntegration, enableNativeIntegration, isManagedLauncher, NativeSettings, PreviousCliSetting } from "./nativeLauncher";
import { collectExportEntries, importProfileEntries, classifyImportFailure } from "./profileTransfer";
import * as path from "node:path";
import * as os from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { confirmedAccount, CurrentAccount, DisplayedAccount, evaluateSwitch, ownedLauncher, PendingSwitch, SwitchResult, LauncherState, SwitchProgress } from "./switchState";
import { promises as fs, existsSync, readFileSync } from "node:fs";
import { AccountProfile, AccountStore } from "./accountStore";
import { AccountRequestOptions, consumeResetCredit, readIdentity, readRateLimits, remainingPercent, RateLimits } from "./codexClient";
import { loginCompletion } from "./loginCompletion";
import { writeFileAtomic, writeJsonAtomic } from "./fsUtils";
import { readSharedQuotaCache, writeSharedQuotaCache } from "./quotaCache";
import { loadCodexProxyEnvironment } from "./proxyEnv";
import { refreshAccountTokensIfNeeded } from "./authTokens";
import { confirmedLimitBoundary } from "./quotaPolicy";
import { isPathInsideRoots } from "./profilePaths";
import { AccountBackupFile, parseAccountBackup } from "./accountBackup";
import { formatLimits } from "./quotaPresentation";
import { AccountsView } from "./accountsView";
import { LimitCache, TokenRefreshState } from "./extensionState";
import { decryptBackup, encryptBackup, isEncryptedBackup } from "./backupCrypto";
import { recordQuotaObservation, readResetHistory, nextResetAt, ResetHistory, emptyHistory } from "./resetTracker";
import { AccountSortOrder } from "./resetPresentation";
import { readPendingRedemption, redeemAccountReset } from "./resetRedemption";
import { collectResetNotifications } from "./resetNotifications";
import { buildResetSchedule, exportResetCalendar, resetScheduleText } from "./resetSchedule";
import { ResetDashboardAccount } from "./resetPresentation";

let selectedId: string | undefined;
let pendingSwitch: PendingSwitch | undefined;
let switchError: string | undefined;
const hostStartedAt = Math.round(Date.now() - process.uptime() * 1000);
let accountsView: AccountsView | undefined;
let statusItem: vscode.StatusBarItem | undefined;
let refreshCursor = 0;
let automaticSwitchInFlight = false;
const limitRequests = new Map<string, Promise<RateLimits>>();
const LIMIT_CACHE_KEY = "codexAccountProfiles.rateLimitCache";
const PREVIOUS_CLI_SETTING_KEY = "codexAccountProfiles.previousCliExecutable";
const NATIVE_INTEGRATION_PROMPTED_KEY = "codexAccountProfiles.nativeIntegrationPrompted";
const EXTERNAL_AUTH_SIGNATURE_KEY = "codexAccountProfiles.externalAuthSignature";
const TOKEN_REFRESH_STATE_KEY = "codexAccountProfiles.tokenRefreshState";
const TEMPORARY_EXTENSION_STORAGE_ID = "tahaluh.tahaluh-codex-account-profiles";
const LEGACY_CONFIGURATION_SECTION = "codexAccountSwitcher";
const CONFIGURATION_KEYS = [
  "autoSwitch",
  "startupSelectionMode",
  "startupProbePrompt",
  "confirmBeforeSwitch",
  "minimumRemainingPercent",
  "cooldownMinutes",
  "cacheTtlSeconds",
  "refreshIntervalSeconds",
  "showStatusBar",
  "backgroundTokenRefresh",
] as const;

async function migrateTemporaryExtensionStorage(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  if (store.all().length) return;
  const temporaryStorage = path.join(path.dirname(context.globalStorageUri.fsPath), TEMPORARY_EXTENSION_STORAGE_ID);
  try {
    const registry = JSON.parse(await fs.readFile(path.join(temporaryStorage, "accounts.json"), "utf8")) as { accounts?: AccountProfile[] };
    const accounts = Array.isArray(registry.accounts)
      ? registry.accounts.filter((account) => account && typeof account.id === "string" && typeof account.name === "string" && typeof account.codexHome === "string")
      : [];
    if (!accounts.length) return;
    await store.restoreIfEmpty(accounts.map((account, index) => ({
      ...account,
      enabled: account.enabled !== false,
      priority: Number.isFinite(account.priority) ? account.priority : index,
    })));
    vscode.window.showInformationMessage(`Recovered ${accounts.length} Codex profile${accounts.length === 1 ? "" : "s"} from version 0.3.11.`);
  } catch {
    // The temporary 0.3.11 identity may never have been installed.
  }
}

function config() {
  return vscode.workspace.getConfiguration("codexAccountProfiles");
}

const extensionLifetime = new AbortController();
const activeLogins = new Set<() => Promise<void>>();

function accountRequestOptions(signal = extensionLifetime.signal): AccountRequestOptions {
  const seconds = config().get<number>("accountRequestTimeoutSeconds", 60);
  return { timeoutMs: (Number.isFinite(seconds) ? Math.min(300, Math.max(1, seconds)) : 60) * 1000, signal };
}

async function migrateLegacyConfiguration(): Promise<void> {
  const current = config();
  const legacy = vscode.workspace.getConfiguration(LEGACY_CONFIGURATION_SECTION);
  for (const key of CONFIGURATION_KEYS) {
    if (current.inspect<unknown>(key)?.globalValue !== undefined) continue;
    const legacyValue = legacy.inspect<unknown>(key)?.globalValue;
    if (legacyValue !== undefined) {
      await current.update(key, legacyValue, vscode.ConfigurationTarget.Global);
    }
  }
}

function commandForTerminal(terminal: vscode.Terminal, executable: string, args: string[]): string {
  const options = terminal.creationOptions as vscode.TerminalOptions;
  return terminalCommand(executable, args, options.shellPath || vscode.env.shell);
}

function codexLoginCommand(extensionPath: string, terminal: vscode.Terminal): string {
  const launcher = path.join(extensionPath, "bin", "codex-account-profiles");
  return commandForTerminal(terminal, process.execPath, [launcher, "login"]);
}

function codexLoginEnvironment(codexHome: string): Record<string, string> {
  return { CODEX_HOME: codexHome, ELECTRON_RUN_AS_NODE: "1",
    ...(process.env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI ? { CODEX_ACCOUNT_PROFILES_FALLBACK_CLI: process.env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI } : {}),
  };
}

function nativeSettings(context: vscode.ExtensionContext): NativeSettings {
  const chatgpt = vscode.workspace.getConfiguration("chatgpt");
  const inspect = () => chatgpt.inspect<string>("cliExecutable");
  return {
    globalValue: () => inspect()?.globalValue,
    hasWorkspaceOverride: () => {
      const value = inspect();
      return value?.workspaceValue !== undefined || value?.workspaceFolderValue !== undefined
        || value?.workspaceLanguageValue !== undefined || value?.workspaceFolderLanguageValue !== undefined;
    },
    isManaged: filename => isManagedLauncher(filename, context.globalStorageUri.fsPath, context.extension.id),
    ...cliSettingBackup(path.join(context.globalStorageUri.fsPath, "native-cli-previous.json"),
      () => context.globalState.get<PreviousCliSetting>(PREVIOUS_CLI_SETTING_KEY)),
    update: value => chatgpt.update("cliExecutable", value, vscode.ConfigurationTarget.Global),
  };
}

async function installNativeLauncher(context: vscode.ExtensionContext, native = true): Promise<string> {
  const source = path.join(context.extensionPath, "bin");
  const destination = path.join(context.globalStorageUri.fsPath, "bin");
  await Promise.all((await fs.readdir(source, { withFileTypes: true })).filter(entry => entry.isFile()).map(async ({ name }) => {
    await writeFileAtomic(path.join(destination, name), await fs.readFile(path.join(source, name)),
      name === "codex-account-profiles" && process.platform !== "win32" ? 0o755 : 0o600);
  }));
  if (process.platform !== "win32" || !native) return path.join(destination, "codex-account-profiles");
  if (process.arch !== "x64") throw new Error("Windows Native Integration is currently packaged for x64.");
  const name = "codex-account-profiles.exe";
  const binary = await fs.readFile(path.join(source, "windows-x64", name)).catch(() => {
    throw new Error("Windows launcher is missing from this build. Install the Windows x64 VSIX.");
  });
  // A running Windows executable cannot be replaced. A new binary gets a new path.
  const hash = createHash("sha256").update(binary).digest("hex");
  const launcher = path.join(destination, "windows-x64", hash, name);
  if (!existsSync(launcher)) await writeFileAtomic(launcher, binary, 0o700);
  await writeFileAtomic(path.join(destination, "windows-runtime.txt"), process.execPath);
  return launcher;
}

function isAuthenticationError(error: unknown): boolean {
  return /\b(auth|authentication|authenticated|unauthenticated|authorization|authorized|credential|credentials|login|logged.?out|sign.?in|token|expired|unauthorized|forbidden|401|403)\b/i.test(String(error));
}

function runtimeDirectory(context: vscode.ExtensionContext): string {
  const { hostRuntimeDir } = require("../bin/data-dir");
  return hostRuntimeDir(context.globalStorageUri.fsPath, process.pid);
}

function publishHostSelection(context: vscode.ExtensionContext): Promise<void> {
  return writeJsonAtomic(path.join(runtimeDirectory(context), "host-selection.json"),
    { hostPid: process.pid, writtenAt: Date.now(), accountId: selectedId });
}

function profileSelectionFile(context: vscode.ExtensionContext): string | undefined {
  return context.storageUri && path.join(context.storageUri.fsPath, "selected-profile.json");
}

async function selectProfile(context: vscode.ExtensionContext, accountId: string | undefined): Promise<void> {
  const file = profileSelectionFile(context);
  if (file) await writeJsonAtomic(file, { accountId });
  selectedId = accountId;
  await publishHostSelection(context);
}

function sharedCodexHome(): string {
  return process.env.CODEX_SHARED_HOME || process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
}

async function getLimits(context: vscode.ExtensionContext, account: AccountProfile, force = false): Promise<RateLimits> {
  const cache = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {});
  const cached = cache[account.id];
  const ttl = config().get<number>("cacheTtlSeconds", 60) * 1000;
  if (!force && cached?.result && Date.now() - cached.checkedAt < ttl) return cached.result;
  const existing = limitRequests.get(account.id);
  if (existing) return existing;
  const request = (async () => {
    if (!force) {
      const shared = await readSharedQuotaCache(account, ttl);
      if (shared) {
        await recordQuotaObservation(account, shared.result, shared.checkedAt).catch(() => undefined);
        const latest = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {});
        await context.globalState.update(LIMIT_CACHE_KEY, {
          ...latest,
          [account.id]: { result: shared.result, checkedAt: shared.checkedAt },
        });
        return shared.result;
      }
    }
    try {
      const result = await readRateLimits(account, accountRequestOptions());
      const currentStore = new AccountStore(context.globalState);
      if (currentStore.all().find(item => item.id === account.id)?.importStatus) {
        await currentStore.update(account.id, { importStatus: undefined, importReason: undefined });
        await syncLauncherRegistry(context, currentStore);
      }
      const checkedAt = Date.now();
      const history = await recordQuotaObservation(account, result, checkedAt).catch(() => undefined);
      if (history?.checkedAt === checkedAt) void notifyQuotaChanges(account, history, result).catch(() => undefined);
      await writeSharedQuotaCache(account, result);
      const latest = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {});
      await context.globalState.update(LIMIT_CACHE_KEY, {
        ...latest,
        [account.id]: { result, checkedAt },
      });
      return result;
    } catch (error) {
      const latest = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {});
      const latestCached = latest[account.id];
      await context.globalState.update(LIMIT_CACHE_KEY, {
        ...latest,
        [account.id]: { ...latestCached, checkedAt: latestCached?.checkedAt ?? 0, error: String(error) },
      });
      if (isAuthenticationError(error)) throw error;
      if (latestCached?.result) return latestCached.result;
      throw error;
    }
  })();
  limitRequests.set(account.id, request);
  try {
    return await request;
  } finally {
    if (limitRequests.get(account.id) === request) limitRequests.delete(account.id);
  }
}

async function notifyQuotaChanges(account: AccountProfile, history: ResetHistory, result: RateLimits): Promise<void> {
  const notices = await collectResetNotifications(account, history, result, {
    quotaRenewed: config().get<boolean>("notifyQuotaRenewed", true),
    creditExpiring: config().get<boolean>("notifyResetExpiring", true),
    expiryHours: config().get<number>("resetExpiryWarningHours", 24),
  });
  for (const notice of notices) {
    const message = notice.kind === "quotaRenewed"
      ? `Quota renewal observed for '${account.name}' (${notice.count} window${notice.count === 1 ? "" : "s"}). Check the latest limits before switching.`
      : `${notice.count} banked reset${notice.count === 1 ? "" : "s"} for '${account.name}' expire${notice.count === 1 ? "s" : ""} soon. Earliest: ${new Date(notice.expiresAt! * 1000).toLocaleString()}.`;
    void vscode.window.showInformationMessage(message, "View profiles").then(choice => {
      if (choice === "View profiles") void vscode.commands.executeCommand("codexAccountProfiles.accountsView.focus");
    });
  }
}

async function shareResetSchedule(context: vscode.ExtensionContext, store: AccountStore, calendar: boolean): Promise<void> {
  try {
    const rows: ResetDashboardAccount[] = [];
    for (const account of store.all().filter(account => account.enabled)) {
      let result: RateLimits | undefined, error = false;
      try { result = await getLimits(context, account, true); } catch { error = true; }
      const cache = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {})[account.id];
      rows.push({ account, result: result || cache?.result, checkedAt: cache?.checkedAt, error: error || Boolean(cache?.error), history: emptyHistory() });
    }
    const schedule = buildResetSchedule(rows);
    const fresh = schedule.filter(event => !event.stale);
    if (!(calendar ? fresh : schedule).length) {
      vscode.window.showInformationMessage(calendar ? "No fresh upcoming reset dates are available to export. Refresh account quotas and try again." : "No upcoming reset dates are reported.");
      return;
    }
    if (calendar) {
      const destination = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(os.homedir(), "codex-resets.ics")), filters: { Calendar: ["ics"] }, saveLabel: "Export reset calendar",
      });
      if (!destination) return;
      const now = Date.now();
      const ready = fresh.filter(event => event.at * 1000 > now && event.checkedAt && now - event.checkedAt <= 15 * 60 * 1000);
      if (!ready.length) { vscode.window.showInformationMessage("The reset dates became outdated while choosing the file. Refresh quotas and export again."); return; }
      await vscode.workspace.fs.writeFile(destination, Buffer.from(exportResetCalendar(ready, now), "utf8"));
      vscode.window.showInformationMessage(`Exported ${ready.length} reported reset/expiry dates. Import the file into your calendar; dates are a snapshot and may change.`);
    } else {
      await vscode.env.clipboard.writeText(resetScheduleText(schedule));
      vscode.window.showInformationMessage("Reset schedule copied. Cached entries are labeled; account credentials are never included.");
    }
  } catch { vscode.window.showWarningMessage("Could not export the reset schedule. Check the destination and refresh quota data before retrying."); }
}

async function clearLimitError(context: vscode.ExtensionContext, accountId: string): Promise<void> {
  const cache = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {});
  if (!cache[accountId]?.error) return;
  await context.globalState.update(LIMIT_CACHE_KEY, {
    ...cache,
    [accountId]: { ...cache[accountId], error: undefined },
  });
}

async function readRuntimeJson<T>(directory: string, name: string): Promise<T | undefined> {
  try { return JSON.parse(await fs.readFile(path.join(directory, name), "utf8")) as T; }
  catch { return undefined; }
}

async function readOwnedLauncher(directory: string): Promise<LauncherState | undefined> {
  return ownedLauncher(await readRuntimeJson<LauncherState>(directory, "launcher.json"), process.pid, hostStartedAt, pid => {
    try { process.kill(pid, 0); return true; }
    catch { return false; }
  });
}

let resolvingSwitch: Promise<DisplayedAccount> | undefined;
async function resolveDisplayedAccountId(context: vscode.ExtensionContext): Promise<DisplayedAccount> {
  if (resolvingSwitch) return resolvingSwitch;
  resolvingSwitch = (async () => {
    const directory = runtimeDirectory(context);
    const pending = pendingSwitch;
    const [launcher, accountRecord, result, progress] = await Promise.all([
      readOwnedLauncher(directory),
      readRuntimeJson<CurrentAccount>(directory, "current-account.json"),
      pending ? readRuntimeJson<SwitchResult>(directory, "switch-result.json") : undefined,
      pending ? readRuntimeJson<SwitchProgress>(directory, "switch-progress.json") : undefined,
    ]);
    const current = confirmedAccount(launcher, accountRecord);
    const display = () => ({
      accountId: current?.accountId,
      selectedId,
      pendingId: pendingSwitch?.accountId,
      error: switchError ?? launcher?.error,
    });
    if (!pending || pendingSwitch !== pending) return display();
    const state = evaluateSwitch(pending, current, result, launcher, progress);
    if (!state.done) return { ...display(), pendingLabel: state.label };
    pendingSwitch = undefined;
    switchError = state.error;
    if (state.error) {
      if (selectedId === pending.accountId) {
        await selectProfile(context, current?.accountId ?? pending.previousSelection).catch(() => {
          vscode.window.showWarningMessage("Could not save the previous Codex profile selection.");
        });
      }
      vscode.window.showWarningMessage(state.error);
    }
    return display();
  })();
  try { return await resolvingSwitch; } finally { resolvingSwitch = undefined; }
}

async function updateStatusBar(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  if (!statusItem) return;
  if (!config().get<boolean>("showStatusBar", true)) {
    statusItem.hide();
    return;
  }
  statusItem.show();
  const state = await resolveDisplayedAccountId(context);
  const accounts = store.all();
  const account = accounts.find((item) => item.id === state.accountId);
  const selected = accounts.find((item) => item.id === state.selectedId);
  const pending = accounts.find((item) => item.id === state.pendingId);
  if (pending || state.error || !account || selected && selected.id !== account.id) {
    statusItem.text = pending ? `◆ Switching: ${pending.name}`
      : state.error ? "◆ Codex profile error"
      : selected ? `◆ Selected: ${selected.name}` : "◆ Codex profile unknown";
    statusItem.tooltip = [
      state.pendingLabel,
      state.error,
      account ? `Confirmed active profile: ${account.name}` : "Active profile has not been confirmed by Codex in this window.",
      selected ? `Selected profile: ${selected.name}` : undefined,
    ].filter(Boolean).join("\n");
    return;
  }
  const cache = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {});
  const cached = cache[account.id];
  const tokenState = context.globalState.get<TokenRefreshState>(TOKEN_REFRESH_STATE_KEY, {})[account.id];
  const remaining = cached?.result ? `${remainingPercent(cached.result).toFixed(0)}%` : "quota ?";
  const stale = cached?.checkedAt ? Date.now() - cached.checkedAt > config().get<number>("cacheTtlSeconds", 60) * 1000 : false;
  statusItem.text = `◆ ${account.name} ${remaining}${stale ? "*" : ""}`;
  statusItem.tooltip = [
    `Codex account: ${account.name}`,
    account.email ? `Email: ${account.email}` : undefined,
    account.planType ? `Plan: ${account.planType}` : undefined,
    cached?.result ? `Quota: ${formatLimits(cached.result)}` : "Quota: not checked yet",
    nextResetAt(cached?.result) ? `Next window reset: ${new Date(nextResetAt(cached?.result)! * 1000).toLocaleString()}` : undefined,
    tokenState?.refreshedAt ? `Token refreshed: ${new Date(tokenState.refreshedAt).toLocaleString()}` : undefined,
    tokenState?.error ? `Token refresh error: ${tokenState.error}` : undefined,
    stale ? "Quota cache is stale" : undefined,
  ].filter(Boolean).join("\n");
}

async function reauthenticateAccount(context: vscode.ExtensionContext, store: AccountStore, account: AccountProfile): Promise<void> {
  const signature = async () => fs.readFile(path.join(account.codexHome, "auth.json")).then(value => createHash("sha256").update(value).digest("hex")).catch(() => undefined);
  const previous = await signature();
  const terminal = vscode.window.createTerminal({ name: `Codex login (${account.name})`, env: codexLoginEnvironment(account.codexHome) });
  terminal.show(true);
  terminal.sendText(codexLoginCommand(context.extensionPath, terminal), true);
  vscode.window.showInformationMessage(`Complete authentication for '${account.name}' in the browser, then close the login terminal.`);
  let completed = false;
  let checking: Promise<void> | undefined;
  const checkLogin = (): Promise<void> => {
    if (completed) return Promise.resolve();
    if (checking) return checking;
    checking = (async () => {
      const current = await signature();
      if (!current || current === previous) return;
      try {
        const identity = await readIdentity(account, accountRequestOptions());
        if (!identity.email) return;
        await readRateLimits(account, accountRequestOptions());
        completed = true;
        clearInterval(poll);
        closeListener.dispose();
        await store.update(account.id, { email: identity.email, planType: identity.planType, importStatus: undefined, importReason: undefined });
        await clearLimitError(context, account.id);
        await syncLauncherRegistry(context, store);
        await getLimits(context, { ...account, email: identity.email, planType: identity.planType }, true).catch(() => undefined);
        await updateStatusBar(context, store);
        vscode.window.showInformationMessage(`Authentication refreshed and verified for '${account.name}'.`);
        void accountsView?.refresh(true);
      } catch { /* Keep waiting; cached identity alone is not a completed login. */ }
    })().finally(() => { checking = undefined; });
    return checking;
  };
  const poll = setInterval(() => void checkLogin(), 2000);
  const closeListener = vscode.window.onDidCloseTerminal(async closed => {
    if (closed !== terminal) return;
    clearInterval(poll);
    await checkLogin();
    closeListener.dispose();
    if (!completed) vscode.window.showWarningMessage(`Login for '${account.name}' was not verified. The saved profile has been kept; use Re-authenticate to retry.`);
  });
  context.subscriptions.push(closeListener, { dispose: () => clearInterval(poll) });
}

async function selectAccountForReauthentication(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const selected = await vscode.window.showQuickPick(
    store.all().map((account) => ({ label: account.name, description: account.email ?? "Login pending", account })),
    { placeHolder: "Choose the account to re-authenticate" },
  );
  if (selected) await reauthenticateAccount(context, store, selected.account);
}

async function chooseAccount(context: vscode.ExtensionContext, store: AccountStore, minimum: number, excludeId?: string): Promise<{ account: AccountProfile; limits: RateLimits } | undefined> {
  const cooldownMs = config().get<number>("cooldownMinutes", 10) * 60 * 1000;
  const candidates = store.all().filter((account) => {
    if (!account.enabled || account.importStatus === "needsLogin" || account.id === excludeId) return false;
    if (!account.lastLimitedAt || cooldownMs <= 0) return true;
    return Date.now() - account.lastLimitedAt >= cooldownMs;
  });
  const checked: Array<{ account: AccountProfile; limits: RateLimits; remaining: number }> = [];
  for (const account of candidates) {
    if (!config().get<boolean>("autoSwitch", false)) return undefined;
    try {
      const limits = await getLimits(context, account);
      const remaining = remainingPercent(limits);
      if (remaining >= minimum) checked.push({ account, limits, remaining });
    } catch (error) {
      console.warn(`Could not check Codex profile ${account.name}:`, error);
    }
  }
  checked.sort((a, b) => b.remaining - a.remaining || a.account.priority - b.account.priority);
  return checked[0];
}

async function addAccount(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const id = randomUUID();
  const codexHome = path.join(context.globalStorageUri.fsPath, "profiles", id);
  const pending = { id, name: "Pending login", codexHome, enabled: false, priority: 0 };
  await fs.mkdir(codexHome, { recursive: true, mode: 0o700 });
  let terminal: vscode.Terminal | undefined;
  let poll: NodeJS.Timeout | undefined;
  let closeListener: vscode.Disposable | undefined;
  const completion = loginCompletion({
    verify: async (signal) => {
      const identity = await readIdentity(pending, accountRequestOptions(signal));
      return identity.email ? { ...identity, email: identity.email } : undefined;
    },
    finalize: async (identity, signal) => {
      const cancellation = new vscode.CancellationTokenSource();
      const cancelInput = () => cancellation.cancel();
      signal.addEventListener("abort", cancelInput, { once: true });
      try {
        const nickname = await vscode.window.showInputBox({
          prompt: `Nickname for ${identity.email}`,
          value: identity.email.split("@")[0],
          validateInput: (value) => value.trim() ? undefined : "Enter a nickname",
        }, cancellation.token);
        if (!nickname || signal.aborted) {
          await fs.rm(codexHome, { recursive: true, force: true });
          return;
        }
        const account = await store.addProfile({ ...pending, enabled: true, name: nickname.trim(), ...identity });
        try {
          await syncLauncherRegistry(context, store);
        } catch {
          vscode.window.showWarningMessage("Profile saved. Reload VS Code to synchronize the Codex launcher registry.");
          return;
        }
        vscode.window.showInformationMessage(`Account ${identity.email} added as '${account.name}'.`);
        void getLimits(context, account, true).catch(() => undefined)
          .then(() => updateStatusBar(context, store)).catch(() => undefined);
        void accountsView?.refresh(true);
      } finally {
        signal.removeEventListener("abort", cancelInput);
        cancellation.dispose();
      }
    },
    discard: async (error) => {
      if (!store.all().some(account => account.id === id)) {
        await fs.rm(codexHome, { recursive: true, force: true });
      }
      if (!extensionLifetime.signal.aborted) {
        vscode.window.showErrorMessage(`Could not complete Codex login${error ? `: ${String(error)}` : "."}`);
      }
    },
    stopWatching: () => {
      clearInterval(poll);
      poll = undefined;
      closeListener?.dispose();
    },
  });
  const reportFailure = (error: unknown) => {
    if (!extensionLifetime.signal.aborted) vscode.window.showErrorMessage(`Could not complete Codex login: ${String(error)}`);
  };
  const cancel = async () => {
    terminal?.dispose();
    await completion.cancel().catch(reportFailure);
  };
  activeLogins.add(cancel);
  const stop = () => activeLogins.delete(cancel);
  try {
    extensionLifetime.signal.throwIfAborted();
    terminal = vscode.window.createTerminal({ name: "Codex login", env: codexLoginEnvironment(codexHome) });
    closeListener = vscode.window.onDidCloseTerminal((closed) => {
      if (closed !== terminal) return;
      clearInterval(poll);
      void completion.close().catch(reportFailure).finally(stop);
    });
    poll = setInterval(() => {
      void completion.poll().catch(reportFailure).finally(() => {
        if (!poll) stop();
      });
    }, 2000);
    terminal.show(true);
    terminal.sendText(codexLoginCommand(context.extensionPath, terminal), true);
    vscode.window.showInformationMessage("The official Codex login is open. Complete authentication in your browser and close the terminal.");
  } catch (error) {
    stop();
    await cancel();
    reportFailure(error);
  }
}

async function importCurrentAccount(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const sourceAuth = path.join(sharedCodexHome(), "auth.json");
  try {
    await fs.access(sourceAuth);
  } catch {
    vscode.window.showWarningMessage("No current Codex auth.json was found to import.");
    return;
  }

  const id = randomUUID();
  const codexHome = path.join(context.globalStorageUri.fsPath, "profiles", id);
  const pending = { id, name: "Imported account", codexHome, enabled: false, priority: 0 };
  let saved = false;
  try {
    await fs.mkdir(codexHome, { recursive: true, mode: 0o700 });
    await fs.copyFile(sourceAuth, path.join(codexHome, "auth.json"));
    await fs.chmod(path.join(codexHome, "auth.json"), 0o600).catch(() => undefined);

    const identity = await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification, title: "Verifying the current Codex account", cancellable: true,
    }, async (_, token) => {
      const controller = new AbortController();
      const cancel = token.onCancellationRequested(() => controller.abort());
      if (token.isCancellationRequested) controller.abort();
      try {
        return await readIdentity(pending, accountRequestOptions(AbortSignal.any([controller.signal, extensionLifetime.signal])));
      } finally { cancel.dispose(); }
    });
    if (!identity.email) throw new Error("No authenticated Codex email was returned.");
    const nickname = await vscode.window.showInputBox({
      prompt: `Nickname for ${identity.email}`,
      value: identity.email.split("@")[0],
      validateInput: (value) => value.trim() ? undefined : "Enter a nickname",
    });
    if (!nickname) return;
    const account = await store.addProfile({ ...pending, enabled: true, ...identity, name: nickname.trim() });
    saved = true;
    await syncLauncherRegistry(context, store);
    vscode.window.showInformationMessage(`Imported Codex account ${identity.email}.`);
    void getLimits(context, account, true).catch(() => undefined)
      .then(() => updateStatusBar(context, store)).catch(() => undefined);
    void accountsView?.refresh(true);
  } catch (error) {
    if (saved) {
      vscode.window.showWarningMessage("Profile saved. Reload VS Code to synchronize the Codex launcher registry.");
    } else if (!(error instanceof Error && error.name === "AbortError")) {
      vscode.window.showErrorMessage(`Could not import current Codex account: ${String(error)}`);
    }
  } finally {
    if (!saved) await fs.rm(codexHome, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function exportAccounts(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const accounts = store.all();
  if (!accounts.length) {
    vscode.window.showInformationMessage("No Codex accounts configured.");
    return;
  }
  const answer = await vscode.window.showWarningMessage(
    "Profile backups contain Codex credentials. Encrypted backup is recommended.",
    "Encrypted Backup",
    "Plain JSON (Advanced)",
    "Cancel",
  );
  if (answer !== "Encrypted Backup" && answer !== "Plain JSON (Advanced)") return;
  let password: string | undefined;
  if (answer === "Encrypted Backup") {
    password = await requestBackupPassword(true);
    if (!password) return;
  } else {
    const confirmed = await vscode.window.showWarningMessage(
      "Plain JSON exposes reusable authentication tokens to anyone who can read the file.",
      { modal: true },
      "Export Plain JSON",
    );
    if (confirmed !== "Export Plain JSON") return;
  }
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(os.homedir(), password ? "codex-account-profiles-backup.encrypted.json" : "codex-account-profiles-backup.json")),
    filters: { JSON: ["json"] },
    saveLabel: "Export Profiles",
  });
  if (!target) return;
  const backup: AccountBackupFile = {
    version: 1,
    exportedAt: new Date().toISOString(),
    accounts: [],
  };
  const collected = await collectExportEntries(accounts);
  backup.accounts = collected.entries;
  if (!backup.accounts.length) {
    vscode.window.showErrorMessage("No exportable file logins were found. Re-authenticate the profiles on this computer before exporting.");
    return;
  }
  const output = password ? await encryptBackup(backup, password) : backup;
  await writeJsonAtomic(target.fsPath, output);
  const message = `Exported ${backup.accounts.length} profile${backup.accounts.length === 1 ? "" : "s"}${password ? " with encryption" : ""}. This transfers saved logins, not chats, the Codex installation, or VS Code settings.`;
  if (collected.skipped.length) vscode.window.showWarningMessage(`${message} Skipped ${collected.skipped.length} profile(s) without readable credentials: ${collected.skipped.join(", ")}.`);
  else vscode.window.showInformationMessage(message);
}

async function requestBackupPassword(confirm: boolean): Promise<string | undefined> {
  const password = await vscode.window.showInputBox({
    title: confirm ? "Encrypt Profile Backup" : "Open Encrypted Profile Backup",
    prompt: confirm ? "Enter a password with at least 10 characters" : "Enter the password used when this backup was exported",
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (confirm ? value.length >= 10 : value.length > 0) ? undefined : confirm ? "Use at least 10 characters" : "Enter the backup password",
  });
  if (!password || !confirm) return password;
  const repeated = await vscode.window.showInputBox({
    title: "Confirm Backup Password",
    prompt: "Enter the same password again",
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => value === password ? undefined : "Passwords do not match",
  });
  return repeated === password ? password : undefined;
}

async function importAccountsBackup(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    filters: { JSON: ["json"] },
    openLabel: "Import Profiles",
  });
  const source = selected?.[0];
  if (!source) return;
  let parsed: AccountBackupFile;
  try {
    const file = JSON.parse(await fs.readFile(source.fsPath, "utf8")) as unknown;
    let contents = file;
    if (isEncryptedBackup(file)) {
      const password = await requestBackupPassword(false);
      if (!password) return;
      contents = await decryptBackup(file, password);
    } else {
      const answer = await vscode.window.showWarningMessage(
        "This is an unencrypted backup containing authentication tokens. Import only from a trusted source.",
        { modal: true },
        "Import Plain JSON",
      );
      if (answer !== "Import Plain JSON") return;
    }
    parsed = parseAccountBackup(contents);
  } catch (error) {
    vscode.window.showErrorMessage(`Could not import Codex account backup: ${String(error)}`);
    return;
  }
  const report = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Importing Codex profiles", cancellable: false }, async (progress) => {
    return importProfileEntries(parsed, context.globalStorageUri.fsPath, store.all(), async (accounts) => {
      const account = accounts[accounts.length - 1];
      account.priority = (await store.addProfile(account)).priority;
    }, async (account) => {
      progress.report({ message: `Checking ${account.name}…` });
      const identity = await readIdentity(account, accountRequestOptions());
      // account/read alone can return cached identity even when transferred tokens
      // are no longer usable. Verify access with an authenticated quota request.
      try {
        await readRateLimits(account, accountRequestOptions());
        return { status: "ready", email: identity.email, planType: identity.planType };
      } catch (error) { return { ...classifyImportFailure(error), email: identity.email, planType: identity.planType }; }
    });
  });
  await syncLauncherRegistry(context, store);
  await updateStatusBar(context, store);
  void accountsView?.refresh(true);
  const ready = report.imported.filter(item => item.status === "ready").length;
  const login = report.imported.filter(item => item.status === "needsLogin").length;
  const unverified = report.imported.filter(item => item.status === "unverified").length;
  const summary = `Imported ${report.imported.length}: ${ready} verified, ${login} need Re-authenticate, ${unverified} could not be verified. ${report.duplicates} already present (not overwritten), ${report.invalid} invalid credentials, ${report.failed} failed.`;
  if (login || unverified || report.invalid || report.failed) vscode.window.showWarningMessage(summary);
  else vscode.window.showInformationMessage(summary);

}

async function syncLauncherRegistry(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  await store.serialize(() => writeJsonAtomic(
    path.join(context.globalStorageUri.fsPath, "accounts.json"),
    {
      forcedAccountId: null,
      cliFallback: process.env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI ?? null,
      accountRequestTimeoutSeconds: config().get<number>("accountRequestTimeoutSeconds", 60),
      startupSelectionMode: config().get<number>("startupSelectionMode", 2),
      startupProbePrompt: config().get<string>("startupProbePrompt", "Reply with OK."),
      autoSwitch: config().get<boolean>("autoSwitch", false),
      cooldownMinutes: config().get<number>("cooldownMinutes", 10),
      accounts: store.all().map(({ id, name, email, planType, codexHome, enabled, priority, importStatus }) => ({ id, name, email, planType, codexHome, enabled: enabled && importStatus !== "needsLogin", priority })),
    },
  ));

}

function managedProfileRoots(context: vscode.ExtensionContext): string[] {
  const storageParent = path.dirname(context.globalStorageUri.fsPath);
  return [
    path.join(context.globalStorageUri.fsPath, "profiles"),
    path.join(storageParent, TEMPORARY_EXTENSION_STORAGE_ID, "profiles"),
  ].map((root) => path.resolve(root));
}

function isManagedProfile(context: vscode.ExtensionContext, codexHome: string): boolean {
  return isPathInsideRoots(codexHome, managedProfileRoots(context));
}

async function isAccountBackendRunning(context: vscode.ExtensionContext, accountId: string): Promise<boolean> {
  const storageParent = path.dirname(context.globalStorageUri.fsPath);
  const dataDirectories = [
    context.globalStorageUri.fsPath,
    path.join(storageParent, TEMPORARY_EXTENSION_STORAGE_ID),
  ];
  for (const root of [...dataDirectories]) {
    const windows = await fs.readdir(path.join(root, "runtime"), { withFileTypes: true }).catch(() => []);
    dataDirectories.push(...windows.filter((entry) => entry.isDirectory()).map((entry) => path.join(root, "runtime", entry.name)));
  }
  for (const dataDirectory of dataDirectories) {
    try {
      const current = JSON.parse(await fs.readFile(path.join(dataDirectory, "current-account.json"), "utf8")) as { accountId?: string };
      if (current.accountId !== accountId) continue;
      const pid = Number(await fs.readFile(path.join(dataDirectory, "codex.pid"), "utf8"));
      if (!Number.isInteger(pid) || pid <= 0) continue;
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") return true;
    }
  }
  return false;
}

async function deleteAccount(context: vscode.ExtensionContext, store: AccountStore, account: AccountProfile): Promise<boolean> {
  if (await isAccountBackendRunning(context, account.id)) {
    vscode.window.showWarningMessage("Switch away from this active Codex account before removing it.");
    return false;
  }
  await store.remove(account.id);
  if (selectedId === account.id) await selectProfile(context, undefined);
  const limitCache = context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {});
  const tokenState = context.globalState.get<TokenRefreshState>(TOKEN_REFRESH_STATE_KEY, {});
  delete limitCache[account.id];
  delete tokenState[account.id];
  await Promise.all([
    context.globalState.update(LIMIT_CACHE_KEY, limitCache),
    context.globalState.update(TOKEN_REFRESH_STATE_KEY, tokenState),
  ]);
  if (isManagedProfile(context, account.codexHome)) {
    await fs.rm(account.codexHome, { recursive: true, force: true });
  }
  await syncLauncherRegistry(context, store);
  return true;
}

async function removeAccount(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const accounts = store.all();
  const selected = await vscode.window.showQuickPick(accounts.map((account) => ({ label: account.name, description: account.email ?? "Login pending", account })), { placeHolder: "Select an account to remove" });
  if (!selected) return;
  const answer = await vscode.window.showWarningMessage(
    `Remove Codex account '${selected.account.name}' and delete its local authentication tokens?`,
    "Remove",
    "Cancel",
  );
  if (answer === "Remove") await deleteAccount(context, store, selected.account);
}

async function showLimits(context: vscode.ExtensionContext, store: AccountStore, force = false): Promise<void> {
  const rows: string[] = [];
  for (const account of store.all()) {
    try {
      const limits = await getLimits(context, account, force);
      const accountContext = account.planType ? `, ${account.planType}` : "";
      rows.push(`${account.name} (${account.email ?? "no email"}${accountContext}): ${formatLimits(limits)}`);
    } catch (error) {
      rows.push(`${account.name}: unavailable`);
    }
  }
  vscode.window.showInformationMessage(rows.length ? rows.join(" | ") : "No Codex accounts configured.");
}

async function switchAccount(context: vscode.ExtensionContext, store: AccountStore): Promise<AccountProfile | undefined> {
  const selected = await chooseAccount(context, store, config().get<number>("minimumRemainingPercent", 1));
  if (!selected) {
    vscode.window.showWarningMessage("No enabled Codex account has enough available quota.");
    return undefined;
  }
  if (config().get<boolean>("confirmBeforeSwitch", true)) {
    const answer = await vscode.window.showInformationMessage(`Use Codex account '${selected.account.name}'?`, "Switch", "Cancel");
    if (answer !== "Switch") return undefined;
  }
  return selected.account;
}

async function requestBackendSwitch(context: vscode.ExtensionContext, store: AccountStore, account: AccountProfile, confirm: boolean, automatic = false): Promise<boolean> {
  if (store.all().find(item => item.id === account.id)?.importStatus === "needsLogin") {
    vscode.window.showWarningMessage(`Re-authenticate '${account.name}' on this computer before selecting it.`);
    return false;
  }
  if (confirm) {
    const answer = await vscode.window.showWarningMessage(
      `Queue Codex switch to '${account.name}' without reloading VS Code? It will apply after the current request finishes.`,
      "Switch", "Cancel",
    );
    if (answer !== "Switch") return false;
  }
  try {
    await syncLauncherRegistry(context, store);
    const directory = runtimeDirectory(context);
    const launcher = await readOwnedLauncher(directory);
    if (automatic && !config().get<boolean>("autoSwitch", false)) return false;
    const previousSelection = selectedId;
    switchError = undefined;
    await selectProfile(context, account.id);
    if (!launcher?.runtimeId) {
      pendingSwitch = undefined;
      vscode.window.showInformationMessage(`Profile '${account.name}' selected for the next Codex session. Open Codex or reload this window to apply it.`);
      void accountsView?.refresh();
      await updateStatusBar(context, store);
      return true;
    }
    const pending: PendingSwitch = { accountId: account.id, requestedAt: Date.now(), requestId: randomUUID(),
      runtimeId: launcher.runtimeId, previousSelection };
    await writeJsonAtomic(path.join(directory, "switch-request.json"), pending);
    pendingSwitch = pending;
    vscode.window.showInformationMessage(`Codex switch to '${account.name}' queued. It will apply after the current request finishes.`);
    await updateStatusBar(context, store);
    void accountsView?.refresh(true);
    return true;
  } catch {
    switchError = "Could not queue the Codex profile switch.";
    vscode.window.showErrorMessage(switchError);
    return false;
  }
}

// The launcher switches on its own after a limit. Keep that profile selected for
// the workspace, unless the user has chosen something else in the meantime.
async function adoptAutomaticSwitch(context: vscode.ExtensionContext, store: AccountStore, directory: string,
  runtimeId: string | undefined, currentId: string): Promise<void> {
  const event = await readRuntimeJson<{ accountId?: string; previousId?: string; runtimeId?: string }>(directory, "auto-switch.json");
  if (!config().get<boolean>("autoSwitch", false)) return;
  if (!event?.previousId || event.runtimeId !== runtimeId || event.accountId !== currentId) return;
  await fs.unlink(path.join(directory, "auto-switch.json")).catch(() => undefined);
  await store.markLimited(event.previousId);
  if (!config().get<boolean>("autoSwitch", false) || pendingSwitch || selectedId && selectedId !== event.previousId) return;
  await selectProfile(context, currentId);
  const name = store.all().find(account => account.id === currentId)?.name ?? currentId;
  vscode.window.showInformationMessage(`Limit reached. Codex switched to '${name}'. Submit a new request when ready.`);
}

async function monitorAutomaticSwitch(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  if (!config().get<boolean>("autoSwitch", false)) return;
  if (automaticSwitchInFlight) return;
  const dataDir = runtimeDirectory(context);
  const launcher = await readOwnedLauncher(dataDir);
  const currentId = confirmedAccount(launcher, await readRuntimeJson<CurrentAccount>(dataDir, "current-account.json"))?.accountId;
  if (!currentId) return;
  await adoptAutomaticSwitch(context, store, dataDir, launcher?.runtimeId, currentId);
  const now = Date.now();
  const lastSwitch = context.workspaceState.get<number>("codexAccountProfiles.lastAutoSwitch", 0);
  if (now - lastSwitch < 30000) return;
  let trigger = false;
  let triggerAt = 0;
  let finishedAt = 0;
  try {
    const event = JSON.parse(await fs.readFile(path.join(dataDir, "turn-finished.json"), "utf8")) as { accountId?: string; finishedAt?: number };
    if (event.accountId === currentId && Number(event.finishedAt) >= (launcher?.startedAt ?? 0)) finishedAt = Number(event.finishedAt);
  } catch { /* No completed message has been reported yet. */ }
  try {
    const event = JSON.parse(await fs.readFile(path.join(dataDir, "rate-limit-trigger.json"), "utf8"));
    trigger = event.accountId === currentId && Number(event.detectedAt) >= (launcher?.startedAt ?? 0);
    if (trigger) triggerAt = Number(event.detectedAt) || 0;
  } catch { /* Automatic switching requires a confirmed launcher event. */ }
  const current = store.all().find((account) => account.id === currentId && account.enabled);
  if (!current) return;
  const lastDecision = context.workspaceState.get<number>("codexAccountProfiles.lastAutoDecision", 0);
  const eventAt = confirmedLimitBoundary(trigger, triggerAt, finishedAt, lastDecision);
  if (!eventAt) return;
  automaticSwitchInFlight = true;
  try {
    const currentLimits = await getLimits(context, current, true);
    if (!config().get<boolean>("autoSwitch", false)) return;
    const currentRemaining = remainingPercent(currentLimits);
    if (trigger) await store.markLimited(current.id);
    // Only move at a message boundary, and only when the current account is
    // below 100% while another account is completely available.
    if (currentRemaining >= 100) {
      await context.workspaceState.update("codexAccountProfiles.lastAutoDecision", eventAt);
      try { await fs.unlink(path.join(dataDir, "rate-limit-trigger.json")); } catch {}
      try { await fs.unlink(path.join(dataDir, "turn-finished.json")); } catch {}
      return;
    }
    const next = await chooseAccount(context, store, 100, current.id);
    if (!config().get<boolean>("autoSwitch", false)) return;
    try { await fs.unlink(path.join(dataDir, "rate-limit-trigger.json")); } catch { /* Already consumed. */ }
    try { await fs.unlink(path.join(dataDir, "turn-finished.json")); } catch { /* Already consumed. */ }
    if (!next) {
      await context.workspaceState.update("codexAccountProfiles.lastAutoDecision", eventAt);
      if (trigger) vscode.window.showWarningMessage("The Codex account reached its limit and no other account is available.");
      return;
    }
    await context.workspaceState.update("codexAccountProfiles.lastAutoDecision", eventAt);
    await context.workspaceState.update("codexAccountProfiles.lastAutoSwitch", now);
    if (await requestBackendSwitch(context, store, next.account, false, true)) {
      vscode.window.showInformationMessage(`Limit reached. Automatically switching to '${next.account.name}'.`);
    }
  } finally {
    automaticSwitchInFlight = false;
  }
}

async function runTokenRefreshSweep(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  if (!config().get<boolean>("backgroundTokenRefresh", false)) return;
  const state = context.globalState.get<TokenRefreshState>(TOKEN_REFRESH_STATE_KEY, {});
  let changed = false;
  for (const account of store.all().filter((item) => item.enabled)) {
    const result = await refreshAccountTokensIfNeeded(account);
    state[account.id] = {
      checkedAt: Date.now(),
      refreshedAt: result.refreshed ? Date.now() : state[account.id]?.refreshedAt,
      error: result.error,
    };
    changed = true;
  }
  if (changed) await context.globalState.update(TOKEN_REFRESH_STATE_KEY, state);
  await updateStatusBar(context, store);
  void accountsView?.refresh();
}

async function readExternalAuthSignature(): Promise<string | undefined> {
  const authPath = path.join(sharedCodexHome(), "auth.json");
  try {
    const stat = await fs.stat(authPath);
    return `${authPath}:${stat.size}:${Math.floor(stat.mtimeMs)}`;
  } catch {
    return undefined;
  }
}

async function syncExternalAuthState(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const next = await readExternalAuthSignature();
  if (next === context.globalState.get<string>(EXTERNAL_AUTH_SIGNATURE_KEY)) return;
  await context.globalState.update(EXTERNAL_AUTH_SIGNATURE_KEY, next);
  await updateStatusBar(context, store);
  void accountsView?.refresh();
}

const resetRedemptions = new Set<string>();
async function applyAccountReset(context: vscode.ExtensionContext, account: AccountProfile): Promise<void> {
  if (resetRedemptions.has(account.id)) return;
  resetRedemptions.add(account.id);
  try {
    const pending = await readPendingRedemption(account);
    let creditId = pending?.creditId;
    let selectedLabel = "the next available banked reset";
    if (!pending) {
      const result = await getLimits(context, account, true);
      const summary = result.rateLimitResetCredits;
      if (!summary || !summary.availableCount || summary.availableCount <= 0) {
        vscode.window.showInformationMessage(`No banked resets are reported for '${account.name}'.`);
        return;
      }
      const credits = (summary.credits || []).filter(credit => credit.status === "available" && credit.resetType === "codexRateLimits"
        && (!credit.expiresAt || credit.expiresAt * 1000 > Date.now())).sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity));
      if (credits.length) {
        const selected = await vscode.window.showQuickPick(credits.map(credit => ({
          label: credit.title || "Rate-limit reset",
          description: credit.expiresAt ? `Expires ${new Date(credit.expiresAt * 1000).toLocaleString()}` : "Expiry not reported",
          detail: `Granted ${new Date(credit.grantedAt * 1000).toLocaleString()}`,
          credit,
        })), { placeHolder: `Choose a banked reset for '${account.name}'` });
        if (!selected) return;
        creditId = selected.credit.id;
        selectedLabel = selected.label;
      }
    }
    const answer = await vscode.window.showWarningMessage(pending
      ? `Check/retry the unresolved reset for '${account.name}' (${account.email || "saved account"})? The same request key will be reused so this retry cannot consume a second reset.`
      : `Use '${selectedLabel}' for '${account.name}' (${account.email || "saved account"})? This consumes one banked reset and may change this account's reset dates.`,
      { modal: true }, pending ? "Check / retry reset" : "Use one reset");
    if (!answer) return;
    const applied = await redeemAccountReset(account, creditId, (profile, key, credit) =>
      consumeResetCredit(profile, key, credit, accountRequestOptions()));
    const messages = {
      reset: `Banked reset applied to '${account.name}'.`,
      alreadyRedeemed: `This reset was already applied to '${account.name}'; no additional reset was consumed.`,
      nothingToReset: `No eligible usage window needs resetting for '${account.name}'.`,
      noCredit: `No banked reset remains available for '${account.name}'.`,
    };
    vscode.window.showInformationMessage(messages[applied.outcome]);
    // Refresh official data after every outcome; never guess the new windows.
    await getLimits(context, account, true);
  } catch (error) {
    vscode.window.showWarningMessage(`Reset for '${account.name}': ${String(error)}. If the result is uncertain, retry to check the same attempt.`);
  } finally {
    resetRedemptions.delete(account.id);
    void accountsView?.refresh();
    void updateStatusBar(context, new AccountStore(context.globalState));
  }
}

async function pickProfile(store: AccountStore, placeHolder: string): Promise<AccountProfile | undefined> {
  const choices = store.all().filter(account => account.enabled && account.importStatus !== "needsLogin").map((account) => ({
    label: account.name,
    description: [account.email, account.planType].filter(Boolean).join(" / ") || "no email",
    account,
  }));
  const choice = await vscode.window.showQuickPick(choices, { placeHolder });
  return choice?.account;
}

async function manuallySelectAccount(context: vscode.ExtensionContext, store: AccountStore): Promise<void> {
  const account = await pickProfile(store, "Choose the account for the next Codex session");
  if (account) await requestBackendSwitch(context, store, account, true);
}

export function activate(context: vscode.ExtensionContext): void {
  const refreshBundledCli = () => {
    const official = vscode.extensions.getExtension("openai.chatgpt");
    const executable = bundledCodex(official?.extensionPath, existsSync);
    if (executable) process.env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI = executable;
    else delete process.env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI;
  };
  refreshBundledCli();
  process.env.CODEX_ACCOUNT_PROFILES_HOST_PID = String(process.pid);
  process.env.CODEX_ACCOUNT_PROFILES_HOST_STARTED_AT = String(hostStartedAt);
  const preference = profileSelectionFile(context);
  try {
    const saved = preference && JSON.parse(readFileSync(preference, "utf8"));
    selectedId = typeof saved?.accountId === "string" ? saved.accountId : undefined;
  } catch { selectedId = undefined; }
  void publishHostSelection(context).catch(() => {
    vscode.window.showWarningMessage("Could not publish the selected Codex profile for this window.");
  });
  process.env.CODEX_ACCOUNT_PROFILES_INSTANCE = process.env.VSCODE_IPC_HOOK_CLI || context.storageUri?.fsPath || String(process.pid);
  const store = new AccountStore(context.globalState);
  context.subscriptions.push(vscode.extensions.onDidChange(() => {
    refreshBundledCli();
    void syncLauncherRegistry(context, store).catch(error => {
      vscode.window.showWarningMessage(`Could not update the Codex launcher registry: ${String(error)}`);
    });
  }));
  accountsView = new AccountsView(context, store, {
    addAccount: () => addAccount(context, store),
    importCurrentAccount: () => importCurrentAccount(context, store),
    exportAccounts: () => exportAccounts(context, store),
    importAccountsBackup: () => importAccountsBackup(context, store),
    showLimits: (force) => showLimits(context, store, force),
    requestBackendSwitch: (account) => requestBackendSwitch(context, store, account, false),
    deleteAccount: (account) => deleteAccount(context, store, account),
    reauthenticateAccount: (account) => reauthenticateAccount(context, store, account),
    resolveDisplayedAccount: () => resolveDisplayedAccountId(context),
    getLimits: (account, force) => getLimits(context, account, force),
    getLimitCache: () => context.globalState.get<LimitCache>(LIMIT_CACHE_KEY, {}),
    getTokenRefreshState: () => context.globalState.get<TokenRefreshState>(TOKEN_REFRESH_STATE_KEY, {}),
    readResetHistory,
    getSortOrder: () => config().get<AccountSortOrder>("accountSortOrder", "current"),
    setSortOrder: async (order) => { await config().update("accountSortOrder", order, vscode.ConfigurationTarget.Global); },
    openPublicResetTracker: () => { void vscode.env.openExternal(vscode.Uri.parse("https://codexreset.ai/")); },
    applyReset: (account) => applyAccountReset(context, account),
    hasPendingReset: async (account) => Boolean(await readPendingRedemption(account)),
    exportCalendar: () => shareResetSchedule(context, store, true),
    copyResetSchedule: () => shareResetSchedule(context, store, false),
    isAuthenticationError,
  });
  context.subscriptions.push(vscode.window.registerWebviewViewProvider("codexAccountProfiles.accountsView", accountsView));
  process.env.CODEX_ACCOUNT_PROFILES_DATA = context.globalStorageUri.fsPath;
  void fs.mkdir(context.globalStorageUri.fsPath, { recursive: true })
    .then(() => migrateTemporaryExtensionStorage(context, store))
    .then(() => migrateLegacyConfiguration())
    .then(() => syncLauncherRegistry(context, store));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("codexAccountProfiles.accountRequestTimeoutSeconds")
      || event.affectsConfiguration("codexAccountProfiles.startupSelectionMode")
      || event.affectsConfiguration("codexAccountProfiles.startupProbePrompt")
      || event.affectsConfiguration("codexAccountProfiles.autoSwitch")
      || event.affectsConfiguration("codexAccountProfiles.cooldownMinutes")) {
      void syncLauncherRegistry(context, store);
    }
  }));
  let nativeOperation: Promise<unknown> = Promise.resolve();
  const runNative = (action: () => Promise<void>) => {
    const next = nativeOperation.then(action);
    nativeOperation = next.catch(error => vscode.window.showWarningMessage(`Could not configure Native Codex integration: ${String(error)}`));
    return nativeOperation;
  };
  if (!vscode.extensions.getExtension("openai.chatgpt")) {
    void vscode.window.showWarningMessage(
      "The official OpenAI Codex extension is not installed. Account switching is ready, but Codex itself is required.",
      "Find Codex Extension",
    ).then((choice) => {
      if (choice === "Find Codex Extension") void vscode.commands.executeCommand("workbench.extensions.search", "@id:openai.chatgpt");
    });
  }
  const configureNative = async () => {
    await syncLauncherRegistry(context, store);
    await enableNativeIntegration(nativeSettings(context), await installNativeLauncher(context));
    vscode.window.showInformationMessage("Native Codex integration configured. Reload the VS Code window.");
  };
  const settings = nativeSettings(context);
  if (!settings.hasWorkspaceOverride() && settings.isManaged(settings.globalValue())) {
    void runNative(async () => {
      const launcher = await installNativeLauncher(context);
      if (settings.globalValue() === launcher) return;
      await syncLauncherRegistry(context, store);
      await enableNativeIntegration(nativeSettings(context), launcher);
      vscode.window.showInformationMessage("Codex launcher path was updated. Reload the VS Code window.");
    });
  } else if (!settings.hasWorkspaceOverride() && (process.platform !== "win32" || process.arch === "x64")
    && !context.globalState.get<boolean>(NATIVE_INTEGRATION_PROMPTED_KEY, false)) {
    void (async () => {
      await context.globalState.update(NATIVE_INTEGRATION_PROMPTED_KEY, true);
      const choice = await vscode.window.showInformationMessage(
        "Enable Codex Account Profiles for the official Codex extension? Your current CLI setting will be preserved.",
        "Enable", "Not Now",
      );
      if (choice === "Enable") await runNative(configureNative);
    })().catch(error => vscode.window.showWarningMessage(`Could not prepare Native Codex integration: ${String(error)}`));
  }
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusItem.command = "codexAccountProfiles.switchAccount";
  statusItem.text = "◆ Codex account";
  statusItem.tooltip = "Select Codex account";
  if (config().get<boolean>("showStatusBar", true)) statusItem.show();
  context.subscriptions.push(statusItem);
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.addAccount", () => addAccount(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.importCurrentAccount", () => importCurrentAccount(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.reauthenticateAccount", () => selectAccountForReauthentication(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.exportAccounts", () => exportAccounts(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.importAccounts", () => importAccountsBackup(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.removeAccount", () => removeAccount(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.exportResetCalendar", () => shareResetSchedule(context, store, true)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.copyResetSchedule", () => shareResetSchedule(context, store, false)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.showLimits", () => showLimits(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.switchAccount", () => manuallySelectAccount(context, store)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.startCodex", async () => {
    const account = config().get<boolean>("autoSwitch", false)
      ? await switchAccount(context, store)
      : await pickProfile(store, "Choose a profile for the Codex terminal");
    if (!account) return;
    const launcher = await installNativeLauncher(context, false);
    const terminal = vscode.window.createTerminal({ name: `Codex (${account.name})`, env: {
      CODEX_SHARED_HOME: process.env.CODEX_SHARED_HOME || path.join(os.homedir(), ".codex"),
      CODEX_ACCOUNT_PROFILES_DATA: context.globalStorageUri.fsPath,
      CODEX_ACCOUNT_PROFILES_INSTANCE: `${process.env.CODEX_ACCOUNT_PROFILES_INSTANCE}-terminal-${Date.now()}`,
      CODEX_ACCOUNT_PROFILES_ACCOUNT_ID: account.id,
      ELECTRON_RUN_AS_NODE: "1",
      ...(process.env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI ? { CODEX_ACCOUNT_PROFILES_FALLBACK_CLI: process.env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI } : {}),
    } });
    terminal.show(true);
    terminal.sendText(commandForTerminal(terminal, process.execPath, [launcher]), true);
  }));
  const refreshMs = Math.max(10, config().get<number>("refreshIntervalSeconds", 60)) * 1000;
  const refreshTimer = setInterval(() => {
    const enabled = store.all().filter((account) => account.enabled);
    if (!enabled.length) return;
    refreshCursor = refreshCursor % enabled.length;
    const account = enabled[refreshCursor];
    refreshCursor = (refreshCursor + 1) % enabled.length;
    void getLimits(context, account, true)
      .then(() => updateStatusBar(context, store))
      .catch(() => { /* Keep the last successful cache entry. */ });
  }, refreshMs);
  context.subscriptions.push({ dispose: () => clearInterval(refreshTimer) });
  const tokenRefreshTimer = setInterval(() => void runTokenRefreshSweep(context, store), 5 * 60 * 1000);
  context.subscriptions.push({ dispose: () => clearInterval(tokenRefreshTimer) });
  void runTokenRefreshSweep(context, store);
  const autoSwitchTimer = setInterval(() => void monitorAutomaticSwitch(context, store), 5000);
  context.subscriptions.push({ dispose: () => clearInterval(autoSwitchTimer) });
  const viewRefreshTimer = setInterval(() => {
    void accountsView?.refresh();
    void updateStatusBar(context, store);
  }, 5000);
  context.subscriptions.push({ dispose: () => clearInterval(viewRefreshTimer) });
  const externalAuthTimer = setInterval(() => void syncExternalAuthState(context, store), 3000);
  context.subscriptions.push({ dispose: () => clearInterval(externalAuthTimer) });
  void syncExternalAuthState(context, store);
  void loadCodexProxyEnvironment(sharedCodexHome()).catch((error) => {
    vscode.window.showWarningMessage(`Codex proxy environment was ignored: ${String(error)}`);
  });
  void updateStatusBar(context, store);
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.openLauncherFolder", () => {
    vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(context.extensionUri.fsPath));
  }));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.enableNativeIntegration", () => runNative(configureNative)));
  context.subscriptions.push(vscode.commands.registerCommand("codexAccountProfiles.disableNativeIntegration", () => runNative(async () => {
    await disableNativeIntegration(nativeSettings(context));
    vscode.window.showInformationMessage("Native Codex integration disabled. Reload the VS Code window.");
  })));
}

export async function deactivate(): Promise<void> {
  extensionLifetime.abort();
  await Promise.allSettled([...activeLogins].map(cancel => cancel()));
}
