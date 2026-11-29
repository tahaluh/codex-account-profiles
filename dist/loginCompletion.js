"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loginCompletion = loginCompletion;
function loginCompletion(actions) {
    const controller = new AbortController();
    const { signal } = controller;
    let inFlight;
    let terminalFinished;
    let settled = false;
    let verificationError;
    async function settle(identity, error) {
        if (settled)
            return;
        settled = true;
        actions.stopWatching();
        if (identity !== undefined && !signal.aborted) {
            try {
                await actions.finalize(identity, signal);
                return;
            }
            catch (failure) {
                error = failure;
            }
        }
        await actions.discard(error);
    }
    function check() {
        if (settled || signal.aborted)
            return Promise.resolve(true);
        inFlight ??= Promise.resolve().then(async () => {
            let identity;
            try {
                identity = await actions.verify(signal);
            }
            catch (error) {
                verificationError = error;
            }
            if (identity === undefined || signal.aborted)
                return false;
            await settle(identity);
            return true;
        }).finally(() => { inFlight = undefined; });
        return inFlight;
    }
    return {
        poll: () => terminalFinished ? terminalFinished : check().then(() => undefined),
        close: () => terminalFinished ??= (async () => {
            const checking = inFlight;
            // The in-progress check may have read credentials before login completed.
            if (checking && await checking)
                return;
            if (!await check())
                await settle(undefined, verificationError);
        })(),
        cancel: async () => {
            controller.abort();
            try {
                await inFlight;
            }
            finally {
                await settle();
            }
        },
    };
}
//# sourceMappingURL=loginCompletion.js.map