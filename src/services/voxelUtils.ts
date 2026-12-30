// ============================================================================
// Shared Low-Level Voxel Utilities & Browser-Limitation Mitigations
// Single source of truth: eliminates duplication across engine & UI modules.
// ============================================================================

export function popcount32(v: number): number {
  let x = v >>> 0;
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function bitsForCount(count: number): number {
  if (count <= 1) return 0;
  if (count <= 2) return 1;
  if (count <= 4) return 2;
  if (count <= 16) return 4;
  return 8;
}

export function voxelIndex(x: number, y: number, z: number, size: number): number {
  return (y * size + z) * size + x;
}

export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Mitigates browser performance.now() timer quantization (Spectre 0.1 ms rounding)
 * by adaptively scaling iterations until elapsed >= minElapsedMs (default 4 ms).
 */
export function measureAdaptiveBatch(
  fn: () => void,
  minElapsedMs = 4,
  maxIters = 128,
): { perIterMs: number; iters: number } {
  // Single warm-up
  fn();

  let iters = 1;
  while (iters <= maxIters) {
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      fn();
    }
    const elapsed = performance.now() - t0;
    if (elapsed >= minElapsedMs || iters === maxIters) {
      return { perIterMs: Math.max(0.001, elapsed / iters), iters };
    }
    iters = Math.min(maxIters, iters * 2);
  }
  return { perIterMs: 0.001, iters: 1 };
}

export type WorkerOffloadResult = {
  executedInWorker: boolean;
  transferAndComputeMs: number;
  workerComputeMs: number;
  activeBricks: number;
  solidVoxels: number;
  rleRuns: number;
  zeroCopyTransferBytes: number;
};

const VOXEL_WORKER_SOURCE = `
self.onmessage = function(e) {
  const t0 = performance.now();
  const data = new Uint8Array(e.data.buffer);
  const size = e.data.size;
  const n = data.length;
  let solidVoxels = 0;
  let rleRuns = n > 0 ? 1 : 0;
  let prev = n > 0 ? data[0] : 0;

  for (let i = 0; i < n; i++) {
    const v = data[i];
    if (v !== 0) solidVoxels++;
    if (v !== prev) {
      rleRuns++;
      prev = v;
    }
  }

  const brickDim = Math.ceil(size / 4);
  const brickFlags = new Uint8Array(brickDim * brickDim * brickDim);
  let activeBricks = 0;
  for (let y = 0; y < size; y++) {
    const by = (y >>> 2) * brickDim * brickDim;
    for (let z = 0; z < size; z++) {
      const bz = by + (z >>> 2) * brickDim;
      const rowOff = (y * size + z) * size;
      for (let x = 0; x < size; x++) {
        if (data[rowOff + x] !== 0) {
          const bIdx = bz + (x >>> 2);
          if (brickFlags[bIdx] === 0) {
            brickFlags[bIdx] = 1;
            activeBricks++;
          }
        }
      }
    }
  }

  const workerComputeMs = Math.max(0.01, performance.now() - t0);
  self.postMessage({ solidVoxels, rleRuns, activeBricks, workerComputeMs, buffer: data.buffer }, [data.buffer]);
};
`;

/**
 * Mitigates main-thread blocking by offloading voxel volume analysis to an
 * inline-Blob Web Worker using zero-copy Transferable ArrayBuffers.
 * Automatically cleans up Blob URL & Worker, with graceful main-thread fallback.
 */
export async function runOffThreadWorkerAnalysis(
  data: Uint8Array,
  size: number,
): Promise<WorkerOffloadResult> {
  const tStart = performance.now();
  const copy = new Uint8Array(data); // transferable copy so caller keeps original

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    let blobUrl: string | null = null;
    let worker: Worker | null = null;
    try {
      const blob = new Blob([VOXEL_WORKER_SOURCE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);

      const res = await new Promise<{
        solidVoxels: number;
        rleRuns: number;
        activeBricks: number;
        workerComputeMs: number;
      }>((resolve, reject) => {
        if (!worker) {
          reject(new Error('Worker unavailable'));
          return;
        }
        const timer = setTimeout(() => reject(new Error('Worker timeout')), 4000);
        worker.onmessage = (ev) => {
          clearTimeout(timer);
          resolve(ev.data);
        };
        worker.onerror = (err) => {
          clearTimeout(timer);
          reject(err);
        };
        worker.postMessage({ buffer: copy.buffer, size }, [copy.buffer]);
      });

      return {
        executedInWorker: true,
        transferAndComputeMs: Math.max(0.05, performance.now() - tStart),
        workerComputeMs: res.workerComputeMs,
        activeBricks: res.activeBricks,
        solidVoxels: res.solidVoxels,
        rleRuns: res.rleRuns,
        zeroCopyTransferBytes: data.byteLength,
      };
    } catch {
      // Fallback below
    } finally {
      if (worker) worker.terminate();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
  }

  // Graceful main-thread fallback if Worker is restricted
  const tFallback = performance.now();
  let solidVoxels = 0;
  let rleRuns = data.length > 0 ? 1 : 0;
  let prev = data.length > 0 ? data[0] : 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v !== 0) solidVoxels++;
    if (v !== prev) {
      rleRuns++;
      prev = v;
    }
  }
  const brickDim = Math.ceil(size / 4);
  const brickFlags = new Uint8Array(brickDim * brickDim * brickDim);
  let activeBricks = 0;
  for (let y = 0; y < size; y++) {
    const by = (y >>> 2) * brickDim * brickDim;
    for (let z = 0; z < size; z++) {
      const bz = by + (z >>> 2) * brickDim;
      const rowOff = (y * size + z) * size;
      for (let x = 0; x < size; x++) {
        if (data[rowOff + x] !== 0) {
          const bIdx = bz + (x >>> 2);
          if (brickFlags[bIdx] === 0) {
            brickFlags[bIdx] = 1;
            activeBricks++;
          }
        }
      }
    }
  }
  const computeMs = Math.max(0.05, performance.now() - tFallback);
  return {
    executedInWorker: false,
    transferAndComputeMs: Math.max(0.05, performance.now() - tStart),
    workerComputeMs: computeMs,
    activeBricks,
    solidVoxels,
    rleRuns,
    zeroCopyTransferBytes: 0,
  };
}
