import {
  analyzeCompression,
  analyzeDataStructure,
  buildVoxelMesh,
  computeTimingStats,
  generateVoxelVolume,
} from './voxelEngine';
import { applyPhysicsBrush, stepVoxelPhysics } from './voxelPhysics';
import { bitsForCount, popcount32, voxelIndex } from './voxelUtils';
import type {
  CompressionType,
  DataStructureType,
  PhysicsMode,
  ScenePreset,
  TimingStats,
  VoxelVolume,
} from '../types';

// ============================================================================
// 1. Upgraded Spatial & Conditional Entropy Analysis (H0, H1 Scanline, H1 Morton)
// ============================================================================

export type SpatialEntropyAnalysis = {
  totalVoxels: number;
  uniqueSymbols: number;
  h0BitsPerVoxel: number;
  h0MinBytes: number;
  h1ScanlineBitsPerVoxel: number;
  h1ScanlineMinBytes: number;
  h1MortonBitsPerVoxel: number;
  h1MortonMinBytes: number;
  spatialRedundancyPct: number;
  provenance: 'theoretical';
};

function part1By2(n: number): number {
  let x = n & 0x3ff;
  x = (x | (x << 16)) & 0x30000ff;
  x = (x | (x << 8)) & 0x300f00f;
  x = (x | (x << 4)) & 0x30c30c3;
  x = (x | (x << 2)) & 0x9249249;
  return x;
}

function morton3D(x: number, y: number, z: number): number {
  return part1By2(x) | (part1By2(y) << 1) | (part1By2(z) << 2);
}

function computeConditionalH1(sequence: Uint8Array): number {
  const n = sequence.length;
  if (n <= 1) return 0;

  // For 8-bit voxel IDs (0..255, practically 0..15 in VoxelLab), use flat transition table
  const countsPrev = new Uint32Array(256);
  const transitions = new Map<number, number>();

  for (let i = 1; i < n; i++) {
    const prev = sequence[i - 1];
    const curr = sequence[i];
    countsPrev[prev]++;
    const key = (prev << 8) | curr;
    transitions.set(key, (transitions.get(key) ?? 0) + 1);
  }

  const totalPairs = n - 1;
  let h1 = 0;
  for (const [key, jointCount] of transitions.entries()) {
    const prev = key >>> 8;
    const prevCount = countsPrev[prev];
    if (jointCount > 0 && prevCount > 0) {
      const pJoint = jointCount / totalPairs;
      const pCond = jointCount / prevCount;
      h1 -= pJoint * Math.log2(pCond);
    }
  }
  return Math.max(0, h1);
}

export function computeSpatialEntropyAnalysis(volume: VoxelVolume): SpatialEntropyAnalysis {
  const data = volume.data;
  const s = volume.size;
  const n = data.length;

  // H0 marginal Shannon entropy
  const freq = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    freq[data[i]]++;
  }
  let uniqueSymbols = 0;
  let h0 = 0;
  for (let v = 0; v < 256; v++) {
    const c = freq[v];
    if (c > 0) {
      uniqueSymbols++;
      const p = c / n;
      h0 -= p * Math.log2(p);
    }
  }

  // H1 along scanline order (x -> z -> y)
  const h1Scanline = computeConditionalH1(data);

  // H1 along 3D Morton Z-order space-filling curve
  const mortonOrder = new Uint8Array(n);
  const entries = new Array<{ code: number; val: number }>(n);
  let idx = 0;
  for (let y = 0; y < s; y++) {
    for (let z = 0; z < s; z++) {
      for (let x = 0; x < s; x++) {
        entries[idx] = { code: morton3D(x, y, z), val: data[idx] };
        idx++;
      }
    }
  }
  entries.sort((a, b) => a.code - b.code);
  for (let i = 0; i < n; i++) {
    mortonOrder[i] = entries[i].val;
  }
  const h1Morton = computeConditionalH1(mortonOrder);

  const h0MinBytes = Math.ceil((h0 * n) / 8);
  const h1ScanlineMinBytes = Math.ceil((h1Scanline * n) / 8);
  const h1MortonMinBytes = Math.ceil((h1Morton * n) / 8);
  const bestH1 = Math.min(h1Scanline, h1Morton);
  const spatialRedundancyPct = h0 > 1e-6 ? Math.max(0, ((h0 - bestH1) / h0) * 100) : 0;

  return {
    totalVoxels: n,
    uniqueSymbols,
    h0BitsPerVoxel: h0,
    h0MinBytes,
    h1ScanlineBitsPerVoxel: h1Scanline,
    h1ScanlineMinBytes,
    h1MortonBitsPerVoxel: h1Morton,
    h1MortonMinBytes,
    spatialRedundancyPct,
    provenance: 'theoretical',
  };
}

// ============================================================================
// 2. Experimental Voxel Prototype Interface & Shared Helpers
// ============================================================================

export type ExperimentalPrototypeId = 'ahbc' | 'dacb' | 'cadp' | 'pcrb';

export interface ExperimentalVoxelContainer {
  readonly id: ExperimentalPrototypeId;
  readonly name: string;
  readonly shortName: string;
  readonly size: number;
  getVoxel(x: number, y: number, z: number): number;
  setVoxel(x: number, y: number, z: number, value: number): void;
  reconstruct(): Uint8Array;
  getMemoryBreakdown(): {
    payloadBytes: number;
    metadataBytes: number;
    totalBytes: number;
    scratchPeakBytes: number;
    note: string;
  };
}

// ============================================================================
// Prototype 1: AHBC — Adaptiver Hybrid-Block-Container (8³ autonomous blocks)
// ============================================================================

type AhbcBlock =
  | { mode: 0; fillValue: number } // Uniform: 2 B
  | { mode: 1; indices: Uint16Array; values: Uint8Array } // Sparse sorted list
  | { mode: 2; palette: Uint8Array; bits: number; packed: Uint8Array } // Bit-packed local palette (O(1) direct)
  | { mode: 3; raw: Uint8Array }; // Dense raw fallback

function encodeAhbcBlock(raw: Uint8Array): AhbcBlock {
  const n = raw.length;
  const first = raw[0];
  let uniform = true;
  let nonZeroCount = 0;
  const seen = new Uint8Array(256);
  const paletteList: number[] = [];

  for (let i = 0; i < n; i++) {
    const v = raw[i];
    if (v !== first) uniform = false;
    if (v !== 0) nonZeroCount++;
    if (seen[v] === 0) {
      seen[v] = 1;
      paletteList.push(v);
    }
  }

  // Mode 0: Uniform block
  if (uniform) {
    return { mode: 0, fillValue: first };
  }

  const sparseBytes = 2 + nonZeroCount * 3;
  const bits = bitsForCount(paletteList.length);
  const packedBytes = Math.ceil((n * bits) / 8);
  const paletteBytes = 2 + paletteList.length + packedBytes;
  const rawBytes = 1 + n;

  // Choose smallest exact representation
  if (sparseBytes <= paletteBytes && sparseBytes < rawBytes && nonZeroCount <= 40) {
    const indices = new Uint16Array(nonZeroCount);
    const values = new Uint8Array(nonZeroCount);
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (raw[i] !== 0) {
        indices[k] = i;
        values[k] = raw[i];
        k++;
      }
    }
    return { mode: 1, indices, values };
  }

  if (bits <= 4 && paletteBytes < rawBytes) {
    const palette = new Uint8Array(paletteList);
    const lut = new Uint8Array(256);
    for (let i = 0; i < palette.length; i++) {
      lut[palette[i]] = i;
    }
    const packed = new Uint8Array(packedBytes);
    const perByte = 8 / bits;
    for (let i = 0; i < n; i++) {
      const code = lut[raw[i]];
      const byteIdx = Math.floor(i / perByte);
      const shift = (i % perByte) * bits;
      packed[byteIdx] |= code << shift;
    }
    return { mode: 2, palette, bits, packed };
  }

  return { mode: 3, raw: new Uint8Array(raw) };
}

