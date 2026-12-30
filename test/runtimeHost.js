const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");

const report = event => { if (process.connected) process.send(event); };

let proxy;
process.on("message", ({ type, command, args, env, message }) => {
  if (type === "launch") {
    proxy = spawn(command, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    proxy.once("spawn", () => report({ type: "spawn", pid: proxy.pid }));
    proxy.once("error", error => report({ type: "error", error: error.message }));
    proxy.once("close", code => { report({ type: "close", code }); proxy = undefined; });
    createInterface({ input: proxy.stdout }).on("line", line => report({ type: "rpc", message: JSON.parse(line) }));
    proxy.stderr.on("data", chunk => report({ type: "stderr", value: chunk.toString() }));
  } else if (type === "rpc") {
    proxy.stdin.write(JSON.stringify(message) + "\n");
  } else if (type === "stop") {
    proxy?.stdin.end();
  }
});
process.on("disconnect", () => proxy?.stdin.end());
