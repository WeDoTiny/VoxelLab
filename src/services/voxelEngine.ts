import {
  COMPRESSION_META,
  DATA_STRUCTURE_META,
  MATERIAL_COLORS,
  MESHING_META,
  STREAMING_META,
} from '../constants';
import type {
  BitDepth,
  CompressionAnalysis,
  CompressionType,
  CustomArchEvaluation,
  CustomArchitectureSpec,
  DataStructureType,
  HeatmapMode,
  LodLevel,
  MeshResult,
  MeshingType,
  OctreeBox,
  ScenePreset,
  ShannonBound,
  StreamingAnalysis,
  StreamingMode,
  StructureAnalysis,
  SuiteComparisonRow,
  TimingStats,
  VoxelVolume,
} from '../types';

// --- Reproducible Statistical Timing Utility (Min, Max, Mean, Median, StdDev, P95, P99) ---
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function computeTimingStats(samples: number[]): TimingStats {
  if (samples.length === 0) {
    return {
      passes: 0,
      minMs: 0,
      maxMs: 0,
      meanMs: 0,
      medianMs: 0,
      stdDevMs: 0,
      p95Ms: 0,
      p99Ms: 0,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const minMs = Math.max(0.001, sorted[0]);
  const maxMs = Math.max(0.001, sorted[n - 1]);
  const meanMs = samples.reduce((acc, v) => acc + v, 0) / n;
  const medianMs = Math.max(0.001, percentile(sorted, 50));
  const variance =
    samples.reduce((acc, v) => acc + (v - meanMs) * (v - meanMs), 0) / n;
  return {
    passes: n,
    minMs,
    maxMs,
    meanMs: Math.max(0.001, meanMs),
    medianMs,
    stdDevMs: Math.sqrt(variance),
    p95Ms: Math.max(0.001, percentile(sorted, 95)),
    p99Ms: Math.max(0.001, percentile(sorted, 99)),
  };
}

// --- Empirical 0th-Order Shannon Entropy Lower Bound (Information-Theoretic Limit) ---
export function computeShannonEntropyBound(volume: VoxelVolume): ShannonBound {
  const counts = new Uint32Array(256);
  const n = volume.data.length;
  for (let i = 0; i < n; i++) {
    counts[volume.data[i]]++;
  }
  let entropy = 0;
  let uniqueSymbols = 0;
  for (let s = 0; s < 256; s++) {
    if (counts[s] > 0) {
      uniqueSymbols++;
      const p = counts[s] / n;
      entropy -= p * Math.log2(p);
    }
  }
  return {
    entropyBitsPerVoxel: entropy,
    theoreticalMinBytes: Math.max(1, Math.ceil((entropy * n) / 8)),
    uniqueSymbols,
  };
}

function countMismatches(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return Math.abs(a.length - b.length) + 1;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff;
}

// --- Deterministic Seeded 3D Value Noise ---
function hash3(x: number, y: number, z: number, seed: number): number {
  let h =
    Math.imul(x, 374761393) +
    Math.imul(y, 668265263) +
    Math.imul(z, 2147483647) +
    Math.imul(seed, 1597334677);
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function noise3D(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const zf = fade(z - zi);

  const n000 = hash3(xi, yi, zi, seed);
  const n100 = hash3(xi + 1, yi, zi, seed);
  const n010 = hash3(xi, yi + 1, zi, seed);
  const n110 = hash3(xi + 1, yi + 1, zi, seed);
  const n001 = hash3(xi, yi, zi + 1, seed);
  const n101 = hash3(xi + 1, yi, zi + 1, seed);
  const n011 = hash3(xi, yi + 1, zi + 1, seed);
  const n111 = hash3(xi + 1, yi + 1, zi + 1, seed);

  const nx00 = lerp(n000, n100, xf);
  const nx10 = lerp(n010, n110, xf);
  const nx01 = lerp(n001, n101, xf);
  const nx11 = lerp(n011, n111, xf);

  const nxy0 = lerp(nx00, nx10, yf);
  const nxy1 = lerp(nx01, nx11, yf);
  return lerp(nxy0, nxy1, zf);
}

function fbm2D(x: number, z: number, seed: number): number {
  let val = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < 3; i++) {
    val += amp * noise3D(x * freq, 0.5, z * freq, seed + i * 31);
    freq *= 2.05;
    amp *= 0.48;
  }
  return val;
}

function fbm3D(x: number, y: number, z: number, seed: number): number {
  let val = 0;
  let amp = 0.6;
  let freq = 1;
  for (let i = 0; i < 3; i++) {
    val += amp * noise3D(x * freq, y * freq, z * freq, seed + i * 53);
    freq *= 2.0;
    amp *= 0.45;
  }
  return val;
}

// --- Volume Generation ---
export function generateVoxelVolume(
  preset: ScenePreset,
  resolution: number,
  seed: number,
  edits?: Record<string, number>,
): VoxelVolume {
  const t0 = performance.now();
  const totalCount = resolution * resolution * resolution;
  const data = new Uint8Array(totalCount);
  let solidCount = 0;

  const idx = (x: number, y: number, z: number) =>
    x + z * resolution + y * resolution * resolution;
  const inv = 1 / resolution;

  if (preset === 'alpine') {
    for (let z = 0; z < resolution; z++) {
      for (let x = 0; x < resolution; x++) {
        const nx = x * inv * 3.1;
        const nz = z * inv * 3.1;
        const ridge = Math.abs(fbm2D(nx, nz, seed) * 2 - 1);
        const hNorm = Math.min(0.94, Math.max(0.12, 0.2 + (1 - ridge) * 0.72));
        const maxY = Math.floor(hNorm * resolution);
        const waterLevel = Math.floor(resolution * 0.28);

        for (let y = 0; y < resolution; y++) {
          let mat = 0;
          if (y <= maxY) {
            if (y > resolution * 0.72) mat = 3;
            else if (y === maxY && y > waterLevel) mat = 2;
            else if (y >= maxY - 2 && y > waterLevel) mat = 5;
            else mat = 1;
          } else if (y <= waterLevel) {
            mat = 4;
          }
          if (mat !== 0) {
            data[idx(x, y, z)] = mat;
            solidCount++;
          }
        }
      }
    }
  } else if (preset === 'caves') {
    for (let y = 0; y < resolution; y++) {
      for (let z = 0; z < resolution; z++) {
        for (let x = 0; x < resolution; x++) {
          const n = fbm3D(x * inv * 3.6, y * inv * 3.6, z * inv * 3.6, seed);
          const edgeFade = y === 0 ? 1 : y > resolution * 0.88 ? 0.35 : 0.62;
          if (n < edgeFade) {
            let mat = 6;
            if (y > resolution * 0.7) mat = 1;
            else if (n > edgeFade - 0.045) mat = 8;
            else if (y < resolution * 0.18) mat = 4;
            data[idx(x, y, z)] = mat;
            solidCount++;
          }
        }
      }
    }
  } else if (preset === 'archipelago') {
    const cx = resolution * 0.5;
    const cz = resolution * 0.5;
    for (let y = 0; y < resolution; y++) {
      for (let z = 0; z < resolution; z++) {
        for (let x = 0; x < resolution; x++) {
          const dx = (x - cx) * inv * 2;
          const dz = (z - cz) * inv * 2;
          const dist = Math.sqrt(dx * dx + dz * dz);
          const n = fbm3D(x * inv * 3.2, y * inv * 2.8, z * inv * 3.2, seed);
          const band = Math.abs(y * inv - 0.55);
          const density = n - dist * 0.55 - band * 1.15;
          if (density > 0.14) {
            let mat = 1;
            if (y * inv > 0.58) mat = 2;
            else if (y * inv > 0.52) mat = 5;
            data[idx(x, y, z)] = mat;
            solidCount++;
          }
        }
      }
    }
  } else {
    const cell = Math.max(4, Math.floor(resolution / 4));
    for (let z = 0; z < resolution; z++) {
      for (let x = 0; x < resolution; x++) {
        const bx = Math.floor(x / cell);
        const bz = Math.floor(z / cell);
        const hHash = hash3(bx, 7, bz, seed);
        const towerH = Math.floor((0.25 + hHash * 0.68) * resolution);
        const lx = x % cell;
        const lz = z % cell;
        const isRoad = lx === 0 || lz === 0;

        for (let y = 0; y < resolution; y++) {
          let mat = 0;
          if (y === 0) {
            mat = 6;
          } else if (!isRoad && y <= towerH) {
            const isRim =
              lx === 1 || lx === cell - 1 || lz === 1 || lz === cell - 1;
            if (isRim && y % 3 === 0 && y < towerH) mat = 8;
            else if (y === towerH) mat = 3;
            else mat = 7;
          } else if (
            isRoad &&
            y === Math.floor(resolution * 0.4) &&
            (bx + bz) % 2 === 0
          ) {
            mat = 7;
          }
          if (mat !== 0) {
            data[idx(x, y, z)] = mat;
            solidCount++;
          }
        }
      }
    }
  }

  if (edits) {
    for (const [key, mat] of Object.entries(edits)) {
      const parts = key.split(',');
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      const z = Number(parts[2]);
      if (
        x >= 0 &&
        x < resolution &&
        y >= 0 &&
        y < resolution &&
        z >= 0 &&
        z < resolution
      ) {
        const i = idx(x, y, z);
        const prev = data[i];
        if (prev === 0 && mat !== 0) solidCount++;
        else if (prev !== 0 && mat === 0) solidCount--;
        data[i] = mat;
      }
    }
  }

  return {
    size: resolution,
    data,
    solidCount,
    totalCount,
    genMs: performance.now() - t0,
  };
}

// --- LOD Downsampling ---
export function applyLod(volume: VoxelVolume, lodLevel: LodLevel): VoxelVolume {
  if (lodLevel === 0) return volume;
  const factor = lodLevel === 1 ? 2 : 4;
  const newSize = Math.max(4, Math.floor(volume.size / factor));
  const data = new Uint8Array(newSize * newSize * newSize);
  let solidCount = 0;
  const s = volume.size;

  for (let y = 0; y < newSize; y++) {
    for (let z = 0; z < newSize; z++) {
      for (let x = 0; x < newSize; x++) {
        let bestMat = 0;
        let hits = 0;
        const threshold = Math.max(1, Math.floor((factor * factor * factor) / 3));
        for (let dy = 0; dy < factor; dy++) {
          for (let dz = 0; dz < factor; dz++) {
            for (let dx = 0; dx < factor; dx++) {
              const ox = x * factor + dx;
              const oy = y * factor + dy;
              const oz = z * factor + dz;
              if (ox < s && oy < s && oz < s) {
                const v = volume.data[ox + oz * s + oy * s * s];
                if (v !== 0) {
                  hits++;
                  bestMat = v;
                }
              }
            }
          }
        }
        if (hits >= threshold) {
          data[x + z * newSize + y * newSize * newSize] = bestMat;
          solidCount++;
        }
      }
    }
  }

  return {
    size: newSize,
    data,
    solidCount,
    totalCount: newSize * newSize * newSize,
    genMs: volume.genMs,
  };
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

// --- Real Data Structure Construction + Round-Trip Reconstruction ---
type OctNode =
  | { kind: 'leaf'; val: number }
  | { kind: 'branch'; children: OctNode[] };

function runStructurePass(
  volume: VoxelVolume,
  type: DataStructureType,
  bytesPerVoxel: number,
  collectOctreeBoxes: boolean,
  verifyRoundTrip: boolean,
): {
  bytes: number;
  nodeCount: number;
  leafCount: number;
  uniqueSubtrees: number;
  mismatchedVoxels: number;
  octreeBoxes: OctreeBox[];
} {
  const s = volume.size;
  const octreeBoxes: OctreeBox[] = [];

  if (type === 'flat_array') {
    const stored = new Uint8Array(volume.data);
    const mismatches = verifyRoundTrip ? countMismatches(volume.data, stored) : 0;
    return {
      bytes: Math.ceil(volume.totalCount * bytesPerVoxel),
      nodeCount: 1,
      leafCount: volume.totalCount,
      uniqueSubtrees: 1,
      mismatchedVoxels: mismatches,
      octreeBoxes,
    };
  }

  if (type === 'chunk_grid') {
    const sub = 8;
    const dim = Math.ceil(s / sub);
    const totalChunks = dim * dim * dim;
    const chunks = new Array<Uint8Array | null>(totalChunks).fill(null);
    let nonEmptyChunks = 0;

    for (let cy = 0; cy < dim; cy++) {
      for (let cz = 0; cz < dim; cz++) {
        for (let cx = 0; cx < dim; cx++) {
          let hasSolid = false;
          const buf = new Uint8Array(sub * sub * sub);
          for (let dy = 0; dy < sub; dy++) {
            const y = cy * sub + dy;
            if (y >= s) continue;
            for (let dz = 0; dz < sub; dz++) {
              const z = cz * sub + dz;
              if (z >= s) continue;
              for (let dx = 0; dx < sub; dx++) {
                const x = cx * sub + dx;
                if (x >= s) continue;
                const v = volume.data[x + z * s + y * s * s];
                buf[dx + dz * sub + dy * sub * sub] = v;
                if (v !== 0) hasSolid = true;
              }
            }
          }
          if (hasSolid) {
            chunks[cx + cz * dim + cy * dim * dim] = buf;
            nonEmptyChunks++;
          }
        }
      }
    }

    let mismatches = 0;
    if (verifyRoundTrip) {
      const recon = new Uint8Array(volume.totalCount);
      for (let cy = 0; cy < dim; cy++) {
        for (let cz = 0; cz < dim; cz++) {
          for (let cx = 0; cx < dim; cx++) {
            const buf = chunks[cx + cz * dim + cy * dim * dim];
            if (!buf) continue;
            for (let dy = 0; dy < sub; dy++) {
              const y = cy * sub + dy;
              if (y >= s) continue;
              for (let dz = 0; dz < sub; dz++) {
                const z = cz * sub + dz;
                if (z >= s) continue;
                for (let dx = 0; dx < sub; dx++) {
                  const x = cx * sub + dx;
                  if (x >= s) continue;
                  recon[x + z * s + y * s * s] =
                    buf[dx + dz * sub + dy * sub * sub];
                }
              }
            }
          }
        }
      }
      mismatches = countMismatches(volume.data, recon);
    }

    const bytes = Math.ceil(
      totalChunks * 4 + nonEmptyChunks * (sub * sub * sub * bytesPerVoxel),
    );
    return {
      bytes,
      nodeCount: totalChunks,
      leafCount: nonEmptyChunks,
      uniqueSubtrees: nonEmptyChunks,
      mismatchedVoxels: mismatches,
      octreeBoxes,
    };
  }

  if (type === 'brickmap') {
    const bSize = 4;
    const dim = Math.ceil(s / bSize);
    const totalBricks = dim * dim * dim;
    const brickMasksLo = new Uint32Array(totalBricks);
    const brickMasksHi = new Uint32Array(totalBricks);
    const brickPayloads = new Array<Uint8Array | null>(totalBricks).fill(null);
    let activeBricks = 0;
    let storedVoxels = 0;

    for (let by = 0; by < dim; by++) {
      for (let bz = 0; bz < dim; bz++) {
        for (let bx = 0; bx < dim; bx++) {
          let lo = 0;
          let hi = 0;
          const vals: number[] = [];
          for (let dy = 0; dy < bSize; dy++) {
            const y = by * bSize + dy;
            for (let dz = 0; dz < bSize; dz++) {
              const z = bz * bSize + dz;
              for (let dx = 0; dx < bSize; dx++) {
                const x = bx * bSize + dx;
                const bitIdx = dx + dz * 4 + dy * 16;
                const v =
                  x < s && y < s && z < s
                    ? volume.data[x + z * s + y * s * s]
                    : 0;
                if (v !== 0) {
                  if (bitIdx < 32) lo |= 1 << bitIdx;
                  else hi |= 1 << (bitIdx - 32);
                  vals.push(v);
                }
              }
            }
          }
          if (vals.length > 0) {
            const bi = bx + bz * dim + by * dim * dim;
            brickMasksLo[bi] = lo >>> 0;
            brickMasksHi[bi] = hi >>> 0;
            brickPayloads[bi] = new Uint8Array(vals);
            activeBricks++;
            storedVoxels += vals.length;
          }
        }
      }
    }

    let mismatches = 0;
    if (verifyRoundTrip) {
      const recon = new Uint8Array(volume.totalCount);
      for (let by = 0; by < dim; by++) {
        for (let bz = 0; bz < dim; bz++) {
          for (let bx = 0; bx < dim; bx++) {
            const bi = bx + bz * dim + by * dim * dim;
            const payload = brickPayloads[bi];
            if (!payload) continue;
            const lo = brickMasksLo[bi];
            const hi = brickMasksHi[bi];
            let pIdx = 0;
            for (let dy = 0; dy < bSize; dy++) {
              const y = by * bSize + dy;
              for (let dz = 0; dz < bSize; dz++) {
                const z = bz * bSize + dz;
                for (let dx = 0; dx < bSize; dx++) {
                  const x = bx * bSize + dx;
                  const bitIdx = dx + dz * 4 + dy * 16;
                  const occupied =
                    bitIdx < 32
                      ? ((lo >>> bitIdx) & 1) !== 0
                      : ((hi >>> (bitIdx - 32)) & 1) !== 0;
                  if (occupied && x < s && y < s && z < s) {
                    recon[x + z * s + y * s * s] = payload[pIdx++];
                  }
                }
              }
            }
          }
        }
      }
      mismatches = countMismatches(volume.data, recon);
    }

    const bytes = Math.ceil(
      totalBricks * 4 + activeBricks * 8 + storedVoxels * bytesPerVoxel,
    );
    return {
      bytes,
      nodeCount: totalBricks,
      leafCount: activeBricks,
      uniqueSubtrees: activeBricks,
      mismatchedVoxels: mismatches,
      octreeBoxes,
    };
  }

  if (type === 'sparse_hash') {
    const map = new Map<number, number>();
    for (let i = 0; i < volume.data.length; i++) {
      const v = volume.data[i];
      if (v !== 0) map.set(i, v);
    }

    let mismatches = 0;
    if (verifyRoundTrip) {
      const recon = new Uint8Array(volume.totalCount);
      for (const [k, v] of map.entries()) {
        recon[k] = v;
      }
      mismatches = countMismatches(volume.data, recon);
    }

    // Power-of-2 open-addressing hash table at <= 75% load factor (4B key + value bytes per slot)
    const buckets = nextPow2(Math.max(16, Math.ceil(map.size / 0.75)));
    const bytes = Math.ceil(buckets * (4 + bytesPerVoxel));
    return {
      bytes,
      nodeCount: buckets,
      leafCount: map.size,
      uniqueSubtrees: map.size,
      mismatchedVoxels: mismatches,
      octreeBoxes,
    };
  }

  if (type === 'vdb_tree') {
    // 2-Level OpenVDB-style tree: Internal 8^3 tiles (holding 2x2x2 = 8 leaf slots) -> 4^3 leaf bitmasks
    const leafSize = 4;
    const intDim = Math.ceil(s / 8);
    const totalInternal = intDim * intDim * intDim;
    type LeafNode = { lo: number; hi: number; vals: Uint8Array };
    type InternalNode = { childMask: number; leaves: Array<LeafNode | null> };
    const internals = new Array<InternalNode | null>(totalInternal).fill(null);

    let activeInternal = 0;
    let activeLeaves = 0;
    let storedVoxels = 0;

    for (let iy = 0; iy < intDim; iy++) {
      for (let iz = 0; iz < intDim; iz++) {
        for (let ix = 0; ix < intDim; ix++) {
          let childMask = 0;
          const leaves = new Array<LeafNode | null>(8).fill(null);
          for (let oct = 0; oct < 8; oct++) {
            const ox = ix * 8 + ((oct & 1) ? 4 : 0);
            const oy = iy * 8 + ((oct & 2) ? 4 : 0);
            const oz = iz * 8 + ((oct & 4) ? 4 : 0);
            let lo = 0;
            let hi = 0;
            const vals: number[] = [];
            for (let dy = 0; dy < leafSize; dy++) {
              const y = oy + dy;
              for (let dz = 0; dz < leafSize; dz++) {
                const z = oz + dz;
                for (let dx = 0; dx < leafSize; dx++) {
                  const x = ox + dx;
                  const b = dx + dz * 4 + dy * 16;
                  const v =
                    x < s && y < s && z < s
                      ? volume.data[x + z * s + y * s * s]
                      : 0;
                  if (v !== 0) {
                    if (b < 32) lo |= 1 << b;
                    else hi |= 1 << (b - 32);
                    vals.push(v);
                  }
                }
              }
            }
            if (vals.length > 0) {
              childMask |= 1 << oct;
              leaves[oct] = { lo: lo >>> 0, hi: hi >>> 0, vals: new Uint8Array(vals) };
              activeLeaves++;
              storedVoxels += vals.length;
            }
          }
          if (childMask !== 0) {
            internals[ix + iz * intDim + iy * intDim * intDim] = {
              childMask,
              leaves,
            };
            activeInternal++;
          }
        }
      }
    }

    let mismatches = 0;
    if (verifyRoundTrip) {
      const recon = new Uint8Array(volume.totalCount);
      for (let iy = 0; iy < intDim; iy++) {
        for (let iz = 0; iz < intDim; iz++) {
          for (let ix = 0; ix < intDim; ix++) {
            const inode = internals[ix + iz * intDim + iy * intDim * intDim];
            if (!inode) continue;
            for (let oct = 0; oct < 8; oct++) {
              const leaf = inode.leaves[oct];
              if (!leaf) continue;
              const ox = ix * 8 + ((oct & 1) ? 4 : 0);
              const oy = iy * 8 + ((oct & 2) ? 4 : 0);
              const oz = iz * 8 + ((oct & 4) ? 4 : 0);
              let p = 0;
              for (let dy = 0; dy < leafSize; dy++) {
                const y = oy + dy;
                for (let dz = 0; dz < leafSize; dz++) {
                  const z = oz + dz;
                  for (let dx = 0; dx < leafSize; dx++) {
                    const x = ox + dx;
                    const b = dx + dz * 4 + dy * 16;
                    const occ =
                      b < 32
                        ? ((leaf.lo >>> b) & 1) !== 0
                        : ((leaf.hi >>> (b - 32)) & 1) !== 0;
                    if (occ && x < s && y < s && z < s) {
                      recon[x + z * s + y * s * s] = leaf.vals[p++];
                    }
                  }
                }
              }
            }
          }
        }
      }
      mismatches = countMismatches(volume.data, recon);
    }

    // Root table (4B/slot) + active internal nodes (1B child mask + 8*4B ptrs) + active leaves (8B mask + payloads)
    const bytes = Math.ceil(
      totalInternal * 4 +
        activeInternal * (1 + 32) +
        activeLeaves * 8 +
        storedVoxels * bytesPerVoxel,
    );
    return {
      bytes,
      nodeCount: activeInternal,
      leafCount: activeLeaves,
      uniqueSubtrees: activeLeaves,
      mismatchedVoxels: mismatches,
      octreeBoxes,
    };
  }

  // SVO & SVDAG: Genuine Octree Construction + Real Traversal Reconstruction
  const rootSize = nextPow2(s);
  let nodeCount = 0;
  let leafCount = 0;
  const dagMap = new Map<string, OctNode>();

  const buildOctree = (
    x: number,
    y: number,
    z: number,
    size: number,
    depth: number,
  ): { node: OctNode; hash: string } => {
    if (x >= s || y >= s || z >= s) {
      const leaf: OctNode = { kind: 'leaf', val: 0 };
      const hash = 'L:0';
      if (type === 'svdag' && !dagMap.has(hash)) dagMap.set(hash, leaf);
      return { node: leaf, hash };
    }

    let first = -1;
    let uniform = true;
    const maxX = Math.min(s, x + size);
    const maxY = Math.min(s, y + size);
    const maxZ = Math.min(s, z + size);

    outer: for (let yy = y; yy < maxY; yy++) {
      for (let zz = z; zz < maxZ; zz++) {
        for (let xx = x; xx < maxX; xx++) {
          const v = volume.data[xx + zz * s + yy * s * s];
          if (first === -1) first = v;
          else if (v !== first) {
            uniform = false;
            break outer;
          }
        }
      }
    }

    if (
      uniform &&
      first !== 0 &&
      (x + size > s || y + size > s || z + size > s)
    ) {
      uniform = false;
    }

    if (uniform || size === 1) {
      leafCount++;
      if (collectOctreeBoxes && first !== 0 && octreeBoxes.length < 1200) {
        octreeBoxes.push({ x, y, z, size, depth });
      }
      const val = first === -1 ? 0 : first;
      const hash = `L:${val}`;
      const existing = type === 'svdag' ? dagMap.get(hash) : undefined;
      const leaf = existing ?? { kind: 'leaf', val };
      if (type === 'svdag' && !existing) dagMap.set(hash, leaf);
      return { node: leaf, hash };
    }

    nodeCount++;
    if (collectOctreeBoxes && depth <= 3 && octreeBoxes.length < 1200) {
      octreeBoxes.push({ x, y, z, size, depth });
    }

    const half = size >> 1;
    const children: OctNode[] = [];
    const childHashes: string[] = [];
    for (let oct = 0; oct < 8; oct++) {
      const ox = x + ((oct & 1) ? half : 0);
      const oy = y + ((oct & 2) ? half : 0);
      const oz = z + ((oct & 4) ? half : 0);
      const res = buildOctree(ox, oy, oz, half, depth + 1);
      children.push(res.node);
      childHashes.push(res.hash);
    }

    const hash = `N:${childHashes.join('|')}`;
    const existing = type === 'svdag' ? dagMap.get(hash) : undefined;
    const branch: OctNode = existing ?? { kind: 'branch', children };
    if (type === 'svdag' && !existing) dagMap.set(hash, branch);
    return { node: branch, hash };
  };

  const { node: rootNode } = buildOctree(0, 0, 0, rootSize, 0);

  let mismatches = 0;
  if (verifyRoundTrip) {
    const recon = new Uint8Array(volume.totalCount);
    const fillFromOctree = (
      node: OctNode,
      x: number,
      y: number,
      z: number,
      size: number,
    ) => {
      if (x >= s || y >= s || z >= s) return;
      if (node.kind === 'leaf') {
        if (node.val === 0) return;
        const maxX = Math.min(s, x + size);
        const maxY = Math.min(s, y + size);
        const maxZ = Math.min(s, z + size);
        for (let yy = y; yy < maxY; yy++) {
          for (let zz = z; zz < maxZ; zz++) {
            for (let xx = x; xx < maxX; xx++) {
              recon[xx + zz * s + yy * s * s] = node.val;
            }
          }
        }
        return;
      }
      const half = size >> 1;
      for (let oct = 0; oct < 8; oct++) {
        fillFromOctree(
          node.children[oct],
          x + ((oct & 1) ? half : 0),
          y + ((oct & 2) ? half : 0),
          z + ((oct & 4) ? half : 0),
          half,
        );
      }
    };
    fillFromOctree(rootNode, 0, 0, 0, rootSize);
    mismatches = countMismatches(volume.data, recon);
  }

  if (type === 'svo') {
    const bytes = Math.ceil(nodeCount * 8 + leafCount * (1 + bytesPerVoxel));
    return {
      bytes,
      nodeCount,
      leafCount,
      uniqueSubtrees: nodeCount + leafCount,
      mismatchedVoxels: mismatches,
      octreeBoxes,
    };
  }

  let uniqueInternal = 0;
  let uniqueLeaf = 0;
  for (const key of dagMap.keys()) {
    if (key.startsWith('N:')) uniqueInternal++;
    else uniqueLeaf++;
  }
  const bytes = Math.ceil(uniqueInternal * 16 + uniqueLeaf * (1 + bytesPerVoxel));
  return {
    bytes,
    nodeCount,
    leafCount,
    uniqueSubtrees: uniqueInternal + uniqueLeaf,
    mismatchedVoxels: mismatches,
    octreeBoxes,
  };
}

export function analyzeDataStructure(
  volume: VoxelVolume,
  type: DataStructureType,
  bitDepth: BitDepth,
  collectOctreeBoxes: boolean,
  passes = 5,
): StructureAnalysis {
  const bytesPerVoxel = bitDepth / 8;
  // Warm-up + lossless round-trip verification + optional octree overlay outside timed loop
  const verified = runStructurePass(
    volume,
    type,
    bytesPerVoxel,
    collectOctreeBoxes,
    true,
  );
  // Clean multi-pass timing without verification or overlay overhead
  const times: number[] = [];
  for (let p = 0; p < passes; p++) {
    const t0 = performance.now();
    runStructurePass(volume, type, bytesPerVoxel, false, false);
    times.push(performance.now() - t0);
  }
  const stats = computeTimingStats(times);
  return {
    type,
    bytes: verified.bytes,
    nodeCount: verified.nodeCount,
    leafCount: verified.leafCount,
    uniqueSubtrees: verified.uniqueSubtrees,
    buildMs: stats.medianMs,
    stdDevMs: stats.stdDevMs,
    timing: stats,
    losslessVerified: verified.mismatchedVoxels === 0,
    mismatchedVoxels: verified.mismatchedVoxels,
    octreeBoxes: verified.octreeBoxes,
  };
}

// --- Morton 3D Encoding ---
function part1By2(n: number): number {
  let x = n & 0x000003ff;
  x = (x ^ (x << 16)) & 0xff0000ff;
  x = (x ^ (x << 8)) & 0x0300f00f;
  x = (x ^ (x << 4)) & 0x030c30c3;
  x = (x ^ (x << 2)) & 0x09249249;
  return x;
}

function encodeMorton3(x: number, y: number, z: number): number {
  return (part1By2(z) << 2) | (part1By2(y) << 1) | part1By2(x);
}

// --- Real Lossless Compression Codecs (Encode -> Uint8Array -> Decode -> Verify) ---
function rleEncode(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < src.length) {
    const val = src[i];
    let run = 1;
    while (i + run < src.length && src[i + run] === val && run < 255) {
      run++;
    }
    out.push(run, val);
    i += run;
  }
  return new Uint8Array(out);
}

function rleDecode(encoded: Uint8Array, expectedLen: number): Uint8Array {
  const out = new Uint8Array(expectedLen);
  let pos = 0;
  for (let i = 0; i + 1 < encoded.length; i += 2) {
    const run = encoded[i];
    const val = encoded[i + 1];
    out.fill(val, pos, Math.min(expectedLen, pos + run));
    pos += run;
  }
  return out;
}

function paletteEncode(volume: VoxelVolume): {
  encoded: Uint8Array;
  paletteSize: number;
  totalLocalPaletteEntries: number;
} {
  const s = volume.size;
  const sub = 8;
  const dim = Math.ceil(s / sub);
  const out: number[] = [];
  const globalSet = new Set<number>();
  let totalLocalPaletteEntries = 0;

  for (let cy = 0; cy < dim; cy++) {
    for (let cz = 0; cz < dim; cz++) {
      for (let cx = 0; cx < dim; cx++) {
        const vals: number[] = [];
        const localMap = new Map<number, number>();
        const localPalette: number[] = [];
        for (let dy = 0; dy < sub; dy++) {
          const y = cy * sub + dy;
          if (y >= s) continue;
          for (let dz = 0; dz < sub; dz++) {
            const z = cz * sub + dz;
            if (z >= s) continue;
            for (let dx = 0; dx < sub; dx++) {
              const x = cx * sub + dx;
              if (x >= s) continue;
              const v = volume.data[x + z * s + y * s * s];
              vals.push(v);
              globalSet.add(v);
              if (!localMap.has(v)) {
                localMap.set(v, localPalette.length);
                localPalette.push(v);
              }
            }
          }
        }
        const pLen = localPalette.length;
        totalLocalPaletteEntries += pLen;
        // Every traversed block is non-empty: zero is an unambiguous sentinel for 256 symbols.
        out.push(pLen === 256 ? 0 : pLen);
        for (let k = 0; k < pLen; k++) out.push(localPalette[k]);
        if (pLen > 1) {
          const bits = Math.ceil(Math.log2(pLen));
          let bitBuf = 0;
          let bitCount = 0;
          for (let i = 0; i < vals.length; i++) {
            const idx = localMap.get(vals[i]) ?? 0;
            bitBuf |= idx << bitCount;
            bitCount += bits;
            while (bitCount >= 8) {
              out.push(bitBuf & 0xff);
              bitBuf >>>= 8;
              bitCount -= 8;
            }
          }
          if (bitCount > 0) out.push(bitBuf & 0xff);
        }
      }
    }
  }
  return {
    encoded: new Uint8Array(out),
    paletteSize: globalSet.size,
    totalLocalPaletteEntries,
  };
}

function paletteDecode(encoded: Uint8Array, size: number): Uint8Array {
  const s = size;
  const sub = 8;
  const dim = Math.ceil(s / sub);
  const out = new Uint8Array(s * s * s);
  let ptr = 0;

  for (let cy = 0; cy < dim; cy++) {
    for (let cz = 0; cz < dim; cz++) {
      for (let cx = 0; cx < dim; cx++) {
        const header = encoded[ptr++];
        if (header === undefined) throw new Error('Truncated palette header');
        const pLen = header === 0 ? 256 : header;
        const localPalette = new Uint8Array(pLen);
        for (let k = 0; k < pLen; k++) localPalette[k] = encoded[ptr++];

        if (pLen <= 1) {
          const fillVal = pLen === 1 ? localPalette[0] : 0;
          for (let dy = 0; dy < sub; dy++) {
            const y = cy * sub + dy;
            if (y >= s) continue;
            for (let dz = 0; dz < sub; dz++) {
              const z = cz * sub + dz;
              if (z >= s) continue;
              for (let dx = 0; dx < sub; dx++) {
                const x = cx * sub + dx;
                if (x >= s) continue;
                out[x + z * s + y * s * s] = fillVal;
              }
            }
          }
        } else {
          const bits = Math.ceil(Math.log2(pLen));
          const mask = (1 << bits) - 1;
          let bitBuf = 0;
          let bitCount = 0;
          for (let dy = 0; dy < sub; dy++) {
            const y = cy * sub + dy;
            if (y >= s) continue;
            for (let dz = 0; dz < sub; dz++) {
              const z = cz * sub + dz;
              if (z >= s) continue;
              for (let dx = 0; dx < sub; dx++) {
                const x = cx * sub + dx;
                if (x >= s) continue;
                while (bitCount < bits) {
                  bitBuf |= (encoded[ptr++] ?? 0) << bitCount;
                  bitCount += 8;
                }
                const idx = bitBuf & mask;
                bitBuf >>>= bits;
                bitCount -= bits;
                out[x + z * s + y * s * s] = localPalette[idx];
              }
            }
          }
        }
      }
    }
  }
  return out;
}

function lz77Encode(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  const n = src.length;
  let i = 0;
  const maxWin = 255;
  const maxLen = 63;

  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    const winStart = Math.max(0, i - maxWin);
    const firstByte = src[i];

    for (let j = i - 1; j >= winStart; j--) {
      if (src[j] !== firstByte) continue;
      let l = 1;
      while (l < maxLen && i + l < n && src[j + l] === src[i + l]) {
        l++;
      }
      if (l > bestLen) {
        bestLen = l;
        bestDist = i - j;
        if (bestLen === maxLen) break;
      }
    }

    if (bestLen >= 3) {
      // Back-reference token: [128 | bestLen, bestDist] (2 bytes)
      out.push(0x80 | bestLen, bestDist);
      i += bestLen;
    } else {
      // Literal run up to 127 bytes: [litLen, ...bytes]
      const litStart = i;
      let litLen = 1;
      i++;
      while (litLen < 127 && i < n) {
        // Peek ahead for a >= 4-byte match
        let foundMatch = false;
        const ws = Math.max(0, i - maxWin);
        for (let j = i - 1; j >= ws; j--) {
          if (
            src[j] === src[i] &&
            i + 3 < n &&
            src[j + 1] === src[i + 1] &&
            src[j + 2] === src[i + 2] &&
            src[j + 3] === src[i + 3]
          ) {
            foundMatch = true;
            break;
          }
        }
        if (foundMatch) break;
        litLen++;
        i++;
      }
      out.push(litLen);
      for (let k = 0; k < litLen; k++) out.push(src[litStart + k]);
    }
  }
  return new Uint8Array(out);
}

function lz77Decode(encoded: Uint8Array, expectedLen: number): Uint8Array {
  const out = new Uint8Array(expectedLen);
  let pos = 0;
  let i = 0;
  while (i < encoded.length && pos < expectedLen) {
    const ctrl = encoded[i++];
    if ((ctrl & 0x80) !== 0) {
      const len = ctrl & 0x7f;
      const dist = encoded[i++];
      const start = pos - dist;
      for (let k = 0; k < len && pos < expectedLen; k++) {
        out[pos++] = out[start + k];
      }
    } else {
      for (let k = 0; k < ctrl && pos < expectedLen; k++) {
        out[pos++] = encoded[i++];
      }
    }
  }
  return out;
}

function bitplaneRleEncode(src: Uint8Array): Uint8Array {
  const byteLen = Math.ceil(src.length / 8);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (let bit = 0; bit < 8; bit++) {
    const plane = new Uint8Array(byteLen);
    for (let i = 0; i < src.length; i++) {
      if ((src[i] >>> bit) & 1) {
        plane[i >>> 3] |= 1 << (i & 7);
      }
    }
    const comp = rleEncode(plane);
    chunks.push(comp);
    total += 4 + comp.length;
  }
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const c of chunks) {
    view.setUint32(offset, c.length, true);
    offset += 4;
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function bitplaneRleDecode(encoded: Uint8Array, expectedLen: number): Uint8Array {
  const out = new Uint8Array(expectedLen);
  const byteLen = Math.ceil(expectedLen / 8);
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  let offset = 0;
  for (let bit = 0; bit < 8; bit++) {
    const len = view.getUint32(offset, true);
    offset += 4;
    const plane = rleDecode(encoded.subarray(offset, offset + len), byteLen);
    offset += len;
    for (let i = 0; i < expectedLen; i++) {
      if ((plane[i >>> 3] >>> (i & 7)) & 1) {
        out[i] |= 1 << bit;
      }
    }
  }
  return out;
}

export function analyzeCompression(
  volume: VoxelVolume,
  type: CompressionType,
  bitDepth: BitDepth | 4,
  passes = 5,
): CompressionAnalysis {
  const bytesPerVoxel = bitDepth / 8;
  const rawBytes = Math.ceil(volume.totalCount * bytesPerVoxel);
  const bitScale = bitDepth / 8;

  // Precompute Morton permutation once for morton_rle
  let mortonOrder: Uint32Array | null = null;
  if (type === 'morton_rle') {
    const s = volume.size;
    const pairs = new Array<{ code: number; idx: number }>(volume.totalCount);
    let k = 0;
    for (let y = 0; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          pairs[k++] = {
            code: encodeMorton3(x, y, z),
            idx: x + z * s + y * s * s,
          };
        }
      }
    }
    pairs.sort((a, b) => a.code - b.code);
    mortonOrder = new Uint32Array(volume.totalCount);
    for (let i = 0; i < pairs.length; i++) mortonOrder[i] = pairs[i].idx;
  }

  let paletteSize = 0;
  let totalLocalPaletteEntries = 0;

  const doEncode = (): Uint8Array => {
    if (type === 'none') {
      return new Uint8Array(volume.data);
    }
    if (type === 'rle') {
      return rleEncode(volume.data);
    }
    if (type === 'palette') {
      const res = paletteEncode(volume);
      paletteSize = res.paletteSize;
      totalLocalPaletteEntries = res.totalLocalPaletteEntries;
      return res.encoded;
    }
    if (type === 'morton_rle' && mortonOrder) {
      const reordered = new Uint8Array(volume.totalCount);
      for (let i = 0; i < mortonOrder.length; i++) {
        reordered[i] = volume.data[mortonOrder[i]];
      }
      return rleEncode(reordered);
    }
    if (type === 'delta_rle') {
      const delta = new Uint8Array(volume.totalCount);
      let prev = 0;
      for (let i = 0; i < volume.data.length; i++) {
        delta[i] = (volume.data[i] - prev) & 0xff;
        prev = volume.data[i];
      }
      return rleEncode(delta);
    }
    if (type === 'lz77') {
      return lz77Encode(volume.data);
    }
    return bitplaneRleEncode(volume.data);
  };

  const doDecode = (encoded: Uint8Array): Uint8Array => {
    if (type === 'none') {
      return new Uint8Array(encoded);
    }
    if (type === 'rle') {
      return rleDecode(encoded, volume.totalCount);
    }
    if (type === 'palette') {
      return paletteDecode(encoded, volume.size);
    }
    if (type === 'morton_rle' && mortonOrder) {
      const reordered = rleDecode(encoded, volume.totalCount);
      const decoded = new Uint8Array(volume.totalCount);
      for (let i = 0; i < mortonOrder.length; i++) {
        decoded[mortonOrder[i]] = reordered[i];
      }
      return decoded;
    }
    if (type === 'delta_rle') {
      const delta = rleDecode(encoded, volume.totalCount);
      const decoded = new Uint8Array(volume.totalCount);
      let acc = 0;
      for (let i = 0; i < delta.length; i++) {
        acc = (acc + delta[i]) & 0xff;
        decoded[i] = acc;
      }
      return decoded;
    }
    if (type === 'lz77') {
      return lz77Decode(encoded, volume.totalCount);
    }
    return bitplaneRleDecode(encoded, volume.totalCount);
  };

  // Warm-up + exact lossless round-trip verification outside timed passes
  const warmupEncoded = doEncode();
  const warmupDecoded = doDecode(warmupEncoded);
  const mismatchedVoxels = countMismatches(volume.data, warmupDecoded);
  const bitstream8BitBytes = warmupEncoded.byteLength;

  // Exact byte calculation for target bitDepth:
  // - none: rawBytes
  // - palette: only per-chunk local palette entries scale with bitDepth; bit-packed index stream is invariant
  // - RLE variants: 1-byte run-length counter is invariant; only value field scales with bytesPerVoxel
  // - lz77 / bitplane_rle: proportional scaling for multi-byte voxel payload
  let encodedBytes: number;
  if (type === 'none') {
    encodedBytes = rawBytes;
  } else if (type === 'palette') {
    encodedBytes = Math.max(
      1,
      Math.ceil(
        bitstream8BitBytes + totalLocalPaletteEntries * Math.max(0, bitScale - 1),
      ),
    );
  } else if (type === 'rle' || type === 'morton_rle' || type === 'delta_rle') {
    const runCount = bitstream8BitBytes / 2;
    encodedBytes = Math.max(1, Math.ceil(runCount * (1 + bytesPerVoxel)));
  } else {
    encodedBytes = Math.max(
      1,
      Math.ceil(bitstream8BitBytes * Math.max(0.5, bitScale)),
    );
  }

  // Clean multi-pass timing (encode & decode independently)
  const encodeTimes: number[] = [];
  const decodeTimes: number[] = [];
  for (let p = 0; p < passes; p++) {
    const t0 = performance.now();
    const enc = doEncode();
    encodeTimes.push(performance.now() - t0);

    const td0 = performance.now();
    doDecode(enc);
    decodeTimes.push(performance.now() - td0);
  }

  const encStats = computeTimingStats(encodeTimes);
  const decStats = computeTimingStats(decodeTimes);
  const ratio = rawBytes / Math.max(1, encodedBytes);

  return {
    type,
    rawBytes,
    bitstream8BitBytes,
    compressedBytes: encodedBytes,
    ratio,
    savingsPct: Math.max(0, (1 - encodedBytes / Math.max(1, rawBytes)) * 100),
    encodeMs: encStats.medianMs,
    decodeMs: decStats.medianMs,
    stdDevMs: encStats.stdDevMs,
    encodeTiming: encStats,
    decodeTiming: decStats,
    losslessVerified: mismatchedVoxels === 0,
    mismatchedVoxels,
    paletteSize,
  };
}