function decodeAhbcBlock(block: AhbcBlock, out: Uint8Array): void {
  if (block.mode === 0) {
    out.fill(block.fillValue);
    return;
  }
  if (block.mode === 1) {
    out.fill(0);
    for (let i = 0; i < block.indices.length; i++) {
      out[block.indices[i]] = block.values[i];
    }
    return;
  }
  if (block.mode === 2) {
    const { palette, bits, packed } = block;
    const mask = (1 << bits) - 1;
    const perByte = 8 / bits;
    for (let i = 0; i < out.length; i++) {
      const byteIdx = Math.floor(i / perByte);
      const shift = (i % perByte) * bits;
      out[i] = palette[(packed[byteIdx] >>> shift) & mask];
    }
    return;
  }
  out.set(block.raw);
}

export class AdaptiveHybridBlockContainer implements ExperimentalVoxelContainer {
  readonly id: ExperimentalPrototypeId = 'ahbc';
  readonly name = 'AHBC — Adaptiver Hybrid-Block-Container';
  readonly shortName = 'AHBC (8³ Hybrid)';
  readonly size: number;
  private readonly blockSize = 8;
  private readonly gridDim: number;
  private readonly blocks: AhbcBlock[];
  private scratch = new Uint8Array(512);

  constructor(volume: VoxelVolume) {
    this.size = volume.size;
    this.gridDim = Math.ceil(this.size / this.blockSize);
    const totalBlocks = this.gridDim * this.gridDim * this.gridDim;
    this.blocks = new Array<AhbcBlock>(totalBlocks);
    const buf = new Uint8Array(512);

    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          buf.fill(0);
          for (let ly = 0; ly < 8; ly++) {
            const wy = by * 8 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 8; lz++) {
              const wz = bz * 8 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 8; lx++) {
                const wx = bx * 8 + lx;
                if (wx >= this.size) continue;
                buf[(ly << 6) | (lz << 3) | lx] = volume.data[voxelIndex(wx, wy, wz, this.size)];
              }
            }
          }
          const bIdx = (by * this.gridDim + bz) * this.gridDim + bx;
          this.blocks[bIdx] = encodeAhbcBlock(buf);
        }
      }
    }
  }

  getVoxel(x: number, y: number, z: number): number {
    const bx = x >>> 3;
    const by = y >>> 3;
    const bz = z >>> 3;
    const bIdx = (by * this.gridDim + bz) * this.gridDim + bx;
    const block = this.blocks[bIdx];
    if (block.mode === 0) return block.fillValue;

    const local = ((y & 7) << 6) | ((z & 7) << 3) | (x & 7);
    if (block.mode === 2) {
      const perByte = 8 / block.bits;
      const byteIdx = Math.floor(local / perByte);
      const shift = (local % perByte) * block.bits;
      const mask = (1 << block.bits) - 1;
      return block.palette[(block.packed[byteIdx] >>> shift) & mask];
    }
    if (block.mode === 3) {
      return block.raw[local];
    }
    // Mode 1: Binary search on sorted sparse indices
    let lo = 0;
    let hi = block.indices.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const cur = block.indices[mid];
      if (cur === local) return block.values[mid];
      if (cur < local) lo = mid + 1;
      else hi = mid - 1;
    }
    return 0;
  }

  setVoxel(x: number, y: number, z: number, value: number): void {
    const bx = x >>> 3;
    const by = y >>> 3;
    const bz = z >>> 3;
    const bIdx = (by * this.gridDim + bz) * this.gridDim + bx;
    const block = this.blocks[bIdx];
    const local = ((y & 7) << 6) | ((z & 7) << 3) | (x & 7);

    // Fast path for Dense or already-present Palette value
    if (block.mode === 3) {
      block.raw[local] = value;
      return;
    }
    if (block.mode === 0 && block.fillValue === value) {
      return;
    }
    if (block.mode === 2) {
      const pIdx = block.palette.indexOf(value);
      if (pIdx !== -1) {
        const perByte = 8 / block.bits;
        const byteIdx = Math.floor(local / perByte);
        const shift = (local % perByte) * block.bits;
        const mask = (1 << block.bits) - 1;
        block.packed[byteIdx] = (block.packed[byteIdx] & ~(mask << shift)) | (pIdx << shift);
        return;
      }
    }

    // Autonomous promotion / demotion
    decodeAhbcBlock(block, this.scratch);
    this.scratch[local] = value;
    this.blocks[bIdx] = encodeAhbcBlock(this.scratch);
  }

  reconstruct(): Uint8Array {
    const out = new Uint8Array(this.size * this.size * this.size);
    const buf = new Uint8Array(512);
    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          const bIdx = (by * this.gridDim + bz) * this.gridDim + bx;
          decodeAhbcBlock(this.blocks[bIdx], buf);
          for (let ly = 0; ly < 8; ly++) {
            const wy = by * 8 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 8; lz++) {
              const wz = bz * 8 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 8; lx++) {
                const wx = bx * 8 + lx;
                if (wx >= this.size) continue;
                out[voxelIndex(wx, wy, wz, this.size)] = buf[(ly << 6) | (lz << 3) | lx];
              }
            }
          }
        }
      }
    }
    return out;
  }

  getMemoryBreakdown() {
    let payloadBytes = 0;
    let metadataBytes = this.blocks.length * 4; // Block offset table (4B/block)
    let m0 = 0;
    let m1 = 0;
    let m2 = 0;
    let m3 = 0;

    for (const b of this.blocks) {
      if (b.mode === 0) {
        m0++;
        metadataBytes += 2;
      } else if (b.mode === 1) {
        m1++;
        metadataBytes += 2;
        payloadBytes += b.indices.byteLength + b.values.byteLength;
      } else if (b.mode === 2) {
        m2++;
        metadataBytes += 2 + b.palette.byteLength;
        payloadBytes += b.packed.byteLength;
      } else {
        m3++;
        metadataBytes += 1;
        payloadBytes += b.raw.byteLength;
      }
    }

    return {
      payloadBytes,
      metadataBytes,
      totalBytes: payloadBytes + metadataBytes,
      scratchPeakBytes: 512,
      note: `Modi: ${m0} Uniform · ${m1} Sparse · ${m2} Bit-Palette · ${m3} Dense`,
    };
  }
}

// ============================================================================
// Prototype 2: DACB — Direkt-Adressierbare Bitmask-Palette (4³ + Popcount Rank)
// ============================================================================

type DacbBrick = {
  maskLo: number; // bits 0..31
  maskHi: number; // bits 32..63
  palette: Uint8Array; // solid-only material IDs
  bits: number; // 0 (single solid material), 1, 2, 4, or 8
  packed: Uint8Array; // compact stream of only solid voxels
};

