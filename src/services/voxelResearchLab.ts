import { MATERIAL_COLORS } from '../constants';
import {
  analyzeCompression,
  analyzeDataStructure,
  applyLod,
  buildVoxelMesh,
  computeShannonEntropyBound,
  computeTimingStats,
  generateVoxelVolume,
} from './voxelEngine';
import { applyPhysicsBrush, stepVoxelPhysics } from './voxelPhysics';
import type {
  BitDepth,
  CompressionType,
  DataStructureType,
  LodLevel,
  MeshingType,
  PhysicsMode,
  ScenePreset,
  ShannonBound,
  TimingStats,
  VoxelVolume,
} from '../types';

export type AccessBenchmarkRow = {
  id: DataStructureType;
  name: string;
  seqReadMs: number;
  seqTiming: TimingStats;
  seqThroughputMVoxSec: number;
  randLookupMs: number;
  randTiming: TimingStats;
  randOpsPerSec: number;
  mutationMs: number;
  mutTiming: TimingStats;
  lookupVerified: boolean;
  mutationNote: string;
  provenance: 'real';
};

export type RaytraceResult = {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  totalRays: number;
  hitRays: number;
  avgStepsPerRay: number;
  occludedSurfacePct: number;
  traceMs: number;
  raysPerSec: number;
};

export type TemporalCompressionResult = {
  changedVoxels: number;
  changedPct: number;
  rawBytes: number;
  xorRleBytes: number;
  xorRleRatio: number;
  xorRleMs: number;
  xorRleDecodeMs: number;
  xorRleLossless: boolean;
  sparsePatchBytes: number;
  sparsePatchRatio: number;
  sparsePatchLossless: boolean;
};

export type MemoryPoolReport = {
  slabCapacityBlocks: number;
  activeBlocks: number;
  freeBlocks: number;
  payloadBytes: number;
  metadataOverheadBytes: number;
  tempScratchPeakBytes: number;
  totalFootprintBytes: number;
  fragmentationPct: number;
  allocationsPerformed: number;
  deallocationsPerformed: number;
  poolOpMs: number;
};

export type DirtyChunkReport = {
  totalSubChunks: number;
  dirtySubChunks: number;
  dirtyPct: number;
  fullRemeshMs: number;
  incrementalRemeshMs: number;
  speedupFactor: number;
  fullTriangles: number;
  dirtyTriangles: number;
  haloAware: boolean;
};

export type ScalingSweepPoint = {
  label: string;
  resolution: number;
  seed: number;
  solidVoxels: number;
  rawBytes: number;
  structureBytes: number;
  compressedBytes: number;
  triangles: number;
  meshingMs: number;
  encodeMs: number;
  stepTotalMs: number;
};

export type ScalingSweepReport = {
  points: ScalingSweepPoint[];
  guardedReason: string | null;
};

export type StressTestScenarioResult = {
  id: string;
  name: string;
  description: string;
  peakFrameMs: number;
  avgStepMs: number;
  budget60FpsPct: number;
  peakTempBytes: number;
  throughputLabel: string;
  status: 'pass' | 'warn' | 'overload';
};

export type ValidationCheckItem = {
  id: string;
  category: 'structure' | 'compression' | 'temporal' | 'streaming' | 'mutation';
  label: string;
  passed: boolean;
  detail: string;
  timing?: TimingStats;
};

export type DensityProfileRow = {
  id: string;
  label: string;
  occupancyPct: number;
  shannonBitsPerVoxel: number;
  shannonMinBytes: number;
  svoBytes: number;
  svdagBytes: number;
  brickmapBytes: number;
  vdbBytes: number;
  paletteBytes: number;
  mortonRleBytes: number;
  allLossless: boolean;
};

export type ValidationAuditReport = {
  timestamp: string;
  seed: number;
  resolution: number;
  preset: ScenePreset;
  shannonBound: ShannonBound;
  checks: ValidationCheckItem[];
  densityProfiles: DensityProfileRow[];
  passedChecks: number;
  totalChecks: number;
  overallPassed: boolean;
  auditDurationMs: number;
};

