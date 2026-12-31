#!/usr/bin/env node
/**
 * Before-and-after payload & V8 parse benchmark comparing monolithic
 * vocab/data/vocab.js against vocab/data/manifest.json and per-subject shards.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import vm from "node:vm";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import { DEFAULT_MANIFEST_PATH, DEFAULT_OUTPUT_PATH, DEFAULT_SHARDS_DIR } from "./sync-vocab.mjs";

const RUNS = 20;

function measureCompression(buf) {
  const raw = buf.length;
  const gzip = gzipSync(buf, { level: 9 }).length;
  const brotli = brotliCompressSync(buf, {
    params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
  }).length;
  return { raw, gzip, brotli };
}

function measureParse(fn, runs = RUNS) {
  const times = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  const cold = times[0];
  const sorted = times.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return { cold, median, mean, p95 };
}

function fmtKiB(bytes) {
  return `${(bytes / 1024).toFixed(2)} KiB`;
}

function pctReduction(before, after) {
  return `${((1 - after / before) * 100).toFixed(2)}%`;
}

const bundleBuf = readFileSync(DEFAULT_OUTPUT_PATH);
const bundleText = bundleBuf.toString("utf8");
const bundleSizes = measureCompression(bundleBuf);
const bundleParse = measureParse(() => {
  const ctx = { window: {} };
  vm.runInNewContext(bundleText, ctx);
});

const manifestBuf = readFileSync(DEFAULT_MANIFEST_PATH);
const manifestText = manifestBuf.toString("utf8");
const manifestSizes = measureCompression(manifestBuf);
const manifestParse = measureParse(() => JSON.parse(manifestText));
const manifest = JSON.parse(manifestText);

console.log("=== Vocab Payload & V8 Parse Benchmark ===");
console.log(
  `Baseline vocab/data/vocab.js: raw=${bundleSizes.raw.toLocaleString()} B (${fmtKiB(bundleSizes.raw)}), ` +
    `gzip-9=${bundleSizes.gzip.toLocaleString()} B (${fmtKiB(bundleSizes.gzip)}), ` +
    `brotli-11=${bundleSizes.brotli.toLocaleString()} B (${fmtKiB(bundleSizes.brotli)}) | ` +
    `parse cold=${bundleParse.cold.toFixed(2)}ms median=${bundleParse.median.toFixed(2)}ms p95=${bundleParse.p95.toFixed(2)}ms`,
);
console.log(
  `Overview vocab/data/manifest.json: raw=${manifestSizes.raw.toLocaleString()} B (${fmtKiB(manifestSizes.raw)}), ` +
    `gzip-9=${manifestSizes.gzip.toLocaleString()} B (${fmtKiB(manifestSizes.gzip)}), ` +
    `brotli-11=${manifestSizes.brotli.toLocaleString()} B (${fmtKiB(manifestSizes.brotli)}) | ` +
    `parse cold=${manifestParse.cold.toFixed(2)}ms median=${manifestParse.median.toFixed(2)}ms p95=${manifestParse.p95.toFixed(2)}ms`,
);
console.log(
  `Overview reduction vs baseline: raw=-${pctReduction(bundleSizes.raw, manifestSizes.raw)}, ` +
    `gzip-9=-${pctReduction(bundleSizes.gzip, manifestSizes.gzip)}, ` +
    `brotli-11=-${pctReduction(bundleSizes.brotli, manifestSizes.brotli)}`,
);
console.log("");
console.log("Per-subject deep-link (manifest.json + 1 shard):");

for (const subj of Object.keys(manifest.subjects)) {
  const shardPath = path.join(DEFAULT_SHARDS_DIR, `${subj}.json`);
  const shardBuf = readFileSync(shardPath);
  const shardText = shardBuf.toString("utf8");
  const shardSizes = measureCompression(shardBuf);
  const shardParse = measureParse(() => JSON.parse(shardText));
  const totalRaw = manifestSizes.raw + shardSizes.raw;
  const totalGzip = manifestSizes.gzip + shardSizes.gzip;
  const totalBrotli = manifestSizes.brotli + shardSizes.brotli;
  console.log(
    `  ${subj.padEnd(16)} (${String(manifest.countsBySubject[subj]).padStart(3)} entries): ` +
      `shard=${fmtKiB(shardSizes.raw)} | total=${fmtKiB(totalRaw)} (-${pctReduction(bundleSizes.raw, totalRaw)} raw), ` +
      `gzip-9=${fmtKiB(totalGzip)} (-${pctReduction(bundleSizes.gzip, totalGzip)}), ` +
      `brotli-11=${fmtKiB(totalBrotli)} (-${pctReduction(bundleSizes.brotli, totalBrotli)}) | ` +
      `parse cold=${shardParse.cold.toFixed(2)}ms median=${shardParse.median.toFixed(2)}ms`,
  );
}
