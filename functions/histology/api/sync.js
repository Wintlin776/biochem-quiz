import { createSyncHandler } from "../../_lib/sync.js";

export { onRequestOptions } from "../../_lib/sync.js";

export const onRequestGet = createSyncHandler({ course: "histology" });
export const onRequestPut = onRequestGet;