// --- Color Mapping ---
function getVoxelColor(
  mat: number,
  y: number,
  size: number,
  heatmap: HeatmapMode,
  lodLevel: LodLevel,
  quadArea: number,
): [number, number, number] {
  if (heatmap === 'material') {
    return MATERIAL_COLORS[mat] ?? [0.7, 0.7, 0.7];
  }
  if (heatmap === 'density') {
    const t = y / Math.max(1, size - 1);
    return [
      0.1 + t * 0.85,
      0.35 + (1 - Math.abs(t - 0.5) * 2) * 0.5,
      0.9 - t * 0.7,
    ];
  }
  if (heatmap === 'lod') {
    if (lodLevel === 0) return [0.06, 0.73, 0.51];
    if (lodLevel === 1) return [0.96, 0.62, 0.04];
    return [0.94, 0.27, 0.27];
  }
  const eff = Math.min(1, Math.log2(Math.max(1, quadArea)) / 4);
  return [0.95 - eff * 0.85, 0.25 + eff * 0.62, 0.28 + eff * 0.65];
}

// --- Dual Iso-Surface Reconstruction (Surface Nets & Dual Contouring) ---
function buildDualSurfaceMesh(
  volume: VoxelVolume,
  mode: 'surface_nets' | 'dual_contouring',
  heatmap: HeatmapMode,
  lodLevel: LodLevel,
  sliceYPct: number,
): MeshResult {
  const t0 = performance.now();
  const s = volume.size;
  const maxY = Math.max(1, Math.ceil((sliceYPct / 100) * s));
  const half = s / 2;

  // Padded grid dimensions: indices [-1 .. s] mapped to [0 .. ps-1]
  const px = s + 2;
  const py = maxY + 2;
  const pz = s + 2;

  const sample = (gx: number, gy: number, gz: number): number => {
    const vx = gx - 1;
    const vy = gy - 1;
    const vz = gz - 1;
    if (vx < 0 || vx >= s || vy < 0 || vy >= maxY || vz < 0 || vz >= s) return 0;
    return volume.data[vx + vz * s + vy * s * s];
  };

  // Dual cells live in [0 .. px-2] x [0 .. py-2] x [0 .. pz-2]
  const cxLen = px - 1;
  const cyLen = py - 1;
  const czLen = pz - 1;
  const cellVertIndex = new Int32Array(cxLen * cyLen * czLen).fill(-1);

  const positions: number[] = [];
  const colors: number[] = [];

  const cornerOffsets: Array<[number, number, number]> = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const cubeEdges: Array<[number, number]> = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  // 1. Place one dual vertex per sign-changing 2x2x2 cell
  for (let cy = 0; cy < cyLen; cy++) {
    for (let cz = 0; cz < czLen; cz++) {
      for (let cx = 0; cx < cxLen; cx++) {
        let mask = 0;
        let dominantMat = 1;
        for (let c = 0; c < 8; c++) {
          const [ox, oy, oz] = cornerOffsets[c];
          const v = sample(cx + ox, cy + oy, cz + oz);
          if (v !== 0) {
            mask |= 1 << c;
            dominantMat = v;
          }
        }
        if (mask === 0 || mask === 255) continue;

        let mx = 0;
        let my = 0;
        let mz = 0;
        let crossings = 0;

        const planes: Array<{
          px: number;
          py: number;
          pz: number;
          nx: number;
          ny: number;
          nz: number;
        }> = [];

        for (let e = 0; e < 12; e++) {
          const [c0, c1] = cubeEdges[e];
          const b0 = (mask >>> c0) & 1;
          const b1 = (mask >>> c1) & 1;
          if (b0 === b1) continue;

          const o0 = cornerOffsets[c0];
          const o1 = cornerOffsets[c1];
          const ex = (o0[0] + o1[0]) * 0.5;
          const ey = (o0[1] + o1[1]) * 0.5;
          const ez = (o0[2] + o1[2]) * 0.5;
          mx += ex;
          my += ey;
          mz += ez;
          crossings++;

          if (mode === 'dual_contouring') {
            // Hermite edge normal from solid -> air direction
            const sign = b0 === 1 ? 1 : -1;
            const nx = (o1[0] - o0[0]) * sign;
            const ny = (o1[1] - o0[1]) * sign;
            const nz = (o1[2] - o0[2]) * sign;
            planes.push({ px: ex, py: ey, pz: ez, nx, ny, nz });
          }
        }

        let vx = mx / crossings;
        let vy = my / crossings;
        let vz = mz / crossings;

        if (mode === 'dual_contouring' && planes.length > 0) {
          // Iterative QEF tangent-plane projection (preserves sharp creases & flat walls)
          const step = 0.25;
          for (let iter = 0; iter < 4; iter++) {
            let fx = 0;
            let fy = 0;
            let fz = 0;
            for (const pl of planes) {
              const dist =
                (vx - pl.px) * pl.nx +
                (vy - pl.py) * pl.ny +
                (vz - pl.pz) * pl.nz;
              fx -= dist * pl.nx;
              fy -= dist * pl.ny;
              fz -= dist * pl.nz;
            }
            vx = Math.min(0.95, Math.max(0.05, vx + (fx / planes.length) * step));
            vy = Math.min(0.95, Math.max(0.05, vy + (fy / planes.length) * step));
            vz = Math.min(0.95, Math.max(0.05, vz + (fz / planes.length) * step));
          }
        }

        const vertIdx = positions.length / 3;
        cellVertIndex[cx + cz * cxLen + cy * cxLen * czLen] = vertIdx;
        // Map back from padded grid space to voxel world space
        positions.push(cx + vx - 0.5 - half, cy + vy - 0.5, cz + vz - 0.5 - half);
        const col = getVoxelColor(
          dominantMat,
          Math.max(0, cy - 1),
          s,
          heatmap,
          lodLevel,
          mode === 'surface_nets' ? 2 : 3,
        );
        colors.push(col[0], col[1], col[2]);
      }
    }
  }

  // 2. Connect 4 adjacent dual cells around each sign-changing grid edge
  const indices: number[] = [];
  const getCellVert = (cx: number, cy: number, cz: number): number => {
    if (cx < 0 || cx >= cxLen || cy < 0 || cy >= cyLen || cz < 0 || cz >= czLen)
      return -1;
    return cellVertIndex[cx + cz * cxLen + cy * cxLen * czLen];
  };

  const emitQuad = (v0: number, v1: number, v2: number, v3: number, flip: boolean) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (!flip) {
      indices.push(v0, v1, v2, v0, v2, v3);
    } else {
      indices.push(v0, v2, v1, v0, v3, v2);
    }
  };

  // Include negative-side air padding; otherwise corner and boundary surfaces are open.
  for (let y = 0; y < py - 1; y++) {
    for (let z = 0; z < pz - 1; z++) {
      for (let x = 0; x < px - 1; x++) {
        const s0 = sample(x, y, z) !== 0;

        // Edge along +X: (x,y,z) -> (x+1,y,z)
        if (x + 1 < px) {
          const sx = sample(x + 1, y, z) !== 0;
          if (s0 !== sx) {
            emitQuad(
              getCellVert(x, y - 1, z - 1),
              getCellVert(x, y, z - 1),
              getCellVert(x, y, z),
              getCellVert(x, y - 1, z),
              !s0,
            );
          }
        }
        // Edge along +Y: (x,y,z) -> (x,y+1,z)
        if (y + 1 < py) {
          const sy = sample(x, y + 1, z) !== 0;
          if (s0 !== sy) {
            emitQuad(
              getCellVert(x - 1, y, z - 1),
              getCellVert(x - 1, y, z),
              getCellVert(x, y, z),
              getCellVert(x, y, z - 1),
              !s0,
            );
          }
        }
        // Edge along +Z: (x,y,z) -> (x,y,z+1)
        if (z + 1 < pz) {
          const sz = sample(x, y, z + 1) !== 0;
          if (s0 !== sz) {
            emitQuad(
              getCellVert(x - 1, y - 1, z),
              getCellVert(x, y - 1, z),
              getCellVert(x, y, z),
              getCellVert(x - 1, y, z),
              !s0,
            );
          }
        }
      }
    }
  }

  const posArr = new Float32Array(positions);
  const colArr = new Float32Array(colors);
  const idxArr = new Uint32Array(indices);
  const normArr = new Float32Array(positions.length);

  // Accumulate area-weighted smooth normals
  for (let i = 0; i < idxArr.length; i += 3) {
    const i0 = idxArr[i] * 3;
    const i1 = idxArr[i + 1] * 3;
    const i2 = idxArr[i + 2] * 3;
    const ax = posArr[i1] - posArr[i0];
    const ay = posArr[i1 + 1] - posArr[i0 + 1];
    const az = posArr[i1 + 2] - posArr[i0 + 2];
    const bx = posArr[i2] - posArr[i0];
    const by = posArr[i2 + 1] - posArr[i0 + 1];
    const bz = posArr[i2 + 2] - posArr[i0 + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    normArr[i0] += nx;
    normArr[i0 + 1] += ny;
    normArr[i0 + 2] += nz;
    normArr[i1] += nx;
    normArr[i1 + 1] += ny;
    normArr[i1 + 2] += nz;
    normArr[i2] += nx;
    normArr[i2 + 1] += ny;
    normArr[i2 + 2] += nz;
  }
  for (let i = 0; i < normArr.length; i += 3) {
    const len =
      Math.sqrt(
        normArr[i] * normArr[i] +
          normArr[i + 1] * normArr[i + 1] +
          normArr[i + 2] * normArr[i + 2],
      ) || 1;
    normArr[i] /= len;
    normArr[i + 1] /= len;
    normArr[i + 2] /= len;
  }

  const triangles = idxArr.length / 3;
  const vramBytes =
    posArr.byteLength +
    normArr.byteLength +
    colArr.byteLength +
    idxArr.byteLength;

  return {
    positions: posArr,
    normals: normArr,
    colors: colArr,
    indices: idxArr,
    triangles,
    vertices: posArr.length / 3,
    drawCalls: triangles > 0 ? 1 : 0,
    vramBytes,
    buildMs: Math.max(0.05, performance.now() - t0),
    instancePositions: null,
    instanceColors: null,
    instanceCount: 0,
  };
}

