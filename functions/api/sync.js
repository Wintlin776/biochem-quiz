import { createSyncHandler } from "../_lib/sync.js";

export { onRequestOptions } from "../_lib/sync.js";

export const onRequestGet = createSyncHandler({ course: "biochem", namespace: "sync", migrateLegacyKv: true });
export const onRequestPut = onRequestGet;
