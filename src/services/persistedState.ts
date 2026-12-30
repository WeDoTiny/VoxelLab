import {
  BIT_DEPTHS, COMPRESSION_META, CUSTOM_LAYOUT_META, CUSTOM_PREFILTER_META,
  CUSTOM_QUALITY_META, DATA_STRUCTURE_META, HEATMAP_META, LOD_LEVELS, MESHING_META,
  PHYSICS_MODE_META, RESOLUTIONS, SCENE_PRESET_META, STREAMING_META, WORLD_SCALES,
} from '../constants';
import type { BenchmarkSnapshot, CustomArchitectureSpec, VoxelLabConfig } from '../types';

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (map: object, key: unknown) =>
  typeof key === 'string' && Object.hasOwn(map, key);
const oneOf = (choices: readonly unknown[], value: unknown) => choices.includes(value);
const range = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const integer = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const text = (v: unknown, max = 256) => typeof v === 'string' && v.length <= max;

export function isValidConfig(o: unknown): o is VoxelLabConfig {
  return record(o) &&
    own(SCENE_PRESET_META, o.preset) && integer(o.seed, 0, 0xffffffff) &&
    oneOf(RESOLUTIONS, o.resolution) && oneOf(WORLD_SCALES, o.worldScale) &&
    own(DATA_STRUCTURE_META, o.dataStructure) && oneOf(BIT_DEPTHS, o.bitDepth) &&
    own(COMPRESSION_META, o.compression) && own(MESHING_META, o.meshing) &&
    own(STREAMING_META, o.streamingMode) && own(PHYSICS_MODE_META, o.physicsMode) &&
    integer(o.viewRadius, 2, 24) && integer(o.ioBandwidthMBs, 25, 2000) &&
    oneOf(LOD_LEVELS, o.lodLevel) && own(HEATMAP_META, o.heatmapMode) &&
    typeof o.wireframe === 'boolean' && typeof o.showChunkBounds === 'boolean' &&
    typeof o.showOctree === 'boolean' && integer(o.sliceY, 10, 100) &&
    oneOf(['viewport','memory','benchmarks','architect','validation'], o.activeTab) &&
    (o.activeCustomArchId === null || text(o.activeCustomArchId));
}

export function isValidSnapshots(raw: unknown): raw is BenchmarkSnapshot[] {
  return Array.isArray(raw) && raw.length <= 40 && raw.every(o => record(o) &&
    text(o.id) && text(o.label) && text(o.timestamp) && own(SCENE_PRESET_META, o.preset) &&
    oneOf(RESOLUTIONS, o.resolution) && oneOf(WORLD_SCALES, o.worldScale) &&
    text(o.dataStructure) && oneOf(BIT_DEPTHS, o.bitDepth) &&
    own(COMPRESSION_META, o.compression) && own(MESHING_META, o.meshing) && oneOf(LOD_LEVELS, o.lodLevel) &&
    typeof o.losslessVerified === 'boolean' &&
    ['solidVoxels','totalVoxels','rawBytes','structureBytes','compressedBytes','worldProjectedBytes','triangles','vertices','drawCalls','vramBytes']
      .every(key => integer(o[key], 0, Number.MAX_SAFE_INTEGER)) &&
    ['compressionRatio','meshingMs','structureMs','compressionMs','decodeMs'].every(key => range(o[key],0,Number.MAX_SAFE_INTEGER)) &&
    range(o.fillRatio, 0, 100) && (o.fps === null || range(o.fps,0,10000))
  );
}

export function isValidCustomArchs(raw: unknown): raw is CustomArchitectureSpec[] {
  return Array.isArray(raw) && raw.length <= 20 && raw.every(o => record(o) &&
    text(o.id) && text(o.name) && own(CUSTOM_LAYOUT_META,o.layout) &&
    oneOf([2,4,8,16],o.blockSize) && oneOf([4,8,16,32],o.bitDepth) &&
    oneOf([2,4,8],o.pointerBytes) && typeof o.deduplicate === 'boolean' &&
    own(CUSTOM_PREFILTER_META,o.preFilter) && own(CUSTOM_QUALITY_META,o.qualityMode) &&
    own(COMPRESSION_META,o.compression) && own(MESHING_META,o.meshing)
  );
}