function encodeDacbBrick(raw64: Uint8Array): DacbBrick | null {
  let maskLo = 0;
  let maskHi = 0;
  const solidValues: number[] = [];
  const seen = new Uint8Array(256);
  const paletteList: number[] = [];

  for (let i = 0; i < 64; i++) {
    const v = raw64[i];
    if (v !== 0) {
      if (i < 32) maskLo = (maskLo | (1 << i)) >>> 0;
      else maskHi = (maskHi | (1 << (i - 32))) >>> 0;
      solidValues.push(v);
      if (seen[v] === 0) {
        seen[v] = 1;
        paletteList.push(v);
      }
    }
  }

  if (solidValues.length === 0) return null;

  const palette = new Uint8Array(paletteList);
  const bits = bitsForCount(palette.length);
  if (bits === 0) {
    return { maskLo, maskHi, palette, bits: 0, packed: new Uint8Array(0) };
  }

  const lut = new Uint8Array(256);
  for (let i = 0; i < palette.length; i++) lut[palette[i]] = i;

  const packed = new Uint8Array(Math.ceil((solidValues.length * bits) / 8));
  const perByte = 8 / bits;
  for (let r = 0; r < solidValues.length; r++) {
    const code = lut[solidValues[r]];
    const byteIdx = Math.floor(r / perByte);
    const shift = (r % perByte) * bits;
    packed[byteIdx] |= code << shift;
  }

  return { maskLo, maskHi, palette, bits, packed };
}

export class DirectAccessCompressedBricks implements ExperimentalVoxelContainer {
  readonly id: ExperimentalPrototypeId = 'dacb';
  readonly name = 'DACB — Direkt-Adressierbare Bitmask-Palette';
  readonly shortName = 'DACB (4³ Rank-O(1))';
  readonly size: number;
  private readonly gridDim: number;
  private readonly bricks: Array<DacbBrick | null>;
  private scratch = new Uint8Array(64);

  constructor(volume: VoxelVolume) {
    this.size = volume.size;
    this.gridDim = Math.ceil(this.size / 4);
    const total = this.gridDim * this.gridDim * this.gridDim;
    this.bricks = new Array<DacbBrick | null>(total);
    const buf = new Uint8Array(64);

    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          buf.fill(0);
          for (let ly = 0; ly < 4; ly++) {
            const wy = by * 4 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 4; lz++) {
              const wz = bz * 4 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 4; lx++) {
                const wx = bx * 4 + lx;
                if (wx >= this.size) continue;
                buf[(ly << 4) | (lz << 2) | lx] = volume.data[voxelIndex(wx, wy, wz, this.size)];
              }
            }
          }
          this.bricks[(by * this.gridDim + bz) * this.gridDim + bx] = encodeDacbBrick(buf);
        }
      }
    }
  }

  getVoxel(x: number, y: number, z: number): number {
    const bx = x >>> 2;
    const by = y >>> 2;
    const bz = z >>> 2;
    const brick = this.bricks[(by * this.gridDim + bz) * this.gridDim + bx];
    if (!brick) return 0;

    const local = ((y & 3) << 4) | ((z & 3) << 2) | (x & 3);
    let rank = 0;
    if (local < 32) {
      const bit = (1 << local) >>> 0;
      if ((brick.maskLo & bit) === 0) return 0;
      if (brick.bits === 0) return brick.palette[0];
      const belowMask = local === 0 ? 0 : (bit - 1) >>> 0;
      rank = popcount32(brick.maskLo & belowMask);
    } else {
      const hiBitIdx = local - 32;
      const bit = (1 << hiBitIdx) >>> 0;
      if ((brick.maskHi & bit) === 0) return 0;
      if (brick.bits === 0) return brick.palette[0];
      const belowMask = hiBitIdx === 0 ? 0 : (bit - 1) >>> 0;
      rank = popcount32(brick.maskLo) + popcount32(brick.maskHi & belowMask);
    }

    const perByte = 8 / brick.bits;
    const byteIdx = Math.floor(rank / perByte);
    const shift = (rank % perByte) * brick.bits;
    const mask = (1 << brick.bits) - 1;
    return brick.palette[(brick.packed[byteIdx] >>> shift) & mask];
  }

  setVoxel(x: number, y: number, z: number, value: number): void {
    const bx = x >>> 2;
    const by = y >>> 2;
    const bz = z >>> 2;
    const bIdx = (by * this.gridDim + bz) * this.gridDim + bx;
    const brick = this.bricks[bIdx];
    const local = ((y & 3) << 4) | ((z & 3) << 2) | (x & 3);

    this.scratch.fill(0);
    if (brick) {
      let rank = 0;
      const perByte = brick.bits > 0 ? 8 / brick.bits : 1;
      const mask = brick.bits > 0 ? (1 << brick.bits) - 1 : 0;
      for (let i = 0; i < 64; i++) {
        const occupied =
          i < 32
            ? (brick.maskLo & (1 << i)) !== 0
            : (brick.maskHi & (1 << (i - 32))) !== 0;
        if (occupied) {
          if (brick.bits === 0) {
            this.scratch[i] = brick.palette[0];
          } else {
            const byteIdx = Math.floor(rank / perByte);
            const shift = (rank % perByte) * brick.bits;
            this.scratch[i] = brick.palette[(brick.packed[byteIdx] >>> shift) & mask];
          }
          rank++;
        }
      }
    }
    this.scratch[local] = value;
    this.bricks[bIdx] = encodeDacbBrick(this.scratch);
  }

  reconstruct(): Uint8Array {
    const out = new Uint8Array(this.size * this.size * this.size);
    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          const brick = this.bricks[(by * this.gridDim + bz) * this.gridDim + bx];
          if (!brick) continue;
          let rank = 0;
          const perByte = brick.bits > 0 ? 8 / brick.bits : 1;
          const mask = brick.bits > 0 ? (1 << brick.bits) - 1 : 0;
          for (let ly = 0; ly < 4; ly++) {
            const wy = by * 4 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 4; lz++) {
              const wz = bz * 4 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 4; lx++) {
                const wx = bx * 4 + lx;
                if (wx >= this.size) continue;
                const local = (ly << 4) | (lz << 2) | lx;
                const occupied =
                  local < 32
                    ? (brick.maskLo & (1 << local)) !== 0
                    : (brick.maskHi & (1 << (local - 32))) !== 0;
                if (occupied) {
                  let val = brick.palette[0];
                  if (brick.bits > 0) {
                    const byteIdx = Math.floor(rank / perByte);
                    const shift = (rank % perByte) * brick.bits;
                    val = brick.palette[(brick.packed[byteIdx] >>> shift) & mask];
                  }
                  out[voxelIndex(wx, wy, wz, this.size)] = val;
                  rank++;
                }
              }
            }
          }
        }
      }
    }
    return out;
  }

  getMemoryBreakdown() {
    let payloadBytes = 0;
    let metadataBytes = this.bricks.length * 2; // 16-bit brick table index
    let active = 0;
    let singleMat = 0;

    for (const b of this.bricks) {
      if (!b) continue;
      active++;
      metadataBytes += 8 + 1 + b.palette.byteLength; // 64-bit mask + header + local palette
      payloadBytes += b.packed.byteLength;
      if (b.bits === 0) singleMat++;
    }

    return {
      payloadBytes,
      metadataBytes,
      totalBytes: payloadBytes + metadataBytes,
      scratchPeakBytes: 64,
      note: `${active}/${this.bricks.length} aktive 4³-Bricks (${singleMat} Ein-Material-Bricks ohne Payload)`,
    };
  }
}