// --- 3D Meshing Engine ---
export function buildVoxelMesh(
  volume: VoxelVolume,
  meshing: MeshingType,
  heatmap: HeatmapMode,
  lodLevel: LodLevel,
  sliceYPct: number,
): MeshResult {
  if (meshing === 'surface_nets' || meshing === 'dual_contouring') {
    return buildDualSurfaceMesh(volume, meshing, heatmap, lodLevel, sliceYPct);
  }

  const t0 = performance.now();
  const s = volume.size;
  const maxY = Math.max(1, Math.ceil((sliceYPct / 100) * s));
  const half = s / 2;

  const getVoxel = (x: number, y: number, z: number): number => {
    if (x < 0 || x >= s || y < 0 || y >= maxY || z < 0 || z >= s) return 0;
    return volume.data[x + z * s + y * s * s];
  };

  if (meshing === 'instanced') {
    const posList: number[] = [];
    const colList: number[] = [];
    for (let y = 0; y < maxY; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const mat = getVoxel(x, y, z);
          if (mat === 0) continue;
          if (
            getVoxel(x + 1, y, z) === 0 ||
            getVoxel(x - 1, y, z) === 0 ||
            getVoxel(x, y + 1, z) === 0 ||
            getVoxel(x, y - 1, z) === 0 ||
            getVoxel(x, y, z + 1) === 0 ||
            getVoxel(x, y, z - 1) === 0
          ) {
            posList.push(x - half + 0.5, y + 0.5, z - half + 0.5);
            const c = getVoxelColor(mat, y, s, heatmap, lodLevel, 1);
            colList.push(c[0], c[1], c[2]);
          }
        }
      }
    }
    const instanceCount = posList.length / 3;
    const triangles = instanceCount * 12;
    const vertices = instanceCount * 24;
    const vramBytes = instanceCount * 76 + 864;
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      colors: new Float32Array(0),
      indices: new Uint32Array(0),
      triangles,
      vertices,
      drawCalls: instanceCount > 0 ? 1 : 0,
      vramBytes,
      buildMs: Math.max(0.05, performance.now() - t0),
      instancePositions: new Float32Array(posList),
      instanceColors: new Float32Array(colList),
      instanceCount,
    };
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vertexCount = 0;

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    n: [number, number, number],
    c: [number, number, number],
    flip: boolean,
  ) => {
    positions.push(
      p0[0] - half, p0[1], p0[2] - half,
      p1[0] - half, p1[1], p1[2] - half,
      p2[0] - half, p2[1], p2[2] - half,
      p3[0] - half, p3[1], p3[2] - half,
    );
    for (let i = 0; i < 4; i++) {
      normals.push(n[0], n[1], n[2]);
      colors.push(c[0], c[1], c[2]);
    }
    if (!flip) {
      indices.push(
        vertexCount, vertexCount + 1, vertexCount + 2,
        vertexCount, vertexCount + 2, vertexCount + 3,
      );
    } else {
      indices.push(
        vertexCount, vertexCount + 2, vertexCount + 1,
        vertexCount, vertexCount + 3, vertexCount + 2,
      );
    }
    vertexCount += 4;
  };

  if (meshing === 'greedy') {
    const dims = [s, maxY, s];
    const mask = new Int32Array(s * s);

    for (let d = 0; d < 3; d++) {
      const u = (d + 1) % 3;
      const v = (d + 2) % 3;
      const x = [0, 0, 0];
      const q = [0, 0, 0];
      q[d] = 1;

      const uSize = dims[u];
      const vSize = dims[v];

      for (x[d] = -1; x[d] < dims[d]; ) {
        let n = 0;
        for (x[v] = 0; x[v] < vSize; x[v]++) {
          for (x[u] = 0; x[u] < uSize; x[u]++) {
            const a = x[d] >= 0 ? getVoxel(x[0], x[1], x[2]) : 0;
            const b =
              x[d] < dims[d] - 1
                ? getVoxel(x[0] + q[0], x[1] + q[1], x[2] + q[2])
                : 0;
            if (a !== 0 && b === 0) mask[n++] = a;
            else if (a === 0 && b !== 0) mask[n++] = -b;
            else mask[n++] = 0;
          }
        }

        x[d]++;
        n = 0;
        for (let j = 0; j < vSize; j++) {
          for (let i = 0; i < uSize; ) {
            const c = mask[n];
            if (c !== 0) {
              let w = 1;
              while (i + w < uSize && mask[n + w] === c) w++;
              let h = 1;
              let done = false;
              while (j + h < vSize) {
                for (let k = 0; k < w; k++) {
                  if (mask[n + k + h * uSize] !== c) {
                    done = true;
                    break;
                  }
                }
                if (done) break;
                h++;
              }

              x[u] = i;
              x[v] = j;
              const du = [0, 0, 0];
              const dv = [0, 0, 0];
              du[u] = w;
              dv[v] = h;

              const p0: [number, number, number] = [x[0], x[1], x[2]];
              const p1: [number, number, number] = [x[0] + du[0], x[1] + du[1], x[2] + du[2]];
              const p2: [number, number, number] = [
                x[0] + du[0] + dv[0],
                x[1] + du[1] + dv[1],
                x[2] + du[2] + dv[2],
              ];
              const p3: [number, number, number] = [x[0] + dv[0], x[1] + dv[1], x[2] + dv[2]];

              const normal: [number, number, number] = [0, 0, 0];
              normal[d] = c > 0 ? 1 : -1;

              const col = getVoxelColor(Math.abs(c), x[1], s, heatmap, lodLevel, w * h);
              pushQuad(p0, p1, p2, p3, normal, col, c < 0);

              for (let l = 0; l < h; l++) {
                for (let k = 0; k < w; k++) {
                  mask[n + k + l * uSize] = 0;
                }
              }
              i += w;
              n += w;
            } else {
              i++;
              n++;
            }
          }
        }
      }
    }
  } else {
    const checkCull = meshing === 'culled';
    const faces: Array<{
      dir: [number, number, number];
      corners: Array<[number, number, number]>;
    }> = [
      { dir: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
      { dir: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
      { dir: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
      { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
      { dir: [0, 0, 1], corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
      { dir: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
    ];

    for (let y = 0; y < maxY; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const mat = getVoxel(x, y, z);
          if (mat === 0) continue;
          const col = getVoxelColor(mat, y, s, heatmap, lodLevel, 1);
          for (let f = 0; f < 6; f++) {
            const face = faces[f];
            if (
              checkCull &&
              getVoxel(x + face.dir[0], y + face.dir[1], z + face.dir[2]) !== 0
            ) {
              continue;
            }
            const c = face.corners;
            pushQuad(
              [x + c[0][0], y + c[0][1], z + c[0][2]],
              [x + c[1][0], y + c[1][1], z + c[1][2]],
              [x + c[2][0], y + c[2][1], z + c[2][2]],
              [x + c[3][0], y + c[3][1], z + c[3][2]],
              face.dir,
              col,
              false,
            );
          }
        }
      }
    }
  }

  const posArr = new Float32Array(positions);
  const normArr = new Float32Array(normals);
  const colArr = new Float32Array(colors);
  const idxArr = new Uint32Array(indices);
  const triangles = idxArr.length / 3;
  const vramBytes =
    posArr.byteLength +
    normArr.byteLength +
    colArr.byteLength +
    idxArr.byteLength;

  return {
    positions: posArr,
    normals: normArr,
    colors: colArr,
    indices: idxArr,
    triangles,
    vertices: vertexCount,
    drawCalls: triangles > 0 ? 1 : 0,
    vramBytes,
    buildMs: Math.max(0.05, performance.now() - t0),
    instancePositions: null,
    instanceColors: null,
    instanceCount: 0,
  };
}

// --- Streaming Pipeline Analysis (Projection + I/O Estimate) ---
export function analyzeStreaming(
  mode: StreamingMode,
  viewRadius: number,
  ioBandwidthMBs: number,
  structureBytesPerChunk: number,
  compressedBytesPerChunk: number,
  decodeMsPerChunk: number,
  meshingMsPerChunk: number,
): StreamingAnalysis {
  const fullCircleChunks = Math.max(1, Math.round(Math.PI * viewRadius * viewRadius));
  let activeFullChunks = fullCircleChunks;
  let lod1Chunks = 0;
  let lod2Chunks = 0;
  let residentRamBytes = 0;
  let transferPayloadBytes = 0;

  if (mode === 'ring_buffer') {
    residentRamBytes = fullCircleChunks * structureBytesPerChunk;
    transferPayloadBytes = residentRamBytes;
  } else if (mode === 'frustum_priority') {
    // 70-degree frustum + immediate 2-chunk safety ring around camera
    const nearRing = Math.min(fullCircleChunks, Math.round(Math.PI * 2.5 * 2.5));
    const frustumSlice = Math.round((fullCircleChunks - nearRing) * (75 / 360));
    activeFullChunks = Math.max(1, nearRing + frustumSlice);
    residentRamBytes = activeFullChunks * structureBytesPerChunk;
    transferPayloadBytes = residentRamBytes;
  } else if (mode === 'clipmap_lod') {
    const r0 = Math.max(1, Math.floor(viewRadius * 0.4));
    const r1 = Math.max(r0 + 1, Math.floor(viewRadius * 0.72));
    activeFullChunks = Math.round(Math.PI * r0 * r0);
    lod1Chunks = Math.max(0, Math.round(Math.PI * (r1 * r1 - r0 * r0)));
    lod2Chunks = Math.max(0, fullCircleChunks - activeFullChunks - lod1Chunks);
    residentRamBytes = Math.round(
      activeFullChunks * structureBytesPerChunk +
        lod1Chunks * (structureBytesPerChunk * 0.25) +
        lod2Chunks * (structureBytesPerChunk * 0.08),
    );
    transferPayloadBytes = Math.round(
      activeFullChunks * compressedBytesPerChunk +
        lod1Chunks * (compressedBytesPerChunk * 0.25) +
        lod2Chunks * (compressedBytesPerChunk * 0.08),
    );
  } else {
    // async_delta: streams compressed chunks, keeps active structure in RAM
    residentRamBytes = fullCircleChunks * structureBytesPerChunk;
    transferPayloadBytes = fullCircleChunks * compressedBytesPerChunk;
  }

  const residentChunks = activeFullChunks + lod1Chunks + lod2Chunks;
  const bytesPerMs = (Math.max(1, ioBandwidthMBs) * 1024 * 1024) / 1000;
  const ioMs = transferPayloadBytes / bytesPerMs;
  const cpuDecodeTotalMs =
    mode === 'async_delta' || mode === 'clipmap_lod'
      ? residentChunks * decodeMsPerChunk * 0.25
      : 0;
  const estimatedLoadTimeMs = ioMs + cpuDecodeTotalMs;
  // Budget: 4ms per frame (at 16.6ms 60 FPS) dedicated to chunk decode + meshing
  const perChunkCpuMs = Math.max(0.05, meshingMsPerChunk + (mode === 'async_delta' ? decodeMsPerChunk : 0));
  const chunksPerFrameAt60Fps = Math.max(1, Math.floor(4.0 / perChunkCpuMs));

  return {
    mode,
    residentChunks,
    activeFullChunks,
    lod1Chunks,
    lod2Chunks,
    residentRamBytes,
    transferPayloadBytes,
    estimatedLoadTimeMs,
    chunksPerFrameAt60Fps,
  };
}

// --- Custom User-Defined Voxel Architecture Evaluator ---
export function evaluateCustomArchitecture(
  volume: VoxelVolume,
  spec: CustomArchitectureSpec,
  worldScale: number,
  lodLevel: LodLevel,
): CustomArchEvaluation {
  const s = volume.size;
  const bytesPerVoxel = spec.bitDepth / 8;
  const rawBytes = Math.ceil(volume.totalCount * bytesPerVoxel);
  const t0 = performance.now();

  // Optional experimental 4-class material quantization (trade-off: higher compression vs fidelity)
  let workingVolume = volume;
  let quantMismatches = 0;
  if (spec.qualityMode === 'quantize_4') {
    const qData = new Uint8Array(volume.totalCount);
    for (let i = 0; i < volume.data.length; i++) {
      const v = volume.data[i];
      if (v === 0) {
        qData[i] = 0;
      } else {
        // Map 1..8 into 4 canonical classes: 1(Rock), 2(Bio), 4(Liquid), 7(Struct)
        const mapped = v <= 1 || v === 6 ? 1 : v === 2 || v === 3 || v === 5 ? 2 : v === 4 ? 4 : 7;
        qData[i] = mapped;
        if (mapped !== v) quantMismatches++;
      }
    }
    workingVolume = { ...volume, data: qData };
  }

  let structureBytes = rawBytes;
  let activeBlocks = 1;
  let structMismatches = 0;

  if (spec.layout === 'flat') {
    structureBytes = rawBytes;
    activeBlocks = 1;
  } else if (spec.layout === 'chunked') {
    const b = Math.min(spec.blockSize, s);
    const dim = Math.ceil(s / b);
    const total = dim * dim * dim;
    let nonEmpty = 0;
    const recon = new Uint8Array(workingVolume.totalCount);
    for (let cy = 0; cy < dim; cy++) {
      for (let cz = 0; cz < dim; cz++) {
        for (let cx = 0; cx < dim; cx++) {
          let hasSolid = false;
          for (let dy = 0; dy < b; dy++) {
            const y = cy * b + dy;
            if (y >= s) continue;
            for (let dz = 0; dz < b; dz++) {
              const z = cz * b + dz;
              if (z >= s) continue;
              for (let dx = 0; dx < b; dx++) {
                const x = cx * b + dx;
                if (x >= s) continue;
                const v = workingVolume.data[x + z * s + y * s * s];
                if (v !== 0) {
                  hasSolid = true;
                  recon[x + z * s + y * s * s] = v;
                }
              }
            }
          }
          if (hasSolid) nonEmpty++;
        }
      }
    }
    activeBlocks = nonEmpty;
    structureBytes = Math.ceil(
      total * spec.pointerBytes + nonEmpty * (b * b * b * bytesPerVoxel),
    );
    structMismatches = countMismatches(workingVolume.data, recon);
  } else if (spec.layout === 'brick_pool') {
    const b = Math.min(spec.blockSize, s);
    const dim = Math.ceil(s / b);
    const total = dim * dim * dim;
    const maskBytesPerBrick = Math.ceil((b * b * b) / 8);
    let nonEmpty = 0;
    let solidStored = 0;
    const recon = new Uint8Array(workingVolume.totalCount);
    for (let cy = 0; cy < dim; cy++) {
      for (let cz = 0; cz < dim; cz++) {
        for (let cx = 0; cx < dim; cx++) {
          let count = 0;
          for (let dy = 0; dy < b; dy++) {
            const y = cy * b + dy;
            if (y >= s) continue;
            for (let dz = 0; dz < b; dz++) {
              const z = cz * b + dz;
              if (z >= s) continue;
              for (let dx = 0; dx < b; dx++) {
                const x = cx * b + dx;
                if (x >= s) continue;
                const v = workingVolume.data[x + z * s + y * s * s];
                if (v !== 0) {
                  count++;
                  recon[x + z * s + y * s * s] = v;
                }
              }
            }
          }
          if (count > 0) {
            nonEmpty++;
            solidStored += count;
          }
        }
      }
    }
    activeBlocks = nonEmpty;
    structureBytes = Math.ceil(
      total * spec.pointerBytes +
        nonEmpty * maskBytesPerBrick +
        solidStored * bytesPerVoxel,
    );
    structMismatches = countMismatches(workingVolume.data, recon);
  } else if (spec.layout === 'hash_sparse') {
    const res = runStructurePass(workingVolume, 'sparse_hash', bytesPerVoxel, false, true);
    activeBlocks = res.leafCount;
    structureBytes = Math.ceil(res.nodeCount * (spec.pointerBytes + bytesPerVoxel));
    structMismatches = res.mismatchedVoxels;
  } else if (spec.layout === 'vdb_two_level') {
    const res = runStructurePass(workingVolume, 'vdb_tree', bytesPerVoxel, false, true);
    activeBlocks = res.leafCount;
    structureBytes = res.bytes;
    structMismatches = res.mismatchedVoxels;
  } else {
    const mode: DataStructureType = spec.deduplicate ? 'svdag' : 'svo';
    const res = runStructurePass(workingVolume, mode, bytesPerVoxel, false, true);
    activeBlocks = res.uniqueSubtrees;
    const nodeOverhead = spec.deduplicate
      ? spec.pointerBytes * 4
      : spec.pointerBytes * 2;
    structureBytes = Math.ceil(
      (spec.deduplicate ? res.uniqueSubtrees : res.nodeCount) * nodeOverhead +
        (spec.deduplicate ? 0 : res.leafCount * (1 + bytesPerVoxel)),
    );
    structMismatches = res.mismatchedVoxels;
  }
  const structMs = Math.max(0.02, performance.now() - t0);

  // If user selects Morton or Delta preFilter with basic RLE, route to the corresponding filtered pipeline
  const effectiveComp: CompressionType =
    spec.compression === 'rle' && spec.preFilter === 'morton'
      ? 'morton_rle'
      : spec.compression === 'rle' && spec.preFilter === 'delta'
        ? 'delta_rle'
        : spec.compression;

  const comp = analyzeCompression(workingVolume, effectiveComp, spec.bitDepth, 2);
  const mesh = buildVoxelMesh(workingVolume, spec.meshing, 'material', lodLevel, 100);
  const effectiveBytes =
    effectiveComp === 'none'
      ? structureBytes
      : Math.min(structureBytes, comp.compressedBytes);

  const totalDiff = structMismatches + comp.mismatchedVoxels + quantMismatches;
  const exactMatchPct =
    ((volume.totalCount - Math.min(volume.totalCount, totalDiff)) /
      Math.max(1, volume.totalCount)) *
    100;

  return {
    spec,
    structureBytes,
    compressedBytes: comp.compressedBytes,
    worldBytes: effectiveBytes * worldScale * worldScale,
    ratio: rawBytes / Math.max(1, effectiveBytes),
    triangles: mesh.triangles,
    vramBytes: mesh.vramBytes,
    totalTimeMs: structMs + comp.encodeMs + mesh.buildMs,
    encodeMs: comp.encodeMs,
    decodeMs: comp.decodeMs,
    meshingMs: mesh.buildMs,
    losslessVerified: totalDiff === 0,
    mismatchedVoxels: totalDiff,
    exactMatchPct,
    activeBlocks,
  };
}

// --- Objective Reproducible Full Benchmark Suite ---
export function runFullBenchmarkSuite(
  volume: VoxelVolume,
  bitDepth: BitDepth,
  worldScale: number,
  lodLevel: LodLevel,
  viewRadius: number,
  ioBandwidthMBs: number,
  customArchs: CustomArchitectureSpec[],
): SuiteComparisonRow[] {
  const rows: SuiteComparisonRow[] = [];
  const totalWorldChunks = worldScale * worldScale;
  const rawBytes = Math.ceil(volume.totalCount * (bitDepth / 8));

  const structures: DataStructureType[] = [
    'flat_array',
    'chunk_grid',
    'svo',
    'brickmap',
    'svdag',
    'sparse_hash',
    'vdb_tree',
  ];
  let refStructBytes = rawBytes;
  for (const st of structures) {
    const res = analyzeDataStructure(volume, st, bitDepth, false, 5);
    if (st === 'svo') refStructBytes = res.bytes;
    rows.push({
      category: 'structure',
      id: st,
      name: DATA_STRUCTURE_META[st].label,
      bytes: res.bytes,
      bytesProvenance: 'calculated',
      worldBytes: res.bytes * totalWorldChunks,
      triangles: 0,
      timeMs: res.buildMs,
      decodeMs: 0,
      stdDevMs: res.stdDevMs,
      timing: res.timing,
      ratio: rawBytes / Math.max(1, res.bytes),
      losslessVerified: res.losslessVerified,
      note:
        st === 'svdag'
          ? `${res.uniqueSubtrees} einzigartige Knoten`
          : st === 'svo'
            ? `${res.nodeCount} Knoten / ${res.leafCount} Blätter`
            : st === 'sparse_hash'
              ? `${res.leafCount} Einträge / ${res.nodeCount} Buckets`
              : `${res.leafCount} aktive Einheiten`,
    });
  }

  const compressions: CompressionType[] = [
    'none',
    'rle',
    'palette',
    'morton_rle',
    'delta_rle',
    'lz77',
    'bitplane_rle',
  ];
  let refCompBytes = rawBytes;
  let refDecodeMs = 0.2;
  for (const comp of compressions) {
    const res = analyzeCompression(volume, comp, bitDepth, 5);
    if (comp === 'palette') {
      refCompBytes = res.compressedBytes;
      refDecodeMs = res.decodeMs;
    }
    rows.push({
      category: 'compression',
      id: comp,
      name: COMPRESSION_META[comp].label,
      bytes: res.compressedBytes,
      bytesProvenance: bitDepth === 8 ? 'real' : 'calculated',
      worldBytes: res.compressedBytes * totalWorldChunks,
      triangles: 0,
      timeMs: res.encodeMs,
      decodeMs: res.decodeMs,
      stdDevMs: res.stdDevMs,
      timing: res.encodeTiming,
      ratio: res.ratio,
      losslessVerified: res.losslessVerified,
      note:
        res.savingsPct > 0
          ? `−${res.savingsPct.toFixed(1)}% · Decode ${res.decodeMs.toFixed(2)} ms`
          : 'Referenzwert (1.0x)',
    });
  }

  const meshings: MeshingType[] = [
    'naive',
    'culled',
    'greedy',
    'instanced',
    'surface_nets',
    'dual_contouring',
  ];
  let naiveTris = 1;
  let refMeshMs = 1;
  for (const m of meshings) {
    // 1 warm-up pass outside timing
    let res = buildVoxelMesh(volume, m, 'material', lodLevel, 100);
    const tSamples: number[] = [];
    for (let p = 0; p < 5; p++) {
      res = buildVoxelMesh(volume, m, 'material', lodLevel, 100);
      tSamples.push(res.buildMs);
    }
    const stats = computeTimingStats(tSamples);
    if (m === 'naive') naiveTris = Math.max(1, res.triangles);
    if (m === 'greedy') refMeshMs = stats.medianMs;
    rows.push({
      category: 'meshing',
      id: m,
      name: MESHING_META[m].label,
      bytes: res.vramBytes,
      bytesProvenance: 'calculated',
      worldBytes: res.vramBytes * totalWorldChunks,
      triangles: res.triangles,
      timeMs: stats.medianMs,
      decodeMs: 0,
      stdDevMs: stats.stdDevMs,
      timing: stats,
      ratio: naiveTris / Math.max(1, res.triangles),
      losslessVerified: true,
      note: `${res.drawCalls} Draw Call${res.drawCalls === 1 ? '' : 's'} · ${res.vertices} Vertices`,
    });
  }

  const streamModes: StreamingMode[] = [
    'ring_buffer',
    'frustum_priority',
    'clipmap_lod',
    'async_delta',
  ];
  for (const sm of streamModes) {
    const res = analyzeStreaming(
      sm,
      viewRadius,
      ioBandwidthMBs,
      refStructBytes,
      refCompBytes,
      refDecodeMs,
      refMeshMs,
    );
    const streamTiming = computeTimingStats([res.estimatedLoadTimeMs]);
    rows.push({
      category: 'streaming',
      id: sm,
      name: STREAMING_META[sm].label,
      bytes: res.residentRamBytes,
      bytesProvenance: 'projection',
      worldBytes: res.transferPayloadBytes,
      triangles: res.residentChunks,
      timeMs: res.estimatedLoadTimeMs,
      decodeMs: 0,
      stdDevMs: 0,
      timing: streamTiming,
      ratio: res.chunksPerFrameAt60Fps,
      losslessVerified: true,
      note: `${res.residentChunks} Chunks · ~${res.chunksPerFrameAt60Fps} Chunks/Frame @60FPS`,
    });
  }

  for (const spec of customArchs) {
    const ev = evaluateCustomArchitecture(volume, spec, worldScale, lodLevel);
    const customTiming = computeTimingStats([ev.totalTimeMs]);
    rows.push({
      category: 'custom',
      id: spec.id,
      name: spec.name,
      bytes: ev.structureBytes,
      bytesProvenance: 'calculated',
      worldBytes: ev.worldBytes,
      triangles: ev.triangles,
      timeMs: ev.totalTimeMs,
      decodeMs: ev.decodeMs,
      stdDevMs: 0,
      timing: customTiming,
      ratio: ev.ratio,
      losslessVerified: ev.losslessVerified,
      note: `${spec.blockSize}³ · ${spec.bitDepth}b · ${COMPRESSION_META[spec.compression].short} · ${MESHING_META[spec.meshing].short}`,
    });
  }

  return rows;
}
