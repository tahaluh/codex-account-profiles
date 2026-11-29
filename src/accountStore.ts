import * as vscode from "vscode";

export interface AccountProfile {
  id: string;
  name: string;
  email?: string;
  planType?: string;
  codexHome: string;
  enabled: boolean;
  priority: number;
  lastLimitedAt?: number;
  importStatus?: "ready" | "needsLogin" | "unverified";
  importReason?: string;
}

const KEY = "codexAccountProfiles.accounts";

const writes = new WeakMap<vscode.Memento, Promise<unknown>>();

export class AccountStore {

  constructor(private readonly state: vscode.Memento) {}

  serialize<T>(action: () => Promise<T>): Promise<T> {
    const next = (writes.get(this.state) ?? Promise.resolve()).then(action);
    writes.set(this.state, next.catch(() => undefined));
    return next;
  }

  private mutate(change: (accounts: AccountProfile[]) => AccountProfile[]): Promise<void> {
    return this.serialize(async () => {
      const accounts = this.all();
      const updated = change(accounts);
      if (updated !== accounts) await this.state.update(KEY, updated);
    });
  }

  all(): AccountProfile[] {
    return this.state.get<AccountProfile[]>(KEY, []);
  }

  restoreIfEmpty(accounts: AccountProfile[]): Promise<void> {
    return this.mutate(current => current.length ? current : accounts);
  }

  addProfile(profile: Omit<AccountProfile, "priority">): Promise<AccountProfile> {
    return this.serialize(async () => {
      const accounts = this.all();
      const existing = accounts.find(account => account.id === profile.id);
      if (existing) return existing;
      const account = { ...profile, priority: accounts.length };
      await this.state.update(KEY, [...accounts, account]);
      return account;
    });
  }

  async markLimited(id: string): Promise<void> {
    await this.mutate(accounts => accounts.map((account) =>
      account.id === id ? { ...account, lastLimitedAt: Date.now() } : account,
    ));
  }

  async update(id: string, changes: Partial<AccountProfile>): Promise<void> {
    await this.mutate(accounts => accounts.map((account) =>
      account.id === id ? { ...account, ...changes } : account,
    ));
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.update(id, { enabled });
  }

  async move(id: string, direction: -1 | 1): Promise<void> {
    await this.mutate(current => {
      const accounts = [...current].sort((a, b) => a.priority - b.priority);
      const index = accounts.findIndex((account) => account.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= accounts.length) return current;
      [accounts[index], accounts[target]] = [accounts[target], accounts[index]];
      return accounts.map((account, priority) => ({ ...account, priority }));
    });
  }

  async remove(id: string): Promise<void> {
    await this.mutate(accounts => accounts.filter((account) => account.id !== id));
  }
}