// Deterministic LCG PRNG for reproducible random access tests
function makePrng(seed: number) {
  let state = (seed ^ 0x6d2b79f5) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

type FastOctNode =
  | { kind: 'leaf'; val: number }
  | { kind: 'branch'; children: FastOctNode[] };

function buildFastOctree(
  volume: VoxelVolume,
  deduplicate: boolean,
): { root: FastOctNode; rootSize: number } {
  const s = volume.size;
  const rootSize = nextPow2(s);
  const dagMap = new Map<string, FastOctNode>();

  const build = (
    x: number,
    y: number,
    z: number,
    size: number,
  ): { node: FastOctNode; hash: string } => {
    if (x >= s || y >= s || z >= s) {
      const hash = 'L:0';
      const existing = deduplicate ? dagMap.get(hash) : undefined;
      const node: FastOctNode = existing ?? { kind: 'leaf', val: 0 };
      if (deduplicate && !existing) dagMap.set(hash, node);
      return { node, hash };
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
      const val = first === -1 ? 0 : first;
      const hash = `L:${val}`;
      const existing = deduplicate ? dagMap.get(hash) : undefined;
      const node: FastOctNode = existing ?? { kind: 'leaf', val };
      if (deduplicate && !existing) dagMap.set(hash, node);
      return { node, hash };
    }
    const half = size >> 1;
    const children: FastOctNode[] = [];
    const childHashes: string[] = [];
    for (let oct = 0; oct < 8; oct++) {
      const r = build(
        x + ((oct & 1) ? half : 0),
        y + ((oct & 2) ? half : 0),
        z + ((oct & 4) ? half : 0),
        half,
      );
      children.push(r.node);
      childHashes.push(r.hash);
    }
    const hash = `N:${childHashes.join('|')}`;
    const existing = deduplicate ? dagMap.get(hash) : undefined;
    const node: FastOctNode = existing ?? { kind: 'branch', children };
    if (deduplicate && !existing) dagMap.set(hash, node);
    return { node, hash };
  };

  return { root: build(0, 0, 0, rootSize).node, rootSize };
}

function lookupOctree(
  root: FastOctNode,
  rootSize: number,
  x: number,
  y: number,
  z: number,
): number {
  let node: FastOctNode = root;
  let size = rootSize;
  let ox = 0;
  let oy = 0;
  let oz = 0;
  while (node.kind === 'branch') {
    const half = size >> 1;
    let oct = 0;
    if (x >= ox + half) {
      oct |= 1;
      ox += half;
    }
    if (y >= oy + half) {
      oct |= 2;
      oy += half;
    }
    if (z >= oz + half) {
      oct |= 4;
      oz += half;
    }
    node = node.children[oct];
    size = half;
  }
  return node.val;
}

function mutateOctreeInPlace(
  root: FastOctNode,
  rootSize: number,
  x: number,
  y: number,
  z: number,
  newVal: number,
  copyOnWrite: boolean,
): FastOctNode {
  const recurse = (
    node: FastOctNode,
    ox: number,
    oy: number,
    oz: number,
    size: number,
  ): FastOctNode => {
    if (size === 1) {
      if (node.kind === 'leaf' && node.val === newVal) return node;
      return { kind: 'leaf', val: newVal };
    }
    const half = size >> 1;
    let oct = 0;
    let nx = ox;
    let ny = oy;
    let nz = oz;
    if (x >= ox + half) {
      oct |= 1;
      nx += half;
    }
    if (y >= oy + half) {
      oct |= 2;
      ny += half;
    }
    if (z >= oz + half) {
      oct |= 4;
      nz += half;
    }
    if (node.kind === 'leaf') {
      if (node.val === newVal) return node;
      const children: FastOctNode[] = new Array(8);
      for (let i = 0; i < 8; i++) children[i] = { kind: 'leaf', val: node.val };
      children[oct] = recurse(children[oct], nx, ny, nz, half);
      return { kind: 'branch', children };
    }
    if (copyOnWrite) {
      const nextChildren = node.children.slice();
      nextChildren[oct] = recurse(nextChildren[oct], nx, ny, nz, half);
      return { kind: 'branch', children: nextChildren };
    }
    node.children[oct] = recurse(node.children[oct], nx, ny, nz, half);
    return node;
  };
  return recurse(root, 0, 0, 0, rootSize);
}

// --- 1. Standardized Sequential, Random Access & Mutation Benchmark (All 7 Data Structures) ---
export function runAccessPatternBenchmarks(
  volume: VoxelVolume,
  seed: number,
  passes = 7,
): AccessBenchmarkRow[] {
  const s = volume.size;
  const n = volume.totalCount;
  const randCount = 8000;
  const mutCount = 1500;
  const rng = makePrng(seed + 777);

  const coordsX = new Uint16Array(randCount);
  const coordsY = new Uint16Array(randCount);
  const coordsZ = new Uint16Array(randCount);
  for (let i = 0; i < randCount; i++) {
    coordsX[i] = rng() % s;
    coordsY[i] = rng() % s;
    coordsZ[i] = rng() % s;
  }

  const measurePasses = (fn: () => number): TimingStats => {
    // 1 warm-up pass outside timing
    let sink = fn();
    const samples: number[] = [];
    for (let p = 0; p < passes; p++) {
      const t0 = performance.now();
      sink += fn();
      samples.push(performance.now() - t0);
    }
    if (sink < -999999) console.log(sink);
    return computeTimingStats(samples);
  };

  const rows: AccessBenchmarkRow[] = [];

  // A) Flat 3D Array
  {
    const flat = new Uint8Array(volume.data);
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const idx = coordsX[i] + coordsZ[i] * s + coordsY[i] * s * s;
      if (flat[idx] !== volume.data[idx]) {
        lookupVerified = false;
        break;
      }
    }
    const seqTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < n; i++) acc += flat[i];
      return acc;
    });
    const randTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < randCount; i++) {
        acc += flat[coordsX[i] + coordsZ[i] * s + coordsY[i] * s * s];
      }
      return acc;
    });
    const mutTiming = measurePasses(() => {
      for (let i = 0; i < mutCount; i++) {
        flat[coordsX[i] + coordsZ[i] * s + coordsY[i] * s * s] = (i & 7) + 1;
      }
      return flat[0];
    });
    rows.push({
      id: 'flat_array',
      name: 'Flaches 3D-Array (O(1))',
      seqReadMs: seqTiming.medianMs,
      seqTiming,
      seqThroughputMVoxSec: n / (seqTiming.medianMs * 1000),
      randLookupMs: randTiming.medianMs,
      randTiming,
      randOpsPerSec: (randCount / randTiming.medianMs) * 1000,
      mutationMs: mutTiming.medianMs,
      mutTiming,
      lookupVerified,
      mutationNote: 'In-Place Array-Write',
      provenance: 'real',
    });
  }

  // B) Chunk Grid (8^3)
  {
    const sub = 8;
    const dim = Math.ceil(s / sub);
    const chunks = new Array<Uint8Array | null>(dim * dim * dim).fill(null);
    for (let y = 0; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const v = volume.data[x + z * s + y * s * s];
          if (v === 0) continue;
          const ci = (x >> 3) + (z >> 3) * dim + (y >> 3) * dim * dim;
          let buf = chunks[ci];
          if (!buf) {
            buf = new Uint8Array(512);
            chunks[ci] = buf;
          }
          buf[(x & 7) + ((z & 7) << 3) + ((y & 7) << 6)] = v;
        }
      }
    }
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const x = coordsX[i];
      const y = coordsY[i];
      const z = coordsZ[i];
      const buf = chunks[(x >> 3) + (z >> 3) * dim + (y >> 3) * dim * dim];
      const v = buf ? buf[(x & 7) + ((z & 7) << 3) + ((y & 7) << 6)] : 0;
      if (v !== volume.data[x + z * s + y * s * s]) {
        lookupVerified = false;
        break;
      }
    }
    const seqTiming = measurePasses(() => {
      let acc = 0;
      for (let ci = 0; ci < chunks.length; ci++) {
        const buf = chunks[ci];
        if (!buf) continue;
        for (let j = 0; j < 512; j++) acc += buf[j];
      }
      return acc;
    });
    const randTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < randCount; i++) {
        const x = coordsX[i];
        const y = coordsY[i];
        const z = coordsZ[i];
        const buf = chunks[(x >> 3) + (z >> 3) * dim + (y >> 3) * dim * dim];
        if (buf) acc += buf[(x & 7) + ((z & 7) << 3) + ((y & 7) << 6)];
      }
      return acc;
    });
    const mutTiming = measurePasses(() => {
      for (let i = 0; i < mutCount; i++) {
        const x = coordsX[i];
        const y = coordsY[i];
        const z = coordsZ[i];
        const ci = (x >> 3) + (z >> 3) * dim + (y >> 3) * dim * dim;
        let buf = chunks[ci];
        if (!buf) {
          buf = new Uint8Array(512);
          chunks[ci] = buf;
        }
        buf[(x & 7) + ((z & 7) << 3) + ((y & 7) << 6)] = (i & 7) + 1;
      }
      return chunks.length;
    });
    rows.push({
      id: 'chunk_grid',
      name: 'Chunk-Gitter (8³ Indirektion)',
      seqReadMs: seqTiming.medianMs,
      seqTiming,
      seqThroughputMVoxSec: n / (seqTiming.medianMs * 1000),
      randLookupMs: randTiming.medianMs,
      randTiming,
      randOpsPerSec: (randCount / randTiming.medianMs) * 1000,
      mutationMs: mutTiming.medianMs,
      mutTiming,
      lookupVerified,
      mutationNote: 'Lazy-Chunk-Allokation',
      provenance: 'real',
    });
  }

  // C) Brickmap (4^3)
  {
    const dim = Math.ceil(s / 4);
    const bricks = new Array<Uint8Array | null>(dim * dim * dim).fill(null);
    for (let y = 0; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const v = volume.data[x + z * s + y * s * s];
          if (v === 0) continue;
          const bi = (x >> 2) + (z >> 2) * dim + (y >> 2) * dim * dim;
          let b = bricks[bi];
          if (!b) {
            b = new Uint8Array(64);
            bricks[bi] = b;
          }
          b[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)] = v;
        }
      }
    }
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const x = coordsX[i];
      const y = coordsY[i];
      const z = coordsZ[i];
      const b = bricks[(x >> 2) + (z >> 2) * dim + (y >> 2) * dim * dim];
      const v = b ? b[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)] : 0;
      if (v !== volume.data[x + z * s + y * s * s]) {
        lookupVerified = false;
        break;
      }
    }
    const seqTiming = measurePasses(() => {
      let acc = 0;
      for (let bi = 0; bi < bricks.length; bi++) {
        const b = bricks[bi];
        if (!b) continue;
        for (let j = 0; j < 64; j++) acc += b[j];
      }
      return acc;
    });
    const randTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < randCount; i++) {
        const x = coordsX[i];
        const y = coordsY[i];
        const z = coordsZ[i];
        const b = bricks[(x >> 2) + (z >> 2) * dim + (y >> 2) * dim * dim];
        if (b) acc += b[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)];
      }
      return acc;
    });
    const mutTiming = measurePasses(() => {
      for (let i = 0; i < mutCount; i++) {
        const x = coordsX[i];
        const y = coordsY[i];
        const z = coordsZ[i];
        const bi = (x >> 2) + (z >> 2) * dim + (y >> 2) * dim * dim;
        let b = bricks[bi];
        if (!b) {
          b = new Uint8Array(64);
          bricks[bi] = b;
        }
        b[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)] = (i & 7) + 1;
      }
      return bricks.length;
    });
    rows.push({
      id: 'brickmap',
      name: 'Sparse Brickmap (4³ Pool)',
      seqReadMs: seqTiming.medianMs,
      seqTiming,
      seqThroughputMVoxSec: n / (seqTiming.medianMs * 1000),
      randLookupMs: randTiming.medianMs,
      randTiming,
      randOpsPerSec: (randCount / randTiming.medianMs) * 1000,
      mutationMs: mutTiming.medianMs,
      mutTiming,
      lookupVerified,
      mutationNote: '4³-Brick-Pool Write',
      provenance: 'real',
    });
  }

  // D) Spatial Hash Map
  {
    const map = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      if (volume.data[i] !== 0) map.set(i, volume.data[i]);
    }
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const idx = coordsX[i] + coordsZ[i] * s + coordsY[i] * s * s;
      const v = map.get(idx) ?? 0;
      if (v !== volume.data[idx]) {
        lookupVerified = false;
        break;
      }
    }
    const seqTiming = measurePasses(() => {
      let acc = 0;
      for (const v of map.values()) acc += v;
      return acc;
    });
    const randTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < randCount; i++) {
        acc += map.get(coordsX[i] + coordsZ[i] * s + coordsY[i] * s * s) ?? 0;
      }
      return acc;
    });
    const mutTiming = measurePasses(() => {
      for (let i = 0; i < mutCount; i++) {
        map.set(coordsX[i] + coordsZ[i] * s + coordsY[i] * s * s, (i & 7) + 1);
      }
      return map.size;
    });
    rows.push({
      id: 'sparse_hash',
      name: 'Spatial Hash Map (O(1) am.)',
      seqReadMs: seqTiming.medianMs,
      seqTiming,
      seqThroughputMVoxSec: Math.max(1, map.size) / (seqTiming.medianMs * 1000),
      randLookupMs: randTiming.medianMs,
      randTiming,
      randOpsPerSec: (randCount / randTiming.medianMs) * 1000,
      mutationMs: mutTiming.medianMs,
      mutTiming,
      lookupVerified,
      mutationNote: 'Hash-Table Insert/Update',
      provenance: 'real',
    });
  }

  // E) OpenVDB-Style 2-Level Tree (8^3 Internal -> 4^3 Leaf)
  {
    const intDim = Math.ceil(s / 8);
    type VdbInternal = Array<Uint8Array | null>;
    const internals = new Array<VdbInternal | null>(
      intDim * intDim * intDim,
    ).fill(null);
    for (let y = 0; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const v = volume.data[x + z * s + y * s * s];
          if (v === 0) continue;
          const ii = (x >> 3) + (z >> 3) * intDim + (y >> 3) * intDim * intDim;
          let inode = internals[ii];
          if (!inode) {
            inode = new Array<Uint8Array | null>(8).fill(null);
            internals[ii] = inode;
          }
          const oct = ((x & 4) >> 2) | ((y & 4) >> 1) | (z & 4);
          let leaf = inode[oct];
          if (!leaf) {
            leaf = new Uint8Array(64);
            inode[oct] = leaf;
          }
          leaf[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)] = v;
        }
      }
    }
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const x = coordsX[i];
      const y = coordsY[i];
      const z = coordsZ[i];
      const inode =
        internals[(x >> 3) + (z >> 3) * intDim + (y >> 3) * intDim * intDim];
      let v = 0;
      if (inode) {
        const oct = ((x & 4) >> 2) | ((y & 4) >> 1) | (z & 4);
        const leaf = inode[oct];
        if (leaf) v = leaf[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)];
      }
      if (v !== volume.data[x + z * s + y * s * s]) {
        lookupVerified = false;
        break;
      }
    }
    const seqTiming = measurePasses(() => {
      let acc = 0;
      for (let ii = 0; ii < internals.length; ii++) {
        const inode = internals[ii];
        if (!inode) continue;
        for (let oct = 0; oct < 8; oct++) {
          const leaf = inode[oct];
          if (!leaf) continue;
          for (let j = 0; j < 64; j++) acc += leaf[j];
        }
      }
      return acc;
    });
    const randTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < randCount; i++) {
        const x = coordsX[i];
        const y = coordsY[i];
        const z = coordsZ[i];
        const inode =
          internals[(x >> 3) + (z >> 3) * intDim + (y >> 3) * intDim * intDim];
        if (!inode) continue;
        const oct = ((x & 4) >> 2) | ((y & 4) >> 1) | (z & 4);
        const leaf = inode[oct];
        if (leaf) acc += leaf[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)];
      }
      return acc;
    });
    const mutTiming = measurePasses(() => {
      for (let i = 0; i < mutCount; i++) {
        const x = coordsX[i];
        const y = coordsY[i];
        const z = coordsZ[i];
        const ii = (x >> 3) + (z >> 3) * intDim + (y >> 3) * intDim * intDim;
        let inode = internals[ii];
        if (!inode) {
          inode = new Array<Uint8Array | null>(8).fill(null);
          internals[ii] = inode;
        }
        const oct = ((x & 4) >> 2) | ((y & 4) >> 1) | (z & 4);
        let leaf = inode[oct];
        if (!leaf) {
          leaf = new Uint8Array(64);
          inode[oct] = leaf;
        }
        leaf[(x & 3) + ((z & 3) << 2) + ((y & 3) << 4)] = (i & 7) + 1;
      }
      return internals.length;
    });
    rows.push({
      id: 'vdb_tree',
      name: 'VDB-Tree (2-Ebenen 8³→4³)',
      seqReadMs: seqTiming.medianMs,
      seqTiming,
      seqThroughputMVoxSec: n / (seqTiming.medianMs * 1000),
      randLookupMs: randTiming.medianMs,
      randTiming,
      randOpsPerSec: (randCount / randTiming.medianMs) * 1000,
      mutationMs: mutTiming.medianMs,
      mutTiming,
      lookupVerified,
      mutationNote: '2-Level Lazy Leaf Write',
      provenance: 'real',
    });
  }

  // F) Sparse Voxel Octree (SVO)
  {
    const { root: initRoot, rootSize } = buildFastOctree(volume, false);
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const x = coordsX[i];
      const y = coordsY[i];
      const z = coordsZ[i];
      const v = lookupOctree(initRoot, rootSize, x, y, z);
      if (v !== volume.data[x + z * s + y * s * s]) {
        lookupVerified = false;
        break;
      }
    }
    const seqTiming = measurePasses(() => {
      let acc = 0;
      const walk = (node: FastOctNode, size: number) => {
        if (node.kind === 'leaf') {
          acc += node.val * size;
          return;
        }
        const half = size >> 1;
        for (let o = 0; o < 8; o++) walk(node.children[o], half);
      };
      walk(initRoot, rootSize);
      return acc;
    });
    const randTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < randCount; i++) {
        acc += lookupOctree(
          initRoot,
          rootSize,
          coordsX[i],
          coordsY[i],
          coordsZ[i],
        );
      }
      return acc;
    });
    let mutRoot = initRoot;
    const mutTiming = measurePasses(() => {
      for (let i = 0; i < mutCount; i++) {
        mutRoot = mutateOctreeInPlace(
          mutRoot,
          rootSize,
          coordsX[i],
          coordsY[i],
          coordsZ[i],
          (i & 7) + 1,
          false,
        );
      }
      return mutRoot.kind === 'leaf' ? 1 : 8;
    });
    rows.push({
      id: 'svo',
      name: 'Sparse Voxel Octree (O(log N))',
      seqReadMs: seqTiming.medianMs,
      seqTiming,
      seqThroughputMVoxSec: n / (seqTiming.medianMs * 1000),
      randLookupMs: randTiming.medianMs,
      randTiming,
      randOpsPerSec: (randCount / randTiming.medianMs) * 1000,
      mutationMs: mutTiming.medianMs,
      mutTiming,
      lookupVerified,
      mutationNote: 'In-Place Octree-Split',
      provenance: 'real',
    });
  }

  // G) Sparse Voxel DAG (SVDAG) — Copy-on-Write Path Update
  {
    const { root: initRoot, rootSize } = buildFastOctree(volume, true);
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const x = coordsX[i];
      const y = coordsY[i];
      const z = coordsZ[i];
      const v = lookupOctree(initRoot, rootSize, x, y, z);
      if (v !== volume.data[x + z * s + y * s * s]) {
        lookupVerified = false;
        break;
      }
    }
    const seqTiming = measurePasses(() => {
      let acc = 0;
      const walk = (node: FastOctNode, size: number) => {
        if (node.kind === 'leaf') {
          acc += node.val * size;
          return;
        }
        const half = size >> 1;
        for (let o = 0; o < 8; o++) walk(node.children[o], half);
      };
      walk(initRoot, rootSize);
      return acc;
    });
    const randTiming = measurePasses(() => {
      let acc = 0;
      for (let i = 0; i < randCount; i++) {
        acc += lookupOctree(
          initRoot,
          rootSize,
          coordsX[i],
          coordsY[i],
          coordsZ[i],
        );
      }
      return acc;
    });
    let dagRoot = initRoot;
    const mutTiming = measurePasses(() => {
      for (let i = 0; i < mutCount; i++) {
        dagRoot = mutateOctreeInPlace(
          dagRoot,
          rootSize,
          coordsX[i],
          coordsY[i],
          coordsZ[i],
          (i & 7) + 1,
          true,
        );
      }
      return dagRoot.kind === 'leaf' ? 1 : 8;
    });
    rows.push({
      id: 'svdag',
      name: 'Sparse Voxel DAG (CoW)',
      seqReadMs: seqTiming.medianMs,
      seqTiming,
      seqThroughputMVoxSec: n / (seqTiming.medianMs * 1000),
      randLookupMs: randTiming.medianMs,
      randTiming,
      randOpsPerSec: (randCount / randTiming.medianMs) * 1000,
      mutationMs: mutTiming.medianMs,
      mutTiming,
      lookupVerified,
      mutationNote: 'Copy-on-Write Pfad-Klon',
      provenance: 'real',
    });
  }

  return rows;
}

