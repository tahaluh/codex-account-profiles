const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function resolveCodexInvocation(args, env = process.env, options = {}) {
  const platform = options.platform || process.platform;
  const execPath = options.execPath || process.execPath;
  const exists = options.exists || ((file) => { try { return fs.statSync(file).isFile(); } catch { return false; } });
  const childEnv = { ...env };
  for (const key of Object.keys(childEnv)) {
    if (key.toUpperCase() === "ELECTRON_RUN_AS_NODE") delete childEnv[key];
  }
  const fallback = env.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI;
  if (platform !== "win32") {
    const hasCommand = (env.PATH || "").split(path.delimiter).some(directory => directory && exists(path.join(directory, "codex")));
    return { command: !hasCommand && fallback && exists(fallback) ? fallback : "codex", args, env: childEnv };
  }

  const bundled = fallback && path.win32.isAbsolute(fallback) && /\.exe$/i.test(fallback) && exists(fallback);
  if (env.CODEX_ACCOUNT_PROFILES_NATIVE_INTEGRATION === "1" && bundled) {
    return { command: fallback, args, env: childEnv };
  }

  const arch = options.arch || process.arch;
  const target = { x64: "x86_64-pc-windows-msvc", arm64: "aarch64-pc-windows-msvc" }[arch];
  const join = path.win32.join;
  const searchPath = Object.entries(env).find(([key]) => key.toLowerCase() === "path")?.[1] || "";
  let script;
  let foundShim = false;
  for (const entry of searchPath.split(";")) {
    const directory = entry.trim().replace(/^"|"$/g, "");
    if (!directory || !path.win32.isAbsolute(directory)) continue;
    const exe = join(directory, "codex.exe");
    if (exists(exe)) return { command: exe, args, env: childEnv };
    if (!["cmd", "ps1"].some(ext => exists(join(directory, "codex." + ext)))) continue;
    foundShim = true;
    const scope = join(directory, "node_modules", "@openai");
    const root = join(scope, "codex");
    if (target) {
      const packageName = "codex-win32-" + arch;
      for (const vendor of [
        join(root, "node_modules", "@openai", packageName, "vendor"),
        join(scope, packageName, "vendor"),
        join(root, "vendor"),
      ]) {
        for (const layout of ["bin", "codex", ""]) {
          const executable = join(vendor, target, layout, "codex.exe");
          if (exists(executable)) return { command: executable, args, env: childEnv };
        }
      }
    }
    const entrypoint = join(root, "bin", "codex.js");
    if (!script && exists(entrypoint)) script = entrypoint;
  }
  if (bundled) {
    return { command: fallback, args, env: childEnv };
  }
  if (script) {
    const bootstrap = 'delete process.env.ELECTRON_RUN_AS_NODE; import(require("node:url").pathToFileURL(process.argv[1]).href).catch(() => { process.stderr.write("Could not load the installed Codex CLI. Reinstall @openai/codex.\\n"); process.exitCode = 1; });';
    return { command: execPath, args: ["-e", bootstrap, script, ...args], env: { ...childEnv, ELECTRON_RUN_AS_NODE: "1" } };
  }
  const detail = foundShim ? "Codex npm launcher found, but its executable and CLI entrypoint are missing." : "Codex CLI was not found on PATH or in the official Codex extension.";
  throw new Error(detail + " Run npm install -g @openai/codex on this computer, then reload VS Code.");
}

function spawnCodex(args, options = {}) {
  const invocation = resolveCodexInvocation(args, options.env || process.env);
  return spawn(invocation.command, invocation.args, {
    ...options, env: invocation.env, shell: false, windowsHide: options.windowsHide ?? true,
  });
}

module.exports = { spawnCodex, resolveCodexInvocation };
