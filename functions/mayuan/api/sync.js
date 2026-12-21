import { createSyncHandler } from "../../_lib/sync.js";

export { onRequestOptions } from "../../_lib/sync.js";

export const onRequestGet = createSyncHandler({ course: "mayuan" });
export const onRequestPut = onRequestGet;