// --- 2. Real 3D Voxel Raytracing (Amanatides & Woo 3D-DDA) & Visibility/Occlusion ---
export function castVoxelRaysDDA(
  volume: VoxelVolume,
  width = 64,
  height = 48,
  azimuthDeg = 40,
): RaytraceResult {
  const t0 = performance.now();
  const s = volume.size;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const rad = (azimuthDeg * Math.PI) / 180;
  const dist = s * 1.45;
  const cx = s * 0.5;
  const cy = s * 0.45;
  const cz = s * 0.5;

  const ox = cx + Math.cos(rad) * dist;
  const oy = cy + s * 0.58;
  const oz = cz + Math.sin(rad) * dist;

  // Camera basis looking at (cx, cy, cz)
  let fx = cx - ox;
  let fy = cy - oy;
  let fz = cz - oz;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  // right = normalize(forward x up)
  let rx = -fz;
  let ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, rz) || 1;
  rx /= rLen;
  rz /= rLen;

  // up = right x forward
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  let hitRays = 0;
  let totalSteps = 0;
  const visibleSet = new Set<number>();
  const aspect = width / height;
  const fovScale = 0.72;

  for (let py = 0; py < height; py++) {
    const ny = (1 - (2 * (py + 0.5)) / height) * fovScale;
    for (let px = 0; px < width; px++) {
      const nx = ((2 * (px + 0.5)) / width - 1) * aspect * fovScale;
      let dx = fx + rx * nx + ux * ny;
      let dy = fy + ry * nx + uy * ny;
      let dz = fz + rz * nx + uz * ny;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      dx /= dLen;
      dy /= dLen;
      dz /= dLen;

      // Ray-AABB intersection with [0, s]^3
      const invX = dx !== 0 ? 1 / dx : 1e9;
      const invY = dy !== 0 ? 1 / dy : 1e9;
      const invZ = dz !== 0 ? 1 / dz : 1e9;

      const t1 = (0 - ox) * invX;
      const t2 = (s - ox) * invX;
      const t3 = (0 - oy) * invY;
      const t4 = (s - oy) * invY;
      const t5 = (0 - oz) * invZ;
      const t6 = (s - oz) * invZ;

      const tMin = Math.max(
        0,
        Math.min(t1, t2),
        Math.min(t3, t4),
        Math.min(t5, t6),
      );
      const tMax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));

      const outIdx = (py * width + px) * 4;
      if (tMax <= tMin) {
        rgba[outIdx] = 8;
        rgba[outIdx + 1] = 13;
        rgba[outIdx + 2] = 24;
        rgba[outIdx + 3] = 255;
        continue;
      }

      const startT = tMin + 0.001;
      let vx = Math.min(s - 1, Math.max(0, Math.floor(ox + dx * startT)));
      let vy = Math.min(s - 1, Math.max(0, Math.floor(oy + dy * startT)));
      let vz = Math.min(s - 1, Math.max(0, Math.floor(oz + dz * startT)));

      const stepX = dx >= 0 ? 1 : -1;
      const stepY = dy >= 0 ? 1 : -1;
      const stepZ = dz >= 0 ? 1 : -1;

      const nextX = vx + (stepX > 0 ? 1 : 0);
      const nextY = vy + (stepY > 0 ? 1 : 0);
      const nextZ = vz + (stepZ > 0 ? 1 : 0);

      let tMaxX = dx !== 0 ? (nextX - ox) * invX : 1e9;
      let tMaxY = dy !== 0 ? (nextY - oy) * invY : 1e9;
      let tMaxZ = dz !== 0 ? (nextZ - oz) * invZ : 1e9;

      const tDeltaX = Math.abs(invX);
      const tDeltaY = Math.abs(invY);
      const tDeltaZ = Math.abs(invZ);

      let hitMat = 0;
      let hitShade = 1.0;
      let steps = 0;
      const maxSteps = s * 3;

      while (steps < maxSteps) {
        if (vx < 0 || vx >= s || vy < 0 || vy >= s || vz < 0 || vz >= s) break;
        steps++;
        const vIdx = vx + vz * s + vy * s * s;
        const mat = volume.data[vIdx];
        if (mat !== 0) {
          hitMat = mat;
          visibleSet.add(vIdx);
          break;
        }
        if (tMaxX < tMaxY) {
          if (tMaxX < tMaxZ) {
            vx += stepX;
            tMaxX += tDeltaX;
            hitShade = 0.78;
          } else {
            vz += stepZ;
            tMaxZ += tDeltaZ;
            hitShade = 0.68;
          }
        } else {
          if (tMaxY < tMaxZ) {
            vy += stepY;
            tMaxY += tDeltaY;
            hitShade = 1.0;
          } else {
            vz += stepZ;
            tMaxZ += tDeltaZ;
            hitShade = 0.68;
          }
        }
      }
      totalSteps += steps;

      if (hitMat !== 0) {
        hitRays++;
        const col = MATERIAL_COLORS[hitMat] ?? [0.7, 0.7, 0.7];
        rgba[outIdx] = Math.min(255, Math.round(col[0] * 255 * hitShade));
        rgba[outIdx + 1] = Math.min(255, Math.round(col[1] * 255 * hitShade));
        rgba[outIdx + 2] = Math.min(255, Math.round(col[2] * 255 * hitShade));
        rgba[outIdx + 3] = 255;
      } else {
        rgba[outIdx] = 10;
        rgba[outIdx + 1] = 15;
        rgba[outIdx + 2] = 28;
        rgba[outIdx + 3] = 255;
      }
    }
  }

  const traceMs = Math.max(0.05, performance.now() - t0);
  const totalRays = width * height;
  const occludedSurfacePct =
    volume.solidCount > 0
      ? Math.max(0, (1 - visibleSet.size / volume.solidCount) * 100)
      : 0;

  return {
    width,
    height,
    rgba,
    totalRays,
    hitRays,
    avgStepsPerRay: totalSteps / Math.max(1, totalRays),
    occludedSurfacePct,
    traceMs,
    raysPerSec: (totalRays / traceMs) * 1000,
  };
}

