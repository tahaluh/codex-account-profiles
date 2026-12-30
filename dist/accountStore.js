"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AccountStore = void 0;
const KEY = "codexAccountProfiles.accounts";
const writes = new WeakMap();
class AccountStore {
    state;
    constructor(state) {
        this.state = state;
    }
    serialize(action) {
        const next = (writes.get(this.state) ?? Promise.resolve()).then(action);
        writes.set(this.state, next.catch(() => undefined));
        return next;
    }
    mutate(change) {
        return this.serialize(async () => {
            const accounts = this.all();
            const updated = change(accounts);
            if (updated !== accounts)
                await this.state.update(KEY, updated);
        });
    }
    all() {
        return this.state.get(KEY, []);
    }
    restoreIfEmpty(accounts) {
        return this.mutate(current => current.length ? current : accounts);
    }
    addProfile(profile) {
        return this.serialize(async () => {
            const accounts = this.all();
            const existing = accounts.find(account => account.id === profile.id);
            if (existing)
                return existing;
            const account = { ...profile, priority: accounts.length };
            await this.state.update(KEY, [...accounts, account]);
            return account;
        });
    }
    async markLimited(id) {
        await this.mutate(accounts => accounts.map((account) => account.id === id ? { ...account, lastLimitedAt: Date.now() } : account));
    }
    async update(id, changes) {
        await this.mutate(accounts => accounts.map((account) => account.id === id ? { ...account, ...changes } : account));
    }
    async setEnabled(id, enabled) {
        await this.update(id, { enabled });
    }
    async move(id, direction) {
        await this.mutate(current => {
            const accounts = [...current].sort((a, b) => a.priority - b.priority);
            const index = accounts.findIndex((account) => account.id === id);
            const target = index + direction;
            if (index < 0 || target < 0 || target >= accounts.length)
                return current;
            [accounts[index], accounts[target]] = [accounts[target], accounts[index]];
            return accounts.map((account, priority) => ({ ...account, priority }));
        });
    }
    async remove(id) {
        await this.mutate(accounts => accounts.filter((account) => account.id !== id));
    }
}
exports.AccountStore = AccountStore;
//# sourceMappingURL=accountStore.js.map