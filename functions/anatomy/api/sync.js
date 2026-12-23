import { createSyncHandler } from "../../_lib/sync.js";

export { onRequestOptions } from "../../_lib/sync.js";

export const onRequestGet = createSyncHandler({ course: "anatomy" });
export const onRequestPut = onRequestGet;