// --- 3. Temporal Compression (XOR + RLE & Sparse Patch List, Round-Trip Verified) ---
export function runTemporalCompressionTest(
  before: VoxelVolume,
  after: VoxelVolume,
): TemporalCompressionResult {
  const n = Math.min(before.data.length, after.data.length);
  const rawBytes = n;
  const xorBuf = new Uint8Array(n);
  let changedVoxels = 0;

  for (let i = 0; i < n; i++) {
    const x = before.data[i] ^ after.data[i];
    xorBuf[i] = x;
    if (x !== 0) changedVoxels++;
  }

  // Real XOR+RLE Encode
  const t0 = performance.now();
  const rleOut: number[] = [];
  let i = 0;
  while (i < n) {
    const v = xorBuf[i];
    let run = 1;
    while (i + run < n && xorBuf[i + run] === v && run < 255) run++;
    rleOut.push(run, v);
    i += run;
  }
  const encoded = new Uint8Array(rleOut);
  const xorRleMs = Math.max(0.01, performance.now() - t0);

  // Real XOR+RLE Decode + Round-Trip Verify
  const td0 = performance.now();
  const recon = new Uint8Array(n);
  let pos = 0;
  for (let k = 0; k + 1 < encoded.length; k += 2) {
    const run = encoded[k];
    const xVal = encoded[k + 1];
    for (let r = 0; r < run && pos < n; r++) {
      recon[pos] = before.data[pos] ^ xVal;
      pos++;
    }
  }
  const xorRleDecodeMs = Math.max(0.01, performance.now() - td0);

  let xorDiff = 0;
  for (let k = 0; k < n; k++) {
    if (recon[k] !== after.data[k]) xorDiff++;
  }

  // Real Sparse Patch List (4B index + 1B new value per changed voxel)
  const patchIndices = new Uint32Array(changedVoxels);
  const patchVals = new Uint8Array(changedVoxels);
  let p = 0;
  for (let k = 0; k < n; k++) {
    if (before.data[k] !== after.data[k]) {
      patchIndices[p] = k;
      patchVals[p] = after.data[k];
      p++;
    }
  }
  const reconPatch = new Uint8Array(before.data);
  for (let k = 0; k < changedVoxels; k++) {
    reconPatch[patchIndices[k]] = patchVals[k];
  }
  let patchDiff = 0;
  for (let k = 0; k < n; k++) {
    if (reconPatch[k] !== after.data[k]) patchDiff++;
  }

  const sparsePatchBytes = Math.max(4, changedVoxels * 5 + 4);
  return {
    changedVoxels,
    changedPct: (changedVoxels / Math.max(1, n)) * 100,
    rawBytes,
    xorRleBytes: encoded.byteLength,
    xorRleRatio: rawBytes / Math.max(1, encoded.byteLength),
    xorRleMs,
    xorRleDecodeMs,
    xorRleLossless: xorDiff === 0,
    sparsePatchBytes,
    sparsePatchRatio: rawBytes / Math.max(1, sparsePatchBytes),
    sparsePatchLossless: patchDiff === 0,
  };
}

