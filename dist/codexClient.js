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
exports.accountRequest = accountRequest;
exports.readRateLimits = readRateLimits;
exports.readIdentity = readIdentity;
exports.consumeResetCredit = consumeResetCredit;
exports.extractLimitBuckets = extractLimitBuckets;
exports.limitBucketLabel = limitBucketLabel;
exports.extractWindows = extractWindows;
exports.bucketRemainingPercent = bucketRemainingPercent;
exports.bestLimitBucket = bestLimitBucket;
exports.remainingPercent = remainingPercent;
exports.resetLabel = resetLabel;
const readline = __importStar(require("node:readline"));
const DEFAULT_ACCOUNT_TIMEOUT_MS = 60_000;
const DEFAULT_INITIALIZE_TIMEOUT_MS = 15_000;
async function accountRequest(profile, method, params, options = {}) {
    const { signal, timeoutMs = DEFAULT_ACCOUNT_TIMEOUT_MS, initializeTimeoutMs = DEFAULT_INITIALIZE_TIMEOUT_MS } = options;
    signal?.throwIfAborted();
    const { spawnCodex } = require("../bin/codex-process");
    const child = spawnCodex(["-c", 'cli_auth_credentials_store="file"', "app-server"], {
        env: { ...process.env, CODEX_HOME: profile.codexHome }, stdio: ["pipe", "pipe", "pipe"],
    });
    const reader = readline.createInterface({ input: child.stdout });
    let failed;
    let pending;
    const fail = (error) => {
        failed ??= error;
        pending?.reject(failed);
    };
    const done = new Promise((resolve) => child.once("close", (code) => {
        fail(new Error(`Codex app-server exited before responding (${code ?? "unknown"})`));
        resolve();
    }));
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.stdout.on("error", fail);
    child.stderr.on("error", fail);
    child.stderr.resume();
    reader.on("line", (line) => {
        try {
            const message = JSON.parse(line);
            if (pending && message && !message.method && message.id === pending.id)
                pending.receive(message);
        }
        catch { /* Ignore lines outside the JSON-RPC response. */ }
    });
    const abort = () => pending?.reject(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    const send = (message) => child.stdin.write(JSON.stringify(message) + "\n");
    const request = async (id, rpcMethod, deadline, rpcParams) => {
        signal?.throwIfAborted();
        if (failed)
            throw failed;
        let timer;
        try {
            const message = await new Promise((receive, reject) => {
                pending = { id, receive, reject };
                timer = setTimeout(() => reject(new Error(`Codex app-server timed out during ${rpcMethod} after ${deadline} ms`)), deadline);
                send({ id, method: rpcMethod, ...(rpcParams === undefined ? {} : { params: rpcParams }) });
            });
            if (message.error)
                throw new Error(message.error.message ?? `Codex app-server request failed during ${rpcMethod}`);
            return message.result ?? {};
        }
        finally {
            clearTimeout(timer);
            pending = undefined;
        }
    };
    try {
        await request(1, "initialize", initializeTimeoutMs, {
            clientInfo: { name: "codex-account-profiles", title: "Codex Account Profiles", version: require("../package.json").version },
        });
        signal?.throwIfAborted();
        send({ method: "initialized" });
        return await request(2, method, timeoutMs, params);
    }
    finally {
        signal?.removeEventListener("abort", abort);
        reader.close();
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        child.kill("SIGKILL");
        await done;
    }
}
function readRateLimits(profile, options) {
    return accountRequest(profile, "account/rateLimits/read", undefined, options);
}
async function readIdentity(profile, options) {
    const result = await accountRequest(profile, "account/read", {}, options);
    return result.account ?? {};
}
function consumeResetCredit(profile, idempotencyKey, creditId, options) {
    if (!idempotencyKey.trim())
        return Promise.reject(new Error("A reset attempt ID is required"));
    return accountRequest(profile, "account/rateLimitResetCredit/consume", { idempotencyKey, ...(creditId ? { creditId } : {}) }, options);
}
function extractLimitBuckets(result) {
    const byLimitId = result.rateLimitsByLimitId;
    if (byLimitId && Object.keys(byLimitId).length) {
        return Object.entries(byLimitId).map(([limitId, limits]) => ({ limitId, ...limits }));
    }
    if (result.rateLimits)
        return [result.rateLimits];
    return [result];
}
function limitBucketLabel(bucket) {
    const parts = [bucket.limitName, bucket.planType, bucket.limitId].filter((value) => Boolean(value));
    return parts.length ? parts.join(" / ") : "account";
}
function extractWindows(result) {
    const limits = "rateLimitsByLimitId" in result || "rateLimits" in result
        ? bestLimitBucket(result)
        : result;
    return [limits.primary, limits.secondary].filter((window) => Boolean(window));
}
function bucketRemainingPercent(bucket) {
    const windows = [bucket.primary, bucket.secondary].filter((window) => Boolean(window));
    if (!windows.length)
        return 0;
    return Math.min(...windows.map((window) => Math.max(0, 100 - (window.usedPercent ?? 100))));
}
function bestLimitBucket(result) {
    const buckets = extractLimitBuckets(result);
    return buckets.sort((a, b) => bucketRemainingPercent(b) - bucketRemainingPercent(a))[0] ?? result;
}
function remainingPercent(result) {
    const buckets = extractLimitBuckets(result);
    if (!buckets.length)
        return 0;
    // An account is fully available only when every reported limit window is full.
    // Using the best bucket here can make us switch to an account that is already
    // exhausted on another limit.
    return Math.min(...buckets.map(bucketRemainingPercent));
}
function resetLabel(result) {
    const reset = extractWindows(result).map((window) => window.resetsAt).filter((value) => Boolean(value)).sort()[0];
    return reset ? new Date(reset * 1000).toLocaleString() : "unknown";
}
//# sourceMappingURL=codexClient.js.map