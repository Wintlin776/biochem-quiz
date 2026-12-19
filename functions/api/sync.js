// Cloudflare Pages Function: /api/sync
// Multi-device progress sync backed by Workers KV (binding: SYNC_KV)

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const MIN_KEY_LEN = 6;
const MAX_KEY_LEN = 128;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Sync-Key",
    },
  });
}

function logError(event, err) {
  console.error(JSON.stringify({
    level: "error",
    event,
    message: err && err.message ? String(err.message) : String(err),
    ts: new Date().toISOString(),
  }));
}

async function resolveStorageKey(request) {
  const raw = request.headers.get("X-Sync-Key");
  if (!raw) {
    return { error: "缺少同步口令请求头 X-Sync-Key" };
  }
  const trimmed = raw.trim();
  if (trimmed.length < MIN_KEY_LEN || trimmed.length > MAX_KEY_LEN) {
    return { error: `同步口令长度需在 ${MIN_KEY_LEN}～${MAX_KEY_LEN} 个字符之间` };
  }
  const encoded = new TextEncoder().encode(trimmed);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const hex = Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
  return { kvKey: `sync:v1:${hex}` };
}

function tsOf(obj) {
  if (!obj || typeof obj !== "object") return 0;
  return Number(obj.updatedAt || obj.lastReviewedAt || 0) || 0;
}

function normalizeMemory(raw) {
  const now = Date.now();
  const base = raw && typeof raw === "object" ? raw : {};
  const records = base.records && typeof base.records === "object" && !Array.isArray(base.records)
    ? base.records
    : {};
  const prefs = base.prefs && typeof base.prefs === "object" && !Array.isArray(base.prefs)
    ? base.prefs
    : {};
  const lastSession = base.lastSession && typeof base.lastSession === "object" && !Array.isArray(base.lastSession)
    ? base.lastSession
    : {};
  const examHistory = Array.isArray(base.examHistory) ? base.examHistory.slice(0, 20) : [];
  return {
    version: 1,
    updatedAt: Number(base.updatedAt) || now,
    prefsUpdatedAt: Number(base.prefsUpdatedAt) || 0,
    sessionUpdatedAt: Number(base.sessionUpdatedAt) || 0,
    records,
    prefs,
    lastSession,
    examHistory,
  };
}

function mergeRecord(a, b) {
  if (!a) return b;
  if (!b) return a;
  const ta = tsOf(a);
  const tb = tsOf(b);
  const newer = tb >= ta ? b : a;
  const older = tb >= ta ? a : b;
  const merged = Object.assign({}, older, newer);

  // Preserve non-empty note if only one side has one and timestamps don't show an explicit newer clear
  const newerNote = typeof newer.note === "string" ? newer.note : "";
  const olderNote = typeof older.note === "string" ? older.note : "";
  if (!newerNote.trim() && olderNote.trim() && (!newer.updatedAt || older.updatedAt === newer.updatedAt || tb === ta)) {
    merged.note = olderNote;
  }

  // Keep highest attempts / wrongCount defensively when merging concurrent offline edits
  merged.attempts = Math.max(Number(a.attempts) || 0, Number(b.attempts) || 0);
  merged.wrongCount = Math.max(Number(a.wrongCount) || 0, Number(b.wrongCount) || 0);
  merged.updatedAt = Math.max(ta, tb);
  return merged;
}