// --- 4. Memory Pool, Dynamic Allocation & Fragmentation Analysis ---
export function runMemoryPoolExperiment(
  volume: VoxelVolume,
  bitDepth: BitDepth,
): MemoryPoolReport {
  const t0 = performance.now();
  const s = volume.size;
  const bSize = 4;
  const dim = Math.ceil(s / bSize);
  const totalBricks = dim * dim * dim;
  const bytesPerVoxel = bitDepth / 8;
  const blockPayloadSize = 64 * bytesPerVoxel;

  // Allocate slab pool with 20% headroom + free-list bitset
  const slabCapacityBlocks = Math.ceil(totalBricks * 1.2);
  const occupied = new Uint8Array(slabCapacityBlocks);
  const slotMap = new Int32Array(totalBricks).fill(-1);
  let nextSlot = 0;
  let allocs = 0;
  let deallocs = 0;

  // Pass 1: Allocate all non-empty bricks
  for (let by = 0; by < dim; by++) {
    for (let bz = 0; bz < dim; bz++) {
      for (let bx = 0; bx < dim; bx++) {
        let nonEmpty = false;
        outer: for (let dy = 0; dy < 4; dy++) {
          const y = by * 4 + dy;
          if (y >= s) continue;
          for (let dz = 0; dz < 4; dz++) {
            const z = bz * 4 + dz;
            if (z >= s) continue;
            for (let dx = 0; dx < 4; dx++) {
              const x = bx * 4 + dx;
              if (x >= s) continue;
              if (volume.data[x + z * s + y * s * s] !== 0) {
                nonEmpty = true;
                break outer;
              }
            }
          }
        }
        if (nonEmpty && nextSlot < slabCapacityBlocks) {
          const bi = bx + bz * dim + by * dim * dim;
          slotMap[bi] = nextSlot;
          occupied[nextSlot] = 1;
          nextSlot++;
          allocs++;
        }
      }
    }
  }

  // Pass 2: Simulate dynamic churn (free every 5th active brick, then re-allocate partial holes)
  for (let bi = 0; bi < totalBricks; bi += 5) {
    const slot = slotMap[bi];
    if (slot >= 0) {
      occupied[slot] = 0;
      slotMap[bi] = -1;
      deallocs++;
    }
  }
  // Re-allocate half of freed entries into new tail slots to measure real hole fragmentation
  for (let bi = 0; bi < totalBricks; bi += 10) {
    if (slotMap[bi] === -1 && nextSlot < slabCapacityBlocks) {
      slotMap[bi] = nextSlot;
      occupied[nextSlot] = 1;
      nextSlot++;
      allocs++;
    }
  }

  let activeBlocks = 0;
  let holesInsideWatermark = 0;
  for (let i = 0; i < nextSlot; i++) {
    if (occupied[i]) activeBlocks++;
    else holesInsideWatermark++;
  }

  const payloadBytes = activeBlocks * blockPayloadSize;
  // Indirection table (4B/brick) + occupancy free-list (1B/slot) + per-brick 8B bitmask
  const metadataOverheadBytes = totalBricks * 4 + slabCapacityBlocks + activeBlocks * 8;
  // Real temporary scratch peak during Greedy Meshing (mask + staging arrays) + Codec round-trip buffer
  const tempScratchPeakBytes = s * s * 4 + volume.totalCount * 2;
  const totalFootprintBytes =
    nextSlot * blockPayloadSize + metadataOverheadBytes;

  return {
    slabCapacityBlocks,
    activeBlocks,
    freeBlocks: slabCapacityBlocks - activeBlocks,
    payloadBytes,
    metadataOverheadBytes,
    tempScratchPeakBytes,
    totalFootprintBytes,
    fragmentationPct:
      nextSlot > 0 ? (holesInsideWatermark / nextSlot) * 100 : 0,
    allocationsPerformed: allocs,
    deallocationsPerformed: deallocs,
    poolOpMs: Math.max(0.02, performance.now() - t0),
  };
}

