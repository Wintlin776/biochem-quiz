import { createSyncHandler } from "../../_lib/sync.js";

export { onRequestOptions } from "../../_lib/sync.js";

export const onRequestGet = createSyncHandler({ course: "immunology" });
export const onRequestPut = onRequestGet;
