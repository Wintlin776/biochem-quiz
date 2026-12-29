export function makeTrackedStream(chunkCount, prefix, suffix, chunkSize = 65536) {
  const enc = new TextEncoder();
  const prefixBytes = enc.encode(prefix);
  const padChunk = new Uint8Array(chunkSize).fill(97);
  const suffixBytes = enc.encode(suffix);
  const stats = { bytesRead: 0, chunksRead: 0, cancelled: false };
  let stage = -1;
  const stream = new ReadableStream({
    pull(controller) {
      if (stage === -1) {
        stage = 0;
        stats.bytesRead += prefixBytes.byteLength;
        stats.chunksRead += 1;
        controller.enqueue(prefixBytes);
        return;
      }
      if (stage < chunkCount) {
        stage += 1;
        stats.bytesRead += padChunk.byteLength;
        stats.chunksRead += 1;
        controller.enqueue(padChunk);
        return;
      }
      if (stage === chunkCount) {
        stage += 1;
        stats.bytesRead += suffixBytes.byteLength;
        stats.chunksRead += 1;
        controller.enqueue(suffixBytes);
        return;
      }
      controller.close();
    },
    cancel() {
      stats.cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { stream, stats };
}