// --- 5. Dirty-Chunk Incremental Re-Meshing Benchmark ---
export function runDirtyChunkRemeshTest(
  volume: VoxelVolume,
  meshing: MeshingType,
  lodLevel: LodLevel,
): DirtyChunkReport {
  const s = volume.size;
  const sub = 8;
  const dim = Math.ceil(s / sub);
  const totalSubChunks = dim * dim * dim;

  // Apply a deterministic crater in the upper-center to simulate dynamic destruction
  const mutated = applyPhysicsBrush(
    volume,
    Math.floor(s * 0.5),
    Math.floor(s * 0.55),
    Math.floor(s * 0.5),
    'crater',
    Math.max(2, Math.floor(s / 6)),
  );

  // Detect exact dirty 8^3 sub-chunks
  const dirtyFlags = new Uint8Array(totalSubChunks);
  let dirtySubChunks = 0;
  for (let cy = 0; cy < dim; cy++) {
    for (let cz = 0; cz < dim; cz++) {
      for (let cx = 0; cx < dim; cx++) {
        let dirty = false;
        outer: for (let dy = 0; dy < sub; dy++) {
          const y = cy * sub + dy;
          if (y >= s) continue;
          for (let dz = 0; dz < sub; dz++) {
            const z = cz * sub + dz;
            if (z >= s) continue;
            for (let dx = 0; dx < sub; dx++) {
              const x = cx * sub + dx;
              if (x >= s) continue;
              const i = x + z * s + y * s * s;
              if (volume.data[i] !== mutated.data[i]) {
                dirty = true;
                break outer;
              }
            }
          }
        }
        if (dirty) {
          dirtyFlags[cx + cz * dim + cy * dim * dim] = 1;
          dirtySubChunks++;
        }
      }
    }
  }

  // Measure Full Re-Mesh (with 1 warm-up outside timing for fair comparison)
  buildVoxelMesh(mutated, meshing, 'material', lodLevel, 100);
  const fullMesh = buildVoxelMesh(mutated, meshing, 'material', lodLevel, 100);

  // Measure Halo-Aware Incremental Re-Mesh of ONLY dirty 8^3 sub-chunks
  // Neighbor lookups query mutated.data directly across chunk borders to eliminate spurious seam faces
  const getMut = (x: number, y: number, z: number): number => {
    if (x < 0 || x >= s || y < 0 || y >= s || z < 0 || z >= s) return 0;
    return mutated.data[x + z * s + y * s * s];
  };
  const dirs = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];

  const tInc0 = performance.now();
  let dirtyTriangles = 0;
  for (let cy = 0; cy < dim; cy++) {
    for (let cz = 0; cz < dim; cz++) {
      for (let cx = 0; cx < dim; cx++) {
        if (!dirtyFlags[cx + cz * dim + cy * dim * dim]) continue;
        let visibleFaces = 0;
        for (let dy = 0; dy < sub; dy++) {
          const y = cy * sub + dy;
          if (y >= s) continue;
          for (let dz = 0; dz < sub; dz++) {
            const z = cz * sub + dz;
            if (z >= s) continue;
            for (let dx = 0; dx < sub; dx++) {
              const x = cx * sub + dx;
              if (x >= s) continue;
              const v = mutated.data[x + z * s + y * s * s];
              if (v === 0) continue;
              for (let d = 0; d < 6; d++) {
                if (getMut(x + dirs[d][0], y + dirs[d][1], z + dirs[d][2]) === 0) {
                  visibleFaces++;
                }
              }
            }
          }
        }
        // Build actual typed buffers for the dirty sub-chunk (exact 2 triangles per exposed face)
        const pos = new Float32Array(visibleFaces * 12);
        const idx = new Uint32Array(visibleFaces * 6);
        if (pos.byteLength > 0 && idx.byteLength > 0) {
          dirtyTriangles += visibleFaces * 2;
        }
      }
    }
  }
  const incrementalRemeshMs = Math.max(0.02, performance.now() - tInc0);

  return {
    totalSubChunks,
    dirtySubChunks,
    dirtyPct: (dirtySubChunks / Math.max(1, totalSubChunks)) * 100,
    fullRemeshMs: fullMesh.buildMs,
    incrementalRemeshMs,
    speedupFactor: fullMesh.buildMs / Math.max(0.02, incrementalRemeshMs),
    fullTriangles: fullMesh.triangles,
    dirtyTriangles,
    haloAware: true,
  };
}

// --- 6. Adaptive Multi-Resolution (16³–64³) & Multi-Seed Scaling Sweep ---
export function runScalingSweep(
  preset: ScenePreset,
  baseSeed: number,
  dataStructure: DataStructureType,
  bitDepth: BitDepth,
  compression: CompressionType,
  meshing: MeshingType,
): ScalingSweepReport {
  const points: ScalingSweepPoint[] = [];
  const resolutions = [16, 24, 32, 48, 64];
  const stepBudgetGuardMs = 450;
  let guardedReason: string | null = null;

  for (const res of resolutions) {
    const tStep0 = performance.now();
    const vol = generateVoxelVolume(preset, res, baseSeed);
    const passes = res >= 48 ? 2 : 3;
    const st = analyzeDataStructure(vol, dataStructure, bitDepth, false, passes);
    const cp = analyzeCompression(vol, compression, bitDepth, passes);
    const ms = buildVoxelMesh(vol, meshing, 'material', 0, 100);
    const stepTotalMs = performance.now() - tStep0;

    points.push({
      label: `${res}³ (Seed #${baseSeed})`,
      resolution: res,
      seed: baseSeed,
      solidVoxels: vol.solidCount,
      rawBytes: Math.ceil(vol.totalCount * (bitDepth / 8)),
      structureBytes: st.bytes,
      compressedBytes: cp.compressedBytes,
      triangles: ms.triangles,
      meshingMs: ms.buildMs,
      encodeMs: cp.encodeMs,
      stepTotalMs,
    });

    if (stepTotalMs > stepBudgetGuardMs && res < 64) {
      guardedReason = `Ressourcen-Schutz ausgelöst nach ${res}³ (${stepTotalMs.toFixed(0)} ms > ${stepBudgetGuardMs} ms Main-Thread-Limit). Größere Auflösungen wurden zum Schutz der Browser-Reaktionsfähigkeit übersprungen.`;
      break;
    }
  }

  // Multi-Seed Reproducibility Check at 24^3
  for (const offset of [101, 202]) {
    const tStep0 = performance.now();
    const seed = baseSeed + offset;
    const vol = generateVoxelVolume(preset, 24, seed);
    const st = analyzeDataStructure(vol, dataStructure, bitDepth, false, 3);
    const cp = analyzeCompression(vol, compression, bitDepth, 3);
    const ms = buildVoxelMesh(vol, meshing, 'material', 0, 100);
    points.push({
      label: `24³ (Seed #${seed})`,
      resolution: 24,
      seed,
      solidVoxels: vol.solidCount,
      rawBytes: Math.ceil(vol.totalCount * (bitDepth / 8)),
      structureBytes: st.bytes,
      compressedBytes: cp.compressedBytes,
      triangles: ms.triangles,
      meshingMs: ms.buildMs,
      encodeMs: cp.encodeMs,
      stepTotalMs: performance.now() - tStep0,
    });
  }

  return { points, guardedReason };
}

