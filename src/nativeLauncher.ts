import * as path from "node:path";
import { readFileSync } from "node:fs";
import { writeJsonAtomic } from "./fsUtils";

export function bundledCodex(extensionPath: string | undefined, exists: (filename: string) => boolean,
  platform = process.platform, arch = process.arch): string | undefined {
  if (!extensionPath) return;
  const os = platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux";
  const cpu = arch === "arm64" ? "aarch64" : "x86_64";
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const executable = join(extensionPath, "bin", `${os}-${cpu}`, platform === "win32" ? "codex.exe" : "codex");
  return exists(executable) ? executable : undefined;
}

export function isManagedLauncher(filename: string | undefined, storage: string, extensionId: string, platform = process.platform): boolean {
  if (!filename) return false;
  const paths = platform === "win32" ? path.win32 : path.posix;
  if (!paths.isAbsolute(filename)) return false;
  const relative = paths.relative(paths.join(storage, "bin"), filename);
  if (relative === "codex-account-profiles") return true;
  if (platform === "win32" && (/^codex-account-profiles\.cmd$/i.test(relative)
    || /^windows-x64\\[a-f0-9]{64}\\codex-account-profiles\.exe$/i.test(relative))) return true;

  const directory = paths.dirname(filename);
  const extensionDirectory = paths.basename(paths.dirname(directory));
  return paths.basename(directory) === "bin" && extensionDirectory.startsWith(extensionId + "-")
    && /^codex-account-profiles(?:\.cmd)?$/.test(paths.basename(filename));
}

export interface PreviousCliSetting { hadGlobalValue: boolean; value?: string }

export interface NativeSettings {
  globalValue(): string | undefined;
  hasWorkspaceOverride(): boolean;
  isManaged(value: string | undefined): boolean;
  previous(): PreviousCliSetting | undefined;
  savePrevious(value: PreviousCliSetting | undefined): PromiseLike<void>;
  update(value: string | undefined): PromiseLike<void>;
}

export function cliSettingBackup(file: string, legacy: () => PreviousCliSetting | undefined): Pick<NativeSettings, "previous" | "savePrevious"> {
  return {
    previous: () => {
      let raw: string;
      try { raw = readFileSync(file, "utf8"); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return legacy();
        throw error;
      }
      const saved = JSON.parse(raw) as PreviousCliSetting | null;
      if (saved === null) return undefined;
      if (typeof saved?.hadGlobalValue !== "boolean" || (saved.hadGlobalValue && typeof saved.value !== "string")) {
        throw new Error("The previous Codex CLI setting could not be read.");
      }
      return saved;
    },
    // Keep a cleared record so the pre-upgrade Memento value cannot reappear.
    savePrevious: value => writeJsonAtomic(file, value ?? null),
  };
}

export async function enableNativeIntegration(settings: NativeSettings, launcher: string): Promise<void> {
  if (settings.hasWorkspaceOverride()) throw new Error("Remove the workspace override of chatgpt.cliExecutable before enabling user-level Native Integration.");
  const current = settings.globalValue();
  if (current === launcher) return;
  if (!settings.isManaged(current)) {
    await settings.savePrevious({ hadGlobalValue: current !== undefined, value: current });
  }
  await settings.update(launcher);
}

export async function disableNativeIntegration(settings: NativeSettings): Promise<void> {
  if (settings.isManaged(settings.globalValue())) {
    const previous = settings.previous();
    await settings.update(previous?.hadGlobalValue ? previous.value : undefined);
  }
  await settings.savePrevious(undefined);
}
