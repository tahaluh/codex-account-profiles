"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.bundledCodex = bundledCodex;
exports.isManagedLauncher = isManagedLauncher;
exports.cliSettingBackup = cliSettingBackup;
exports.enableNativeIntegration = enableNativeIntegration;
exports.disableNativeIntegration = disableNativeIntegration;
const path = __importStar(require("node:path"));
const node_fs_1 = require("node:fs");
const fsUtils_1 = require("./fsUtils");
function bundledCodex(extensionPath, exists, platform = process.platform, arch = process.arch) {
    if (!extensionPath)
        return;
    const os = platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux";
    const cpu = arch === "arm64" ? "aarch64" : "x86_64";
    const join = platform === "win32" ? path.win32.join : path.posix.join;
    const executable = join(extensionPath, "bin", `${os}-${cpu}`, platform === "win32" ? "codex.exe" : "codex");
    return exists(executable) ? executable : undefined;
}
function isManagedLauncher(filename, storage, extensionId, platform = process.platform) {
    if (!filename)
        return false;
    const paths = platform === "win32" ? path.win32 : path.posix;
    if (!paths.isAbsolute(filename))
        return false;
    const relative = paths.relative(paths.join(storage, "bin"), filename);
    if (relative === "codex-account-profiles")
        return true;
    if (platform === "win32" && (/^codex-account-profiles\.cmd$/i.test(relative)
        || /^windows-x64\\[a-f0-9]{64}\\codex-account-profiles\.exe$/i.test(relative)))
        return true;
    const directory = paths.dirname(filename);
    const extensionDirectory = paths.basename(paths.dirname(directory));
    return paths.basename(directory) === "bin" && extensionDirectory.startsWith(extensionId + "-")
        && /^codex-account-profiles(?:\.cmd)?$/.test(paths.basename(filename));
}
function cliSettingBackup(file, legacy) {
    return {
        previous: () => {
            let raw;
            try {
                raw = (0, node_fs_1.readFileSync)(file, "utf8");
            }
            catch (error) {
                if (error.code === "ENOENT")
                    return legacy();
                throw error;
            }
            const saved = JSON.parse(raw);
            if (saved === null)
                return undefined;
            if (typeof saved?.hadGlobalValue !== "boolean" || (saved.hadGlobalValue && typeof saved.value !== "string")) {
                throw new Error("The previous Codex CLI setting could not be read.");
            }
            return saved;
        },
        // Keep a cleared record so the pre-upgrade Memento value cannot reappear.
        savePrevious: value => (0, fsUtils_1.writeJsonAtomic)(file, value ?? null),
    };
}
async function enableNativeIntegration(settings, launcher) {
    if (settings.hasWorkspaceOverride())
        throw new Error("Remove the workspace override of chatgpt.cliExecutable before enabling user-level Native Integration.");
    const current = settings.globalValue();
    if (current === launcher)
        return;
    if (!settings.isManaged(current)) {
        await settings.savePrevious({ hadGlobalValue: current !== undefined, value: current });
    }
    await settings.update(launcher);
}
async function disableNativeIntegration(settings) {
    if (settings.isManaged(settings.globalValue())) {
        const previous = settings.previous();
        await settings.update(previous?.hadGlobalValue ? previous.value : undefined);
    }
    await settings.savePrevious(undefined);
}
//# sourceMappingURL=nativeLauncher.js.map