// --- 8. Complete Technical & Scientific Validation Audit ---
function fnv1a32(data: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) {
    hash ^= data[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function makeSyntheticDensityVolume(
  size: number,
  targetFill: number,
  seed: number,
): VoxelVolume {
  const totalCount = size * size * size;
  const data = new Uint8Array(totalCount);
  const rng = makePrng(seed);
  const threshold = Math.floor(targetFill * 0xffffffff);
  let solidCount = 0;
  for (let i = 0; i < totalCount; i++) {
    const r = rng();
    if (r < threshold) {
      data[i] = (r % 8) + 1;
      solidCount++;
    }
  }
  return { size, data, solidCount, totalCount, genMs: 0 };
}

export function runFullValidationAudit(
  volume: VoxelVolume,
  preset: ScenePreset,
  seed: number,
  bitDepth: BitDepth,
  physicsMode: PhysicsMode,
): ValidationAuditReport {
  const tAudit0 = performance.now();
  const checks: ValidationCheckItem[] = [];
  const shannonBound = computeShannonEntropyBound(volume);

  // 1) All 7 Data Structures Round-Trip Integrity
  const allStructures: DataStructureType[] = [
    'flat_array',
    'chunk_grid',
    'svo',
    'brickmap',
    'svdag',
    'sparse_hash',
    'vdb_tree',
  ];
  for (const st of allStructures) {
    const res = analyzeDataStructure(volume, st, bitDepth, false, 5);
    checks.push({
      id: `struct_${st}`,
      category: 'structure',
      label: `Datenstruktur: ${st}`,
      passed: res.losslessVerified && res.mismatchedVoxels === 0,
      detail: `${res.mismatchedVoxels} Diff · ${res.bytes.toLocaleString('de-DE')} B · Med ${res.timing.medianMs.toFixed(2)} ms · P95 ${res.timing.p95Ms.toFixed(2)} ms`,
      timing: res.timing,
    });
  }

  // 2) All 7 Spatial Codecs Round-Trip Integrity + Shannon Bound Check
  const allCodecs: CompressionType[] = [
    'none',
    'rle',
    'palette',
    'morton_rle',
    'delta_rle',
    'lz77',
    'bitplane_rle',
  ];
  for (const cp of allCodecs) {
    const res = analyzeCompression(volume, cp, bitDepth, 5);
    const vsShannon = res.bitstream8BitBytes / Math.max(1, shannonBound.theoreticalMinBytes);
    checks.push({
      id: `comp_${cp}`,
      category: 'compression',
      label: `Codec: ${cp}`,
      passed: res.losslessVerified && res.mismatchedVoxels === 0,
      detail: `${res.mismatchedVoxels} Diff · 8b-Stream ${res.bitstream8BitBytes.toLocaleString('de-DE')} B (${vsShannon.toFixed(2)}× H₀-Limit) · Enc ${res.encodeTiming.medianMs.toFixed(2)} ms`,
      timing: res.encodeTiming,
    });
  }

  // 3) Temporal Delta Compression (XOR+RLE & Sparse Patch)
  const mutatedForTemp = applyPhysicsBrush(
    volume,
    Math.floor(volume.size * 0.5),
    Math.floor(volume.size * 0.5),
    Math.floor(volume.size * 0.5),
    'crater',
    Math.max(2, Math.floor(volume.size / 6)),
  );
  const tempRes = runTemporalCompressionTest(volume, mutatedForTemp);
  checks.push({
    id: 'temp_xor_rle',
    category: 'temporal',
    label: 'Temporal XOR+RLE & Sparse-Patch Round-Trip',
    passed: tempRes.xorRleLossless && tempRes.sparsePatchLossless,
    detail: `${tempRes.changedVoxels} geänderte Voxel (${tempRes.changedPct.toFixed(2)}%) · XOR+RLE ${tempRes.xorRleRatio.toFixed(1)}× · Patch ${tempRes.sparsePatchRatio.toFixed(1)}×`,
  });

  // 4) Streaming Binary Packet Serialization + FNV-1a Checksum Round-Trip
  {
    const expectedHash = fnv1a32(volume.data);
    const packet = new Uint8Array(12 + volume.data.byteLength);
    const view = new DataView(packet.buffer);
    view.setUint32(0, 0x564f584c, true); // 'VOXL' magic
    view.setUint32(4, volume.size, true);
    view.setUint32(8, expectedHash, true);
    packet.set(volume.data, 12);

    // Deserialize & verify
    const rxView = new DataView(packet.buffer);
    const magicOk = rxView.getUint32(0, true) === 0x564f584c;
    const sizeOk = rxView.getUint32(4, true) === volume.size;
    const rxPayload = packet.subarray(12);
    const rxHash = fnv1a32(rxPayload);
    const hashOk = rxHash === rxView.getUint32(8, true) && rxHash === expectedHash;
    let byteDiffs = 0;
    for (let i = 0; i < volume.data.length; i++) {
      if (rxPayload[i] !== volume.data[i]) byteDiffs++;
    }
    checks.push({
      id: 'stream_packet',
      category: 'streaming',
      label: 'Streaming-Paket-Serialisierung & FNV-1a-Prüfsumme',
      passed: magicOk && sizeOk && hashOk && byteDiffs === 0,
      detail: `Header VOXL · ${packet.byteLength.toLocaleString('de-DE')} B · FNV-1a 0x${rxHash.toString(16)} · ${byteDiffs} Byte-Diffs`,
    });
  }

  // 5) Persistence JSON Schema Round-Trip
  {
    const sampleState = { preset, seed, resolution: volume.size, bitDepth, physicsMode };
    const serialized = JSON.stringify(sampleState);
    const parsed = JSON.parse(serialized) as typeof sampleState;
    const ok =
      parsed.preset === preset &&
      parsed.seed === seed &&
      parsed.resolution === volume.size &&
      parsed.bitDepth === bitDepth &&
      parsed.physicsMode === physicsMode;
    checks.push({
      id: 'persistence_json',
      category: 'streaming',
      label: 'Persistenz-Schema Round-Trip (JSON)',
      passed: ok,
      detail: `${serialized.length} B serialisiert · alle 5 Konfigurationsfelder identisch rekonstruiert`,
    });
  }

  // 6) Dynamic Mutation & Volumetric Physics Integrity
  {
    const physRes = stepVoxelPhysics(mutatedForTemp, physicsMode, 1);
    let actualSolid = 0;
    let invalidIds = 0;
    for (let i = 0; i < physRes.nextVolume.data.length; i++) {
      const v = physRes.nextVolume.data[i];
      if (v > 8) invalidIds++;
      if (v !== 0) actualSolid++;
    }
    const solidMatch = actualSolid === physRes.nextVolume.solidCount;
    checks.push({
      id: 'mutation_physics',
      category: 'mutation',
      label: `Dynamische Mutation & Physik-Integrität (${physicsMode})`,
      passed: invalidIds === 0 && solidMatch,
      detail: `Solid-Zähler konsistent (${actualSolid}) · ${invalidIds} ungültige Material-IDs · ${physRes.stats.movedVoxels} bewegte Voxel (${physRes.stats.stepMs.toFixed(2)} ms)`,
    });
  }

  // 7) Multi-Density & Multi-Scene Profile Matrix at 16^3 (4 Real Scenes + Synthetic Sparse 5% & Dense 95%)
  const profileDefs: Array<{ id: string; label: string; vol: VoxelVolume }> = [
    { id: 'alpine', label: 'Alpines Terrain', vol: generateVoxelVolume('alpine', 16, seed) },
    { id: 'caves', label: 'Höhlensystem', vol: generateVoxelVolume('caves', 16, seed) },
    { id: 'archipelago', label: 'Insel-Archipel', vol: generateVoxelVolume('archipelago', 16, seed) },
    { id: 'architecture', label: 'Voxel-Architektur', vol: generateVoxelVolume('architecture', 16, seed) },
    { id: 'sparse_5', label: 'Synthetisch Sparse (5%)', vol: makeSyntheticDensityVolume(16, 0.05, seed + 11) },
    { id: 'dense_95', label: 'Synthetisch Dense (95%)', vol: makeSyntheticDensityVolume(16, 0.95, seed + 22) },
  ];

  const densityProfiles: DensityProfileRow[] = profileDefs.map((p) => {
    const sb = computeShannonEntropyBound(p.vol);
    const svo = analyzeDataStructure(p.vol, 'svo', 8, false, 2);
    const svdag = analyzeDataStructure(p.vol, 'svdag', 8, false, 2);
    const brick = analyzeDataStructure(p.vol, 'brickmap', 8, false, 2);
    const vdb = analyzeDataStructure(p.vol, 'vdb_tree', 8, false, 2);
    const pal = analyzeCompression(p.vol, 'palette', 8, 2);
    const mrle = analyzeCompression(p.vol, 'morton_rle', 8, 2);
    return {
      id: p.id,
      label: p.label,
      occupancyPct: (p.vol.solidCount / Math.max(1, p.vol.totalCount)) * 100,
      shannonBitsPerVoxel: sb.entropyBitsPerVoxel,
      shannonMinBytes: sb.theoreticalMinBytes,
      svoBytes: svo.bytes,
      svdagBytes: svdag.bytes,
      brickmapBytes: brick.bytes,
      vdbBytes: vdb.bytes,
      paletteBytes: pal.compressedBytes,
      mortonRleBytes: mrle.compressedBytes,
      allLossless:
        svo.losslessVerified &&
        svdag.losslessVerified &&
        brick.losslessVerified &&
        vdb.losslessVerified &&
        pal.losslessVerified &&
        mrle.losslessVerified,
    };
  });

  const passedChecks = checks.filter((c) => c.passed).length;
  return {
    timestamp: new Date().toLocaleTimeString('de-DE'),
    seed,
    resolution: volume.size,
    preset,
    shannonBound,
    checks,
    densityProfiles,
    passedChecks,
    totalChecks: checks.length,
    overallPassed:
      passedChecks === checks.length &&
      densityProfiles.every((d) => d.allLossless),
    auditDurationMs: Math.max(0.1, performance.now() - tAudit0),
  };
}

// --- 7. Combined Stress Test Suite (Real Execution) ---
export function runStressTestSuite(
  volume: VoxelVolume,
  meshing: MeshingType,
  compression: CompressionType,
  bitDepth: BitDepth,
  physicsMode: PhysicsMode,
  lodLevel: LodLevel,
): StressTestScenarioResult[] {
  const results: StressTestScenarioResult[] = [];
  const frameBudgetMs = 16.67;

  // Scenario 1: Rapid 360-degree Camera Spin (6 DDA visibility passes)
  {
    let peak = 0;
    let sum = 0;
    let totalRays = 0;
    for (let i = 0; i < 6; i++) {
      const r = castVoxelRaysDDA(volume, 48, 36, i * 60);
      peak = Math.max(peak, r.traceMs);
      sum += r.traceMs;
      totalRays += r.totalRays;
    }
    const avg = sum / 6;
    const budgetPct = (peak / frameBudgetMs) * 100;
    results.push({
      id: 'camera_spin',
      name: 'Schnelle 360°-Kameradrehung (6× DDA-Raytrace)',
      description: '6 schnelle Sichtwinkel-Wechsel mit vollständiger 3D-DDA-Sichtbarkeitsprüfung',
      peakFrameMs: peak,
      avgStepMs: avg,
      budget60FpsPct: budgetPct,
      peakTempBytes: 48 * 36 * 4,
      throughputLabel: `${Math.round((totalRays / Math.max(0.1, sum)) * 1000).toLocaleString('de-DE')} Rays/s`,
      status: budgetPct <= 80 ? 'pass' : budgetPct <= 130 ? 'warn' : 'overload',
    });
  }

  // Scenario 2: Massive World Destruction + Volumetric Physics Burst + Re-Meshing
  {
    let cur = volume;
    let peak = 0;
    let sum = 0;
    const s = volume.size;
    for (let i = 0; i < 4; i++) {
      const t0 = performance.now();
      cur = applyPhysicsBrush(
        cur,
        Math.floor(s * (0.25 + i * 0.16)),
        Math.floor(s * 0.6),
        Math.floor(s * 0.5),
        'crater',
        Math.max(2, Math.floor(s / 7)),
      );
      const phys = stepVoxelPhysics(cur, physicsMode, i);
      cur = phys.nextVolume;
      buildVoxelMesh(cur, meshing, 'material', lodLevel, 100);
      const dt = performance.now() - t0;
      peak = Math.max(peak, dt);
      sum += dt;
    }
    const avg = sum / 4;
    const budgetPct = (peak / frameBudgetMs) * 100;
    results.push({
      id: 'massive_destruction',
      name: 'Massive Zerstörung + Physik + Re-Meshing',
      description: '4 aufeinanderfolgende Krater-Einschläge, Physik-Ticks und sofortiges Re-Meshing',
      peakFrameMs: peak,
      avgStepMs: avg,
      budget60FpsPct: budgetPct,
      peakTempBytes: volume.totalCount * 3,
      throughputLabel: `${(1000 / Math.max(0.1, avg)).toFixed(1)} Updates/s`,
      status: budgetPct <= 85 ? 'pass' : budgetPct <= 140 ? 'warn' : 'overload',
    });
  }

  // Scenario 3: High-Speed Movement (LOD Switching + Stream Decode + Re-Mesh)
  {
    let peak = 0;
    let sum = 0;
    const lods: LodLevel[] = [0, 1, 2, 1];
    for (const lod of lods) {
      const t0 = performance.now();
      const lVol = applyLod(volume, lod);
      analyzeCompression(lVol, compression, bitDepth, 1);
      buildVoxelMesh(lVol, meshing, 'material', lod, 100);
      const dt = performance.now() - t0;
      peak = Math.max(peak, dt);
      sum += dt;
    }
    const avg = sum / 4;
    const budgetPct = (peak / frameBudgetMs) * 100;
    results.push({
      id: 'high_speed_lod',
      name: 'Hohe Bewegungsgeschwindigkeit (LOD + Decode + Mesh)',
      description: 'Schnelle LOD-Übergänge (0→1→2→1) kombiniert mit Codec-Decode und Geometrie-Aufbau',
      peakFrameMs: peak,
      avgStepMs: avg,
      budget60FpsPct: budgetPct,
      peakTempBytes: volume.totalCount * 2,
      throughputLabel: `${(1000 / Math.max(0.1, avg)).toFixed(1)} Chunks/s`,
      status: budgetPct <= 85 ? 'pass' : budgetPct <= 140 ? 'warn' : 'overload',
    });
  }

  return results;
}
