// Cloudflare Pages Function: /api/site-status
// Public read-only endpoint returning open/maintenance status for all courses.

import {
  checkAllowedOrigin,
  createOptionsHandler,
  jsonWithSecurity,
  logError,
} from "../_lib/accounts.js";
import { getAllCourseSiteStatuses } from "../_lib/site-status.js";

const METHODS = "GET, OPTIONS";

export const onRequestOptions = createOptionsHandler(METHODS);

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const originError = checkAllowedOrigin(request, METHODS);
    if (originError) return originError;

    const courses = await getAllCourseSiteStatuses(env?.SYNC_DB || null);
    return jsonWithSecurity({ ok: true, courses }, 200, request, METHODS);
  } catch (err) {
    logError("site_status_get_failed", err);
    return jsonWithSecurity(
      { error: "读取站点状态失败，请稍后重试" },
      500,
      request,
      METHODS
    );
  }
}
