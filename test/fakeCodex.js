const fs = require("node:fs/promises");
const path = require("node:path");

async function writeFakeCodex(directory, source) {
  if (process.platform !== "win32") {
    await fs.writeFile(path.join(directory, "codex"), source, { mode: 0o700 });
    return;
  }
  const npmBin = path.join(directory, "node_modules", "@openai", "codex", "bin");
  await fs.mkdir(npmBin, { recursive: true });
  await fs.writeFile(path.join(npmBin, "codex.js"), source);
  // Its presence represents the npm shim. The resolver runs the JS fixture directly.
  await fs.writeFile(path.join(directory, "codex.cmd"), "@exit /b 97\r\n");
}

function fakeCodexEnv(directory, env = process.env) {
  const isolated = { ...env };
  for (const key of Object.keys(isolated)) {
    if (key.toUpperCase() === "PATH") delete isolated[key];
  }
  delete isolated.CODEX_ACCOUNT_PROFILES_FALLBACK_CLI;
  delete isolated.CODEX_ACCOUNT_PROFILES_DISABLE;
  delete isolated.CODEX_ACCOUNT_PROFILES_NATIVE_INTEGRATION;
  delete isolated.CODEX_ACCOUNT_PROFILES_LAUNCHER_PID;
  delete isolated.CODEX_ACCOUNT_PROFILES_HOST_PID;
  delete isolated.CODEX_ACCOUNT_PROFILES_HOST_STARTED_AT;
  isolated.PATH = process.platform === "win32" ? directory : [directory, path.dirname(process.execPath)].join(path.delimiter);
  return isolated;
}

module.exports = { writeFakeCodex, fakeCodexEnv };
