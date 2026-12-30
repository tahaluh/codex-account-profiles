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
exports.writeJsonAtomic = writeJsonAtomic;
exports.writeFileAtomic = writeFileAtomic;
const path = __importStar(require("node:path"));
const node_fs_1 = require("node:fs");
async function writeJsonAtomic(filePath, value, mode = 0o600) {
    await writeFileAtomic(filePath, JSON.stringify(value, null, 2), mode);
}
async function writeFileAtomic(filePath, content, mode = 0o600) {
    await node_fs_1.promises.mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
    const temporaryFile = await node_fs_1.promises.open(tempPath, "wx", mode);
    try {
        try {
            await temporaryFile.writeFile(content);
        }
        finally {
            await temporaryFile.close();
        }
        await node_fs_1.promises.rename(tempPath, filePath);
        await node_fs_1.promises.chmod(filePath, mode).catch(() => undefined);
    }
    catch (error) {
        await node_fs_1.promises.unlink(tempPath).catch(() => undefined);
        throw error;
    }
}
//# sourceMappingURL=fsUtils.js.map