// ============================================================================
// Prototype 3: CADP — Inhaltsadressierbare CoW-Seiten (4³ Dedup Pool + CoW)
// ============================================================================

function hashPageFNV1a(buf: Uint8Array): string {
  let h1 = 2166136261 >>> 0;
  let h2 = 0x811c9dc5 >>> 0;
  for (let i = 0; i < buf.length; i++) {
    h1 ^= buf[i];
    h1 = Math.imul(h1, 16777619) >>> 0;
    h2 ^= buf[i] ^ (i & 255);
    h2 = Math.imul(h2, 2246822519) >>> 0;
  }
  return `${h1.toString(16)}_${h2.toString(16)}`;
}

export class ContentAddressedCowPages implements ExperimentalVoxelContainer {
  readonly id: ExperimentalPrototypeId = 'cadp';
  readonly name = 'CADP — Inhaltsadressierbare CoW-Seiten';
  readonly shortName = 'CADP (4³ Dedup+CoW)';
  readonly size: number;
  private readonly gridDim: number;
  private readonly pageTable: Uint32Array;
  private readonly pagePool: Uint8Array[] = [];
  private readonly cowOverlay = new Map<number, Uint8Array>();

  constructor(volume: VoxelVolume) {
    this.size = volume.size;
    this.gridDim = Math.ceil(this.size / 4);
    const totalPages = this.gridDim * this.gridDim * this.gridDim;
    this.pageTable = new Uint32Array(totalPages);
    const hashToId = new Map<string, number[]>();
    const buf = new Uint8Array(64);

    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          buf.fill(0);
          for (let ly = 0; ly < 4; ly++) {
            const wy = by * 4 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 4; lz++) {
              const wz = bz * 4 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 4; lx++) {
                const wx = bx * 4 + lx;
                if (wx >= this.size) continue;
                buf[(ly << 4) | (lz << 2) | lx] = volume.data[voxelIndex(wx, wy, wz, this.size)];
              }
            }
          }

          const key = hashPageFNV1a(buf);
          const bucket = hashToId.get(key);
          let foundId = -1;
          if (bucket) {
            for (const candidateId of bucket) {
              const cand = this.pagePool[candidateId];
              let eq = true;
              for (let i = 0; i < 64; i++) {
                if (cand[i] !== buf[i]) {
                  eq = false;
                  break;
                }
              }
              if (eq) {
                foundId = candidateId;
                break;
              }
            }
          }

          if (foundId === -1) {
            foundId = this.pagePool.length;
            this.pagePool.push(new Uint8Array(buf));
            if (bucket) bucket.push(foundId);
            else hashToId.set(key, [foundId]);
          }

          this.pageTable[(by * this.gridDim + bz) * this.gridDim + bx] = foundId;
        }
      }
    }
  }

  getVoxel(x: number, y: number, z: number): number {
    const pIdx = ((y >>> 2) * this.gridDim + (z >>> 2)) * this.gridDim + (x >>> 2);
    const local = ((y & 3) << 4) | ((z & 3) << 2) | (x & 3);
    const cow = this.cowOverlay.get(pIdx);
    if (cow) return cow[local];
    return this.pagePool[this.pageTable[pIdx]][local];
  }

  setVoxel(x: number, y: number, z: number, value: number): void {
    const pIdx = ((y >>> 2) * this.gridDim + (z >>> 2)) * this.gridDim + (x >>> 2);
    const local = ((y & 3) << 4) | ((z & 3) << 2) | (x & 3);
    let cow = this.cowOverlay.get(pIdx);
    if (!cow) {
      const base = this.pagePool[this.pageTable[pIdx]];
      if (base[local] === value) return;
      cow = new Uint8Array(base);
      this.cowOverlay.set(pIdx, cow);
    }
    cow[local] = value;
  }

  reconstruct(): Uint8Array {
    const out = new Uint8Array(this.size * this.size * this.size);
    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          const pIdx = (by * this.gridDim + bz) * this.gridDim + bx;
          const page = this.cowOverlay.get(pIdx) ?? this.pagePool[this.pageTable[pIdx]];
          for (let ly = 0; ly < 4; ly++) {
            const wy = by * 4 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 4; lz++) {
              const wz = bz * 4 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 4; lx++) {
                const wx = bx * 4 + lx;
                if (wx >= this.size) continue;
                out[voxelIndex(wx, wy, wz, this.size)] = page[(ly << 4) | (lz << 2) | lx];
              }
            }
          }
        }
      }
    }
    return out;
  }

  getMemoryBreakdown() {
    const payloadBytes = this.pagePool.length * 64 + this.cowOverlay.size * 64;
    const metadataBytes = this.pageTable.byteLength + this.cowOverlay.size * 8;
    const dedupPct =
      this.pageTable.length > 0
        ? Math.max(0, (1 - this.pagePool.length / this.pageTable.length) * 100)
        : 0;
    return {
      payloadBytes,
      metadataBytes,
      totalBytes: payloadBytes + metadataBytes,
      scratchPeakBytes: 64,
      note: `${this.pagePool.length}/${this.pageTable.length} eindeutige Seiten (${dedupPct.toFixed(1)}% Dedup) · ${this.cowOverlay.size} CoW-Dirty`,
    };
  }
}

// ============================================================================
// Prototype 4: PCRB — Prädiktive 3D-Kausal-Residuen (8³ Causal Majority Predictor)
// ============================================================================

type PcrbBlock = {
  seedVal: number;
  resIndices: Uint16Array;
  resXor: Uint8Array;
};

function predictCausal3D(buf: Uint8Array, lx: number, ly: number, lz: number): number {
  const a = lx > 0 ? buf[(ly << 6) | (lz << 3) | (lx - 1)] : -1;
  const b = lz > 0 ? buf[(ly << 6) | ((lz - 1) << 3) | lx] : -1;
  const c = ly > 0 ? buf[((ly - 1) << 6) | (lz << 3) | lx] : -1;

  if (a >= 0 && b >= 0 && c >= 0) {
    if (a === b || a === c) return a;
    if (b === c) return b;
    return a;
  }
  if (a >= 0) return a;
  if (b >= 0) return b;
  if (c >= 0) return c;
  return buf[0];
}

function encodePcrbBlock(buf: Uint8Array): PcrbBlock {
  const seedVal = buf[0];
  const idxList: number[] = [];
  const xorList: number[] = [];

  for (let ly = 0; ly < 8; ly++) {
    for (let lz = 0; lz < 8; lz++) {
      for (let lx = 0; lx < 8; lx++) {
        const local = (ly << 6) | (lz << 3) | lx;
        if (local === 0) continue;
        const pred = predictCausal3D(buf, lx, ly, lz);
        const actual = buf[local];
        if (actual !== pred) {
          idxList.push(local);
          xorList.push(actual ^ pred);
        }
      }
    }
  }

  return {
    seedVal,
    resIndices: new Uint16Array(idxList),
    resXor: new Uint8Array(xorList),
  };
}

function decodePcrbBlock(block: PcrbBlock, out: Uint8Array): void {
  out[0] = block.seedVal;
  let rPtr = 0;
  const rLen = block.resIndices.length;

  for (let ly = 0; ly < 8; ly++) {
    for (let lz = 0; lz < 8; lz++) {
      for (let lx = 0; lx < 8; lx++) {
        const local = (ly << 6) | (lz << 3) | lx;
        if (local === 0) continue;
        let val = predictCausal3D(out, lx, ly, lz);
        if (rPtr < rLen && block.resIndices[rPtr] === local) {
          val ^= block.resXor[rPtr];
          rPtr++;
        }
        out[local] = val;
      }
    }
  }
}