function mergeMemories(existingRaw, incomingRaw) {
  const existing = normalizeMemory(existingRaw);
  const incoming = normalizeMemory(incomingRaw);

  const mergedRecords = {};
  const allIds = new Set([...Object.keys(existing.records), ...Object.keys(incoming.records)]);
  for (const id of allIds) {
    mergedRecords[id] = mergeRecord(existing.records[id], incoming.records[id]);
  }

  // Deduplicate examHistory by date timestamp, newest first
  const examMap = new Map();
  for (const item of [...existing.examHistory, ...incoming.examHistory]) {
    if (item && typeof item === "object" && item.date) {
      examMap.set(item.date, item);
    }
  }
  const mergedExams = Array.from(examMap.values())
    .sort((x, y) => (Number(y.date) || 0) - (Number(x.date) || 0))
    .slice(0, 20);

  const useIncomingPrefs = (incoming.prefsUpdatedAt || incoming.updatedAt) >= (existing.prefsUpdatedAt || existing.updatedAt);
  const useIncomingSession = (incoming.sessionUpdatedAt || incoming.updatedAt) >= (existing.sessionUpdatedAt || existing.updatedAt);

  return {
    version: 1,
    updatedAt: Math.max(Date.now(), existing.updatedAt, incoming.updatedAt),
    prefsUpdatedAt: Math.max(existing.prefsUpdatedAt, incoming.prefsUpdatedAt),
    sessionUpdatedAt: Math.max(existing.sessionUpdatedAt, incoming.sessionUpdatedAt),
    records: mergedRecords,
    prefs: useIncomingPrefs ? incoming.prefs : existing.prefs,
    lastSession: useIncomingSession ? incoming.lastSession : existing.lastSession,
    examHistory: mergedExams,
  };
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Sync-Key",
    },
  });
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env || !env.SYNC_KV) {
      return jsonResponse({ error: "云端同步存储（SYNC_KV）尚未绑定" }, 503);
    }
    const { kvKey, error } = await resolveStorageKey(request);
    if (error) return jsonResponse({ error }, 400);

    const raw = await env.SYNC_KV.get(kvKey, "text");
    if (!raw) {
      return jsonResponse({ exists: false, updatedAt: 0, data: null }, 200);
    }
    const parsed = JSON.parse(raw);
    return jsonResponse({
      exists: true,
      updatedAt: Number(parsed.updatedAt) || 0,
      data: parsed,
    }, 200);
  } catch (err) {
    logError("sync_get_failed", err);
    return jsonResponse({ error: "读取云端进度失败，请稍后重试" }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    if (!env || !env.SYNC_KV) {
      return jsonResponse({ error: "云端同步存储（SYNC_KV）尚未绑定" }, 503);
    }
    const { kvKey, error } = await resolveStorageKey(request);
    if (error) return jsonResponse({ error }, 400);

    const text = await request.text();
    if (!text) {
      return jsonResponse({ error: "请求体为空" }, 400);
    }
    const byteLen = new TextEncoder().encode(text).byteLength;
    if (byteLen > MAX_BODY_BYTES) {
      return jsonResponse({ error: "同步数据超出 2 MB 上限" }, 413);
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return jsonResponse({ error: "JSON 格式无效" }, 400);
    }

    const incomingRaw = payload && payload.data && typeof payload.data === "object" ? payload.data : payload;
    if (!incomingRaw || typeof incomingRaw !== "object" || typeof incomingRaw.records !== "object" || Array.isArray(incomingRaw.records)) {
      return jsonResponse({ error: "缺少有效的 records 字段" }, 400);
    }

    const url = new URL(request.url);
    const force = url.searchParams.get("force") === "1";

    let finalData;
    if (force) {
      finalData = normalizeMemory(incomingRaw);
      finalData.updatedAt = Date.now();
    } else {
      const existingRaw = await env.SYNC_KV.get(kvKey, "text");
      if (existingRaw) {
        try {
          const existing = JSON.parse(existingRaw);
          finalData = mergeMemories(existing, incomingRaw);
        } catch {
          finalData = normalizeMemory(incomingRaw);
          finalData.updatedAt = Date.now();
        }
      } else {
        finalData = normalizeMemory(incomingRaw);
        finalData.updatedAt = Date.now();
      }
    }

    await env.SYNC_KV.put(kvKey, JSON.stringify(finalData));
    return jsonResponse({
      ok: true,
      updatedAt: finalData.updatedAt,
      data: finalData,
    }, 200);
  } catch (err) {
    logError("sync_put_failed", err);
    return jsonResponse({ error: "保存云端进度失败，请稍后重试" }, 500);
  }
}
