import { ChildProcessWithoutNullStreams } from "node:child_process";
import * as readline from "node:readline";
import { AccountProfile } from "./accountStore";

export interface RateWindow {
  usedPercent?: number;
  windowDurationMins?: number;
  resetsAt?: number;
}

export interface RateLimitBucket {
  limitId?: string;
  limitName?: string | null;
  primary?: RateWindow;
  secondary?: RateWindow;
  planType?: string;
  rateLimitReachedType?: string | null;
}

export interface ResetCredit {
  id: string;
  resetType: string;
  status: string;
  grantedAt: number;
  expiresAt?: number | null;
  title?: string | null;
  description?: string | null;
}

export interface RateLimits extends RateLimitBucket {
  rateLimits?: RateLimitBucket;
  rateLimitsByLimitId?: Record<string, RateLimitBucket>;
  rateLimitResetCredits?: { availableCount?: number; credits?: ResetCredit[] | null };
}

export interface CodexIdentity {
  email?: string;
  planType?: string;
}

export interface AccountRequestOptions {
  timeoutMs?: number;
  initializeTimeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_ACCOUNT_TIMEOUT_MS = 60_000;
const DEFAULT_INITIALIZE_TIMEOUT_MS = 15_000;

export async function accountRequest<T>(profile: AccountProfile, method: string, params?: unknown,
  options: AccountRequestOptions = {}): Promise<T> {
  const { signal, timeoutMs = DEFAULT_ACCOUNT_TIMEOUT_MS, initializeTimeoutMs = DEFAULT_INITIALIZE_TIMEOUT_MS } = options;
  signal?.throwIfAborted();
  const { spawnCodex } = require("../bin/codex-process");
  const child: ChildProcessWithoutNullStreams = spawnCodex(["-c", 'cli_auth_credentials_store="file"', "app-server"], {
    env: { ...process.env, CODEX_HOME: profile.codexHome }, stdio: ["pipe", "pipe", "pipe"],
  });
  const reader = readline.createInterface({ input: child.stdout });
  let failed: Error | undefined;
  let pending: { id: number; receive(message: any): void; reject(error: unknown): void } | undefined;
  const fail = (error: Error) => {
    failed ??= error;
    pending?.reject(failed);
  };
  const done = new Promise<void>((resolve) => child.once("close", (code) => {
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
      if (pending && message && !message.method && message.id === pending.id) pending.receive(message);
    } catch { /* Ignore lines outside the JSON-RPC response. */ }
  });
  const abort = () => pending?.reject(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });

  const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
  const request = async (id: number, rpcMethod: string, deadline: number, rpcParams?: unknown) => {
    signal?.throwIfAborted();
    if (failed) throw failed;
    let timer: NodeJS.Timeout | undefined;
    try {
      const message = await new Promise<any>((receive, reject) => {
        pending = { id, receive, reject };
        timer = setTimeout(() => reject(new Error(`Codex app-server timed out during ${rpcMethod} after ${deadline} ms`)), deadline);
        send({ id, method: rpcMethod, ...(rpcParams === undefined ? {} : { params: rpcParams }) });
      });
      if (message.error) throw new Error(message.error.message ?? `Codex app-server request failed during ${rpcMethod}`);
      return message.result ?? {};
    } finally {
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
  } finally {
    signal?.removeEventListener("abort", abort);
    reader.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
    child.kill("SIGKILL");
    await done;
  }
}

export function readRateLimits(profile: AccountProfile, options?: AccountRequestOptions): Promise<RateLimits> {
  return accountRequest(profile, "account/rateLimits/read", undefined, options);
}
export async function readIdentity(profile: AccountProfile, options?: AccountRequestOptions): Promise<CodexIdentity> {
  const result = await accountRequest<{ account?: CodexIdentity }>(profile, "account/read", {}, options);
  return result.account ?? {};
}
export type ResetOutcome = "reset" | "alreadyRedeemed" | "nothingToReset" | "noCredit";
export function consumeResetCredit(profile: AccountProfile, idempotencyKey: string, creditId?: string,
  options?: AccountRequestOptions): Promise<{ outcome: ResetOutcome }> {
  if (!idempotencyKey.trim()) return Promise.reject(new Error("A reset attempt ID is required"));
  return accountRequest(profile, "account/rateLimitResetCredit/consume", { idempotencyKey, ...(creditId ? { creditId } : {}) }, options);
}

export function extractLimitBuckets(result: RateLimits): RateLimitBucket[] {
  const byLimitId = result.rateLimitsByLimitId;
  if (byLimitId && Object.keys(byLimitId).length) {
    return Object.entries(byLimitId).map(([limitId, limits]) => ({ limitId, ...limits }));
  }
  if (result.rateLimits) return [result.rateLimits];
  return [result];
}

export function limitBucketLabel(bucket: RateLimitBucket): string {
  const parts = [bucket.limitName, bucket.planType, bucket.limitId].filter((value): value is string => Boolean(value));
  return parts.length ? parts.join(" / ") : "account";
}

export function extractWindows(result: RateLimits | RateLimitBucket): RateWindow[] {
  const limits = "rateLimitsByLimitId" in result || "rateLimits" in result
    ? bestLimitBucket(result)
    : result;
  return [limits.primary, limits.secondary].filter((window): window is RateWindow => Boolean(window));
}

export function bucketRemainingPercent(bucket: RateLimitBucket): number {
  const windows = [bucket.primary, bucket.secondary].filter((window): window is RateWindow => Boolean(window));
  if (!windows.length) return 0;
  return Math.min(...windows.map((window) => Math.max(0, 100 - (window.usedPercent ?? 100))));
}

export function bestLimitBucket(result: RateLimits): RateLimitBucket {
  const buckets = extractLimitBuckets(result);
  return buckets.sort((a, b) => bucketRemainingPercent(b) - bucketRemainingPercent(a))[0] ?? result;
}

export function remainingPercent(result: RateLimits): number {
  const buckets = extractLimitBuckets(result);
  if (!buckets.length) return 0;
  // An account is fully available only when every reported limit window is full.
  // Using the best bucket here can make us switch to an account that is already
  // exhausted on another limit.
  return Math.min(...buckets.map(bucketRemainingPercent));
}

export function resetLabel(result: RateLimits): string {
  const reset = extractWindows(result).map((window) => window.resetsAt).filter((value): value is number => Boolean(value)).sort()[0];
  return reset ? new Date(reset * 1000).toLocaleString() : "unknown";
}