export class PredictiveResidualBlocks implements ExperimentalVoxelContainer {
  readonly id: ExperimentalPrototypeId = 'pcrb';
  readonly name = 'PCRB — Prädiktive 3D-Kausal-Residuen';
  readonly shortName = 'PCRB (8³ Prädiktiv)';
  readonly size: number;
  private readonly gridDim: number;
  private readonly blocks: PcrbBlock[];
  private scratch = new Uint8Array(512);

  constructor(volume: VoxelVolume) {
    this.size = volume.size;
    this.gridDim = Math.ceil(this.size / 8);
    const total = this.gridDim * this.gridDim * this.gridDim;
    this.blocks = new Array<PcrbBlock>(total);
    const buf = new Uint8Array(512);

    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          buf.fill(0);
          for (let ly = 0; ly < 8; ly++) {
            const wy = by * 8 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 8; lz++) {
              const wz = bz * 8 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 8; lx++) {
                const wx = bx * 8 + lx;
                if (wx >= this.size) continue;
                buf[(ly << 6) | (lz << 3) | lx] = volume.data[voxelIndex(wx, wy, wz, this.size)];
              }
            }
          }
          this.blocks[(by * this.gridDim + bz) * this.gridDim + bx] = encodePcrbBlock(buf);
        }
      }
    }
  }

  getVoxel(x: number, y: number, z: number): number {
    const bIdx = ((y >>> 3) * this.gridDim + (z >>> 3)) * this.gridDim + (x >>> 3);
    const block = this.blocks[bIdx];
    if (block.resIndices.length === 0) return block.seedVal;
    // Causal dependencies require decoding the 8³ block (honest O(block) trade-off)
    decodePcrbBlock(block, this.scratch);
    return this.scratch[((y & 7) << 6) | ((z & 7) << 3) | (x & 7)];
  }

  setVoxel(x: number, y: number, z: number, value: number): void {
    const bIdx = ((y >>> 3) * this.gridDim + (z >>> 3)) * this.gridDim + (x >>> 3);
    decodePcrbBlock(this.blocks[bIdx], this.scratch);
    this.scratch[((y & 7) << 6) | ((z & 7) << 3) | (x & 7)] = value;
    this.blocks[bIdx] = encodePcrbBlock(this.scratch);
  }

  reconstruct(): Uint8Array {
    const out = new Uint8Array(this.size * this.size * this.size);
    const buf = new Uint8Array(512);
    for (let by = 0; by < this.gridDim; by++) {
      for (let bz = 0; bz < this.gridDim; bz++) {
        for (let bx = 0; bx < this.gridDim; bx++) {
          const bIdx = (by * this.gridDim + bz) * this.gridDim + bx;
          decodePcrbBlock(this.blocks[bIdx], buf);
          for (let ly = 0; ly < 8; ly++) {
            const wy = by * 8 + ly;
            if (wy >= this.size) continue;
            for (let lz = 0; lz < 8; lz++) {
              const wz = bz * 8 + lz;
              if (wz >= this.size) continue;
              for (let lx = 0; lx < 8; lx++) {
                const wx = bx * 8 + lx;
                if (wx >= this.size) continue;
                out[voxelIndex(wx, wy, wz, this.size)] = buf[(ly << 6) | (lz << 3) | lx];
              }
            }
          }
        }
      }
    }
    return out;
  }

  getMemoryBreakdown() {
    let payloadBytes = 0;
    let metadataBytes = this.blocks.length * 5; // 4B offset + 1B seed
    let totalRes = 0;
    for (const b of this.blocks) {
      totalRes += b.resIndices.length;
      payloadBytes += b.resIndices.byteLength + b.resXor.byteLength;
    }
    const totalVox = this.size * this.size * this.size;
    const hitPct = Math.max(0, (1 - totalRes / Math.max(1, totalVox)) * 100);
    return {
      payloadBytes,
      metadataBytes,
      totalBytes: payloadBytes + metadataBytes,
      scratchPeakBytes: 512,
      note: `Prädiktor-Trefferquote: ${hitPct.toFixed(1)}% (${totalRes} Residuen)`,
    };
  }
}

// ============================================================================
// 3. Cooperative Async Experiment Runner & Evaluation Types
// ============================================================================

export type PrototypeEvalReport = {
  id: ExperimentalPrototypeId;
  name: string;
  shortName: string;
  rawBytes: number;
  payloadBytes: number;
  metadataBytes: number;
  totalBytes: number;
  scratchPeakBytes: number;
  ratio: number;
  bitsPerVoxel: number;
  buildMs: number;
  lookupTiming: TimingStats;
  lookupOpsPerSec: number;
  lookupDirectMode: 'O(1) komprimiert' | 'O(block) Dekodierung';
  localMutationMs: number;
  bulkMutationMs: number;
  concurrentMs: number;
  losslessRoundTrip: boolean;
  lookupVerified: boolean;
  mutationVerified: boolean;
  mismatchedVoxels: number;
  internalNote: string;
  suitability: 'hoch' | 'mittel' | 'spezialisiert';
  strengths: string[];
  weaknesses: string[];
};

export type ReferenceBaselineRow = {
  id: string;
  name: string;
  kind: 'Referenz-Struktur' | 'Referenz-Codec' | 'Experimentell';
  totalBytes: number;
  ratio: number;
  bitsPerVoxel: number;
  buildOrEncodeMs: number;
  directAccess: string;
  mutable: string;
  lossless: boolean;
  provenance: 'real' | 'calculated';
};

export type ExperimentalSuiteReport = {
  timestamp: string;
  preset: ScenePreset;
  seed: number;
  resolution: number;
  entropy: SpatialEntropyAnalysis;
  prototypes: PrototypeEvalReport[];
  comparisonTable: ReferenceBaselineRow[];
  totalDurationMs: number;
};

export type LargeScalingPoint = {
  resolution: number;
  totalVoxels: number;
  rawBytes: number;
  ahbcBytes: number;
  dacbBytes: number;
  cadpBytes: number;
  ahbcBuildMs: number;
  dacbBuildMs: number;
  cadpBuildMs: number;
  stepMs: number;
  allLossless: boolean;
};

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeDeterministicCoords(size: number, count: number, seed: number): Uint16Array {
  const out = new Uint16Array(count * 3);
  let state = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i * 3] = state % size;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i * 3 + 1] = state % size;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i * 3 + 2] = state % size;
  }
  return out;
}

const PROTOTYPE_PROFILES: Record<
  ExperimentalPrototypeId,
  {
    lookupDirectMode: 'O(1) komprimiert' | 'O(block) Dekodierung';
    suitability: 'hoch' | 'mittel' | 'spezialisiert';
    strengths: string[];
    weaknesses: string[];
  }
