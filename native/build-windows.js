const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

if (process.platform === "win32") {
  if (process.arch !== "x64") throw new Error("The Windows launcher build currently targets Windows x64.");
  const compiler = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  if (!fs.existsSync(compiler)) throw new Error("The Windows x64 .NET Framework C# compiler is required on the build machine.");
  const output = path.resolve(__dirname, "../bin/windows-x64");
  fs.mkdirSync(output, { recursive: true });
  execFileSync(compiler, ["/nologo", "/target:winexe", "/platform:x64", "/optimize+",
    "/out:" + path.join(output, "codex-account-profiles.exe"), path.join(__dirname, "WindowsLauncher.cs")],
  { stdio: "inherit", windowsHide: true });
}