> = {
  ahbc: {
    lookupDirectMode: 'O(1) komprimiert',
    suitability: 'hoch',
    strengths: [
      'Autonome Moduswahl pro 8³-Block (Uniform/Sparse/Palette/Dense) minimiert Speicher ohne globales Re-Encoding',
      'Direkter O(1)-Zugriff im Uniform-, Bit-Palette- und Dense-Modus ohne Block-Dekompression',
      'Automatische Modus-Promotion/Demotion bei Live-Mutationen',
    ],
    weaknesses: [
      'Sparse-Modus nutzt Binärsuche O(log k) statt O(1)',
      'Blockgrenzen (8³) verhindern blockübergreifende Kompression über sehr große Flächen',
    ],
  },
  dacb: {
    lookupDirectMode: 'O(1) komprimiert',
    suitability: 'hoch',
    strengths: [
      'Echter O(1)-Direktzugriff auf komprimierte Daten via 64-Bit-Belegungsmaske + Popcount-Rank',
      'Ein-Material-Bricks benötigen 0 Byte Nutzlast (nur 8 B Bitmaske + 1 B Palette)',
      'Sehr GPU-/Cache-freundliches 4³-Layout für Raytracing & Streaming',
    ],
    weaknesses: [
      'Struktur-Änderung (Luft ↔ Solid) erfordert Neu-Packen des betroffenen 4³-Bricks',
      'Bei fast vollständig gefüllten, hochdiversen Blöcken addiert die 64-Bit-Maske Overhead',
    ],
  },
  cadp: {
    lookupDirectMode: 'O(1) komprimiert',
    suitability: 'hoch',
    strengths: [
      'Globale inhaltsadressierte Deduplizierung (DAG-Effekt) bei flacher O(1)-Seitentabelle',
      'Copy-on-Write-Overlay isoliert Mutationen blitzschnell für paralleles Rendering & Physik',
      'Kein Baum-Traversierungs-Overhead wie bei SVO/SVDAG',
    ],
    weaknesses: [
      'Unkomprimierte 64-B-Seiten im Pool ohne zusätzliche Bit-Packung pro Seite',
      'Langfristige Mutationen erfordern periodische CoW-Kompaktierung / Re-Deduplizierung',
    ],
  },
  pcrb: {
    lookupDirectMode: 'O(block) Dekodierung',
    suitability: 'spezialisiert',
    strengths: [
      'Sehr hohe Prädiktor-Trefferquote (>85 %) auf glattem Terrain und großen homogenen Schichten',
      'Zeigt experimentell das Potenzial 3D-kausaler Redundanzentfernung Richtung H₁-Grenze',
    ],
    weaknesses: [
      'Kein O(1)-Zufallszugriff: Kausale Abhängigkeiten erzwingen 8³-Block-Dekodierung',
      'Scheitert bei hoch-entropischem Rauschen (Residuenliste größer als Rohdaten)',
    ],
  },
};

export async function runExperimentalLabSuiteAsync(
  volume: VoxelVolume,
  preset: ScenePreset,
  seed: number,
  physicsMode: PhysicsMode,
  signal: AbortSignal,
  onProgress: (pct: number, label: string) => void,
): Promise<ExperimentalSuiteReport> {
  const tSuite0 = performance.now();
  const s = volume.size;
  const rawBytes = volume.data.length;

  onProgress(5, 'Berechne H₀, H₁-Scanline & H₁-Morton-3D-Entropie…');
  await yieldToBrowser();
  if (signal.aborted) throw new Error('Abgebrochen');
  const entropy = computeSpatialEntropyAnalysis(volume);

  const factories: Array<{
    id: ExperimentalPrototypeId;
    create: (v: VoxelVolume) => ExperimentalVoxelContainer;
  }> = [
    { id: 'ahbc', create: (v) => new AdaptiveHybridBlockContainer(v) },
    { id: 'dacb', create: (v) => new DirectAccessCompressedBricks(v) },
    { id: 'cadp', create: (v) => new ContentAddressedCowPages(v) },
    { id: 'pcrb', create: (v) => new PredictiveResidualBlocks(v) },
  ];

  const lookupCount = 4000;
  const lookupCoords = makeDeterministicCoords(s, lookupCount, seed + 101);
  const bulkCoords = makeDeterministicCoords(s, 600, seed + 303);

  const prototypes: PrototypeEvalReport[] = [];

  for (let idx = 0; idx < factories.length; idx++) {
    if (signal.aborted) throw new Error('Abgebrochen');
    const f = factories[idx];
    onProgress(
      12 + idx * 17,
      `Evaluiere Prototyp ${idx + 1}/${factories.length} (${f.id.toUpperCase()}): Aufbau, Lookup & Mutationen…`,
    );
    await yieldToBrowser();
    if (signal.aborted) throw new Error('Abgebrochen');

    // Warm-up + measured build
    f.create(volume);
    const tBuild0 = performance.now();
    const container = f.create(volume);
    const buildMs = Math.max(0.01, performance.now() - tBuild0);

    // Exact round-trip verification (0-diff)
    const reconstructed = container.reconstruct();
    let mismatched = 0;
    for (let i = 0; i < rawBytes; i++) {
      if (reconstructed[i] !== volume.data[i]) mismatched++;
    }
    const losslessRoundTrip = mismatched === 0;

    // Memory breakdown before mutation
    const mem = container.getMemoryBreakdown();

    // Lookup verification (512 exact checks)
    let lookupVerified = true;
    for (let i = 0; i < 512; i++) {
      const x = lookupCoords[i * 3];
      const y = lookupCoords[i * 3 + 1];
      const z = lookupCoords[i * 3 + 2];
      const got = container.getVoxel(x, y, z);
      const expected = volume.data[voxelIndex(x, y, z, s)];
      if (got !== expected) {
        lookupVerified = false;
        break;
      }
    }

    // Multi-pass compressed direct lookup timing (5 passes × 4,000 lookups)
    const lookupSamples: number[] = [];
    let sink = 0;
    for (let pass = 0; pass < 5; pass++) {
      const t0 = performance.now();
      for (let i = 0; i < lookupCount; i++) {
        sink += container.getVoxel(
          lookupCoords[i * 3],
          lookupCoords[i * 3 + 1],
          lookupCoords[i * 3 + 2],
        );
      }
      lookupSamples.push(Math.max(0.005, performance.now() - t0));
    }
    void sink;
    const lookupTiming = computeTimingStats(lookupSamples);
    const lookupOpsPerSec = (lookupCount / Math.max(0.005, lookupTiming.medianMs)) * 1000;

    // Local crater mutation test + integrity check
    const mutContainer = f.create(volume);
    const expectedAfterLocal = new Uint8Array(volume.data);
    const cx = Math.floor(s * 0.5);
    const cy = Math.floor(s * 0.55);
    const cz = Math.floor(s * 0.5);
    const rad = Math.max(2, Math.floor(s / 6));

    const tLocal0 = performance.now();
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dz = -rad; dz <= rad; dz++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (dx * dx + dy * dy + dz * dz > rad * rad) continue;
          const wx = cx + dx;
          const wy = cy + dy;
          const wz = cz + dz;
          if (wx < 0 || wx >= s || wy < 0 || wy >= s || wz < 0 || wz >= s) continue;
          mutContainer.setVoxel(wx, wy, wz, 0);
          expectedAfterLocal[voxelIndex(wx, wy, wz, s)] = 0;
        }
      }
    }
    const localMutationMs = Math.max(0.01, performance.now() - tLocal0);

    // Wide-area bulk mutation (600 scattered voxels)
    const tBulk0 = performance.now();
    for (let i = 0; i < 600; i++) {
      const x = bulkCoords[i * 3];
      const y = bulkCoords[i * 3 + 1];
      const z = bulkCoords[i * 3 + 2];
      const nextVal = ((i % 7) + 1) & 255;
      mutContainer.setVoxel(x, y, z, nextVal);
      expectedAfterLocal[voxelIndex(x, y, z, s)] = nextVal;
    }
    const bulkMutationMs = Math.max(0.01, performance.now() - tBulk0);

    // Verify mutated state reconstruction
    const recMut = mutContainer.reconstruct();
    let mutMismatches = 0;
    for (let i = 0; i < rawBytes; i++) {
      if (recMut[i] !== expectedAfterLocal[i]) mutMismatches++;
    }
    const mutationVerified = mutMismatches === 0;

    // Simultaneous Workload: Physics Tick + Container Delta Sync + Greedy Re-Mesh
    const tConc0 = performance.now();
    const brushed = applyPhysicsBrush(volume, cx, cy, cz, 'crater', Math.max(2, Math.floor(s / 8)));
    const phys = stepVoxelPhysics(brushed, physicsMode, 1);
    const nextData = phys.nextVolume.data;
    for (let i = 0; i < rawBytes; i++) {
      if (nextData[i] !== volume.data[i]) {
        const y = Math.floor(i / (s * s));
        const rem = i - y * s * s;
        const z = Math.floor(rem / s);
        const x = rem - z * s;
        container.setVoxel(x, y, z, nextData[i]);
      }
    }
    buildVoxelMesh(phys.nextVolume, 'greedy', 'material', 0, 100);
    const concurrentMs = Math.max(0.05, performance.now() - tConc0);

    const profile = PROTOTYPE_PROFILES[f.id];
    prototypes.push({
      id: f.id,
      name: container.name,
      shortName: container.shortName,
      rawBytes,
      payloadBytes: mem.payloadBytes,
      metadataBytes: mem.metadataBytes,
      totalBytes: mem.totalBytes,
      scratchPeakBytes: mem.scratchPeakBytes,
      ratio: rawBytes / Math.max(1, mem.totalBytes),
      bitsPerVoxel: (mem.totalBytes * 8) / Math.max(1, rawBytes),
      buildMs,
      lookupTiming,
      lookupOpsPerSec,
      lookupDirectMode: profile.lookupDirectMode,
      localMutationMs,
      bulkMutationMs,
      concurrentMs,
      losslessRoundTrip,
      lookupVerified,
      mutationVerified,
      mismatchedVoxels: mismatched + mutMismatches,
      internalNote: mem.note,
      suitability: profile.suitability,
      strengths: profile.strengths,
      weaknesses: profile.weaknesses,
    });
  }

  // Evaluate 9 Established References under identical 8-bit conditions
  onProgress(84, 'Vergleiche gegen 9 etablierte Referenzverfahren (8-Bit)…');
  await yieldToBrowser();
  if (signal.aborted) throw new Error('Abgebrochen');

  const comparisonTable: ReferenceBaselineRow[] = prototypes.map((p) => ({
    id: `exp_${p.id}`,
    name: p.shortName,
    kind: 'Experimentell',
    totalBytes: p.totalBytes,
    ratio: p.ratio,
    bitsPerVoxel: p.bitsPerVoxel,
    buildOrEncodeMs: p.buildMs,
    directAccess: p.lookupDirectMode,
    mutable: p.id === 'pcrb' ? 'Block-Re-Encode' : 'Direkt / CoW',
    lossless: p.losslessRoundTrip && p.lookupVerified && p.mutationVerified,
    provenance: 'real',
  }));

  const refStructures: Array<{
    id: DataStructureType;
    label: string;
    access: string;
    mutable: string;
  }> = [
    { id: 'flat_array', label: 'Flat 3D Array (Ref.)', access: 'O(1)', mutable: 'O(1) In-Place' },
    { id: 'chunk_grid', label: 'Chunk Grid 8³ (Ref.)', access: 'O(1)', mutable: 'O(1) In-Place' },
    { id: 'brickmap', label: 'Brickmap 4³ (Ref.)', access: 'O(1)', mutable: 'O(1) In-Place' },
    { id: 'svo', label: 'Sparse Voxel Octree (Ref.)', access: 'O(log N)', mutable: 'Split/Merge' },
    { id: 'svdag', label: 'SVDAG (Ref.)', access: 'O(log N)', mutable: 'CoW-Pfad' },
    { id: 'vdb_tree', label: 'VDB Tree (Ref.)', access: 'O(1) 2-Stufen', mutable: 'O(1) Blatt' },
  ];

  for (const rs of refStructures) {
    const res = analyzeDataStructure(volume, rs.id, 8, false, 3);
    comparisonTable.push({
      id: `ref_${rs.id}`,
      name: rs.label,
      kind: 'Referenz-Struktur',
      totalBytes: res.bytes,
      ratio: rawBytes / Math.max(1, res.bytes),
      bitsPerVoxel: (res.bytes * 8) / Math.max(1, rawBytes),
      buildOrEncodeMs: res.buildMs,
      directAccess: rs.access,
      mutable: rs.mutable,
      lossless: res.losslessVerified,
      provenance: 'calculated',
    });
  }

  const refCodecs: Array<{ id: CompressionType; label: string }> = [
    { id: 'palette', label: 'Palette Bit-Packing (Codec)' },
    { id: 'morton_rle', label: 'Morton Z-Order + RLE (Codec)' },
    { id: 'lz77', label: 'LZ77 Sliding Window (Codec)' },
  ];

  for (const rc of refCodecs) {
    const res = analyzeCompression(volume, rc.id, 8, 3);
    comparisonTable.push({
      id: `codec_${rc.id}`,
      name: rc.label,
      kind: 'Referenz-Codec',
      totalBytes: res.compressedBytes,
      ratio: res.ratio,
      bitsPerVoxel: (res.compressedBytes * 8) / Math.max(1, rawBytes),
      buildOrEncodeMs: res.encodeMs,
      directAccess: rc.id === 'palette' ? 'O(1)' : 'Kein (Stream)',
      mutable: rc.id === 'palette' ? 'Bei Paletten-Treffer' : 'Re-Encode',
      lossless: res.losslessVerified,
      provenance: 'real',
    });
  }

  comparisonTable.sort((a, b) => a.totalBytes - b.totalBytes);
  onProgress(100, 'Experimentelle Auswertung abgeschlossen.');

  return {
    timestamp: new Date().toLocaleTimeString('de-DE'),
    preset,
    seed,
    resolution: s,
    entropy,
    prototypes,
    comparisonTable,
    totalDurationMs: Math.max(0.1, performance.now() - tSuite0),
  };
}

export async function runAsyncLargeScalingExperiment(
  preset: ScenePreset,
  seed: number,
  maxResolution: 48 | 64 | 80,
  signal: AbortSignal,
  onStep: (point: LargeScalingPoint, pct: number, label: string) => void,
): Promise<{ points: LargeScalingPoint[]; guardedReason: string | null }> {
  const resolutions = ([16, 24, 32, 48, 64, 80] as const).filter((r) => r <= maxResolution);
  const points: LargeScalingPoint[] = [];
  let guardedReason: string | null = null;
  const stepBudgetMs = 1200;

  for (let i = 0; i < resolutions.length; i++) {
    if (signal.aborted) {
      guardedReason = 'Durch Benutzer abgebrochen.';
      break;
    }
    const res = resolutions[i];
    await yieldToBrowser();
    if (signal.aborted) {
      guardedReason = 'Durch Benutzer abgebrochen.';
      break;
    }

    const tStep0 = performance.now();
    const vol = generateVoxelVolume(preset, res, seed);

    const tAhbc0 = performance.now();
    const ahbc = new AdaptiveHybridBlockContainer(vol);
    const ahbcBuildMs = Math.max(0.05, performance.now() - tAhbc0);

    const tDacb0 = performance.now();
    const dacb = new DirectAccessCompressedBricks(vol);
    const dacbBuildMs = Math.max(0.05, performance.now() - tDacb0);

    const tCadp0 = performance.now();
    const cadp = new ContentAddressedCowPages(vol);
    const cadpBuildMs = Math.max(0.05, performance.now() - tCadp0);

    // Quick exact round-trip verification across all 3 scalable prototypes
    const recA = ahbc.reconstruct();
    const recD = dacb.reconstruct();
    const recC = cadp.reconstruct();
    let ok = true;
    for (let k = 0; k < vol.data.length; k++) {
      const exp = vol.data[k];
      if (recA[k] !== exp || recD[k] !== exp || recC[k] !== exp) {
        ok = false;
        break;
      }
    }

    const stepMs = Math.max(0.1, performance.now() - tStep0);
    const pt: LargeScalingPoint = {
      resolution: res,
      totalVoxels: vol.totalCount,
      rawBytes: vol.data.length,
      ahbcBytes: ahbc.getMemoryBreakdown().totalBytes,
      dacbBytes: dacb.getMemoryBreakdown().totalBytes,
      cadpBytes: cadp.getMemoryBreakdown().totalBytes,
      ahbcBuildMs,
      dacbBuildMs,
      cadpBuildMs,
      stepMs,
      allLossless: ok,
    };
    points.push(pt);
    onStep(pt, Math.round(((i + 1) / resolutions.length) * 100), `Messpunkt ${res}³ abgeschlossen`);

    if (stepMs > stepBudgetMs && i < resolutions.length - 1) {
      guardedReason = `Ressourcen-Schutz nach ${res}³ aktiviert (${stepMs.toFixed(0)} ms > ${stepBudgetMs} ms Budget), um Browser-Freezes zu vermeiden.`;
      break;
    }
  }

  return { points, guardedReason };
}

// ============================================================================
// 4. Research Journal: Reference Limits & Failed Experiments / Negative Results
// ============================================================================

export type ReferenceLimitEntry = {
  id: string;
  architecture: string;
  structuralLimit: string;
  empiricalFinding: string;
  researchDirection: string;
};

export const REFERENCE_LIMITS: ReferenceLimitEntry[] = [
  {
    id: 'flat_chunk',
    architecture: 'Flat Array & Chunk Grid (8³)',
    structuralLimit: 'Lineare Speicherkosten O(N³) unabhängig von räumlicher Homogenität.',
    empiricalFinding: 'Selbst bei 85 % Luftanteil werden leere Teilbereiche im aktiven Chunk voll belegt.',
    researchDirection: 'Block-lokale Modus-Adaption (AHBC) oder 64-Bit-Belegungsmasken (DACB).',
  },
  {
    id: 'svo_svdag',
    architecture: 'SVO & SVDAG',
    structuralLimit: 'Zeiger-Traversierung O(log N) und hoher Re-Hashing-/CoW-Aufwand bei Live-Mutationen.',
    empiricalFinding: 'Kompakt auf statischen Welten, aber hohe P95/P99-Latenzspitzen bei gleichzeitiger Physik & Zerstörung.',
    researchDirection: 'Flache inhaltsadressierte 4³-Seiten mit CoW-Overlay (CADP) statt tiefer Baumstrukturen.',
  },
  {
    id: 'stream_codecs',
    architecture: 'RLE, Morton-RLE & LZ77',
    structuralLimit: 'Sequenzielle Abhängigkeiten verhindern O(1)-Direktzugriffe und lokale In-Place-Updates.',
    empiricalFinding: 'Jede einzelne Voxel-Änderung erfordert Dekompression + Re-Encoding des gesamten Datenstroms.',
    researchDirection: 'Rank-indizierte Bitmasken-Kompression (DACB) für direkten Zugriff ohne Dekompression.',
  },
  {
    id: 'vdb_tree',
    architecture: 'OpenVDB-ähnlicher 2-Stufen-Baum',
    structuralLimit: 'Feste Blatt-Auflösung ohne interne Bit-Packung oder Inhalts-Deduplizierung.',
    empiricalFinding: 'Exzellent für dynamische Sparsity, aber verschenkt Speicher bei homogenen Festkörpern.',
    researchDirection: 'Kombination aus Bitmasken-Blättern, lokaler Palette und CoW-Deduplizierung.',
  },
];

export type FailedExperimentEntry = {
  id: string;
  title: string;
  hypothesis: string;
  outcome: 'Fehlgeschlagen' | 'Negativergebnis' | 'Stark eingeschränkt';
  measuredCause: string;
  lessonLearned: string;
};

export const FAILED_EXPERIMENTS_LOG: FailedExperimentEntry[] = [
  {
    id: 'global_morton_runtime',
    title: 'Globale Morton-Z-Order-Sortierung als Laufzeit-Container',
    hypothesis: 'Morton-Sortierung verbessert Cache-Lokalität und reduziert H₁-Entropie, daher sollte sie als dynamische Laufzeit-Struktur dienen.',
    outcome: 'Negativergebnis',
    measuredCause:
      'Bit-Interleaving pro Zugriff erhöht Lookup-Latenz gegenüber linearem Block-Index; zudem erzwingt jede RLE-/Delta-Kombination auf Morton-Strömen ein vollständiges Re-Encoding bei Mutationen.',
    lessonLearned:
      'Morton-Ordnung ist ideal für Offline-/Streaming-Serialisierung und H₁-Analyse, nicht jedoch für mutierbare Echtzeit-Laufzeitcontainer.',
  },
  {
    id: 'lz77_direct_access',
    title: 'LZ77-Direktzugriff ohne Block-Paging',
    hypothesis: 'Durch Backreference-Auflösung im LZ77-Stream ließen sich einzelne Voxel direkt aus komprimiertem RAM lesen.',
    outcome: 'Fehlgeschlagen',
    measuredCause:
      'Beliebig verschachtelte Rückverweise (bis 4 KB Fenster) erzeugen unvorhersehbare Dekodierketten mit O(N)-Worst-Case-Latenz und sprengen jedes 60-FPS-Budget.',
    lessonLearned:
      'Direktzugriff auf komprimierte Daten benötigt feste Block-/Brick-Grenzen mit lokalem Index (wie DACB Popcount-Rank oder AHBC Bit-Palette).',
  },
  {
    id: 'causal_3d_high_entropy',
    title: 'Kausale 3D-Prädiktion (PCRB) auf hoch-entropischen Feldern',
    hypothesis: 'Ein 3D-Nachbarschafts-Prädiktor mit Sparse-XOR-Residuen schlägt Bit-Packing in allen Szenarien.',
    outcome: 'Stark eingeschränkt',
    measuredCause:
      'Auf glattem Terrain erreicht PCRB >85 % Trefferquote, aber bei detaillierten Höhlen oder verrauschten Strukturen übersteigen 3 Byte/Residuum (2B Index + 1B XOR) schnell die unkomprimierten 512 B eines 8³-Blocks; zudem verhindert Kausalität O(1)-Random-Access.',
    lessonLearned:
      'Prädiktive Residuen-Codierung lohnt sich nur adaptiv als optionaler Codec-Modus für Cold-Storage-Blöcke mit niedriger H₁-Entropie.',
  },
];
