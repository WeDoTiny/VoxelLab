export type ScenePreset = 'alpine' | 'caves' | 'archipelago' | 'architecture';

export type MetricProvenance = 'real' | 'calculated' | 'theoretical' | 'projection';

export type TimingStats = {
  passes: number;
  minMs: number;
  maxMs: number;
  meanMs: number;
  medianMs: number;
  stdDevMs: number;
  p95Ms: number;
  p99Ms: number;
};

export type ShannonBound = {
  entropyBitsPerVoxel: number;
  theoreticalMinBytes: number;
  uniqueSymbols: number;
};

export type DataStructureType =
  | 'flat_array'
  | 'chunk_grid'
  | 'svo'
  | 'brickmap'
  | 'svdag'
  | 'sparse_hash'
  | 'vdb_tree';

export type CompressionType =
  | 'none'
  | 'rle'
  | 'palette'
  | 'morton_rle'
  | 'delta_rle'
  | 'lz77'
  | 'bitplane_rle';

export type MeshingType =
  | 'naive'
  | 'culled'
  | 'greedy'
  | 'instanced'
  | 'surface_nets'
  | 'dual_contouring';

export type StreamingMode =
  | 'ring_buffer'
  | 'frustum_priority'
  | 'clipmap_lod'
  | 'async_delta';

export type PhysicsMode =
  | 'sand_gravity'
  | 'fluid_flow'
  | 'structural_collapse'
  | 'erosion_thermal';

export type HeatmapMode =
  | 'material'
  | 'density'
  | 'lod'
  | 'overdraw';

export type BitDepth = 8 | 16 | 32;

export type GridResolution = 16 | 24 | 32 | 48;

export type WorldScale = 1 | 4 | 16 | 64 | 256;

export type LodLevel = 0 | 1 | 2;

export type InteractionTool =
  | 'orbit'
  | 'add'
  | 'carve'
  | 'crater'
  | 'pour_water'
  | 'drop_sand';

export type WorkspaceTab =
  | 'viewport'
  | 'memory'
  | 'benchmarks'
  | 'architect'
  | 'validation';

export type CustomLayoutKind =
  | 'flat'
  | 'chunked'
  | 'octree'
  | 'brick_pool'
  | 'hash_sparse'
  | 'vdb_two_level';

export type CustomPreFilter = 'none' | 'morton' | 'delta';

export type CustomQualityMode = 'lossless' | 'quantize_4';

export type CustomArchitectureSpec = {
  id: string;
  name: string;
  layout: CustomLayoutKind;
  blockSize: 2 | 4 | 8 | 16;
  bitDepth: 4 | 8 | 16 | 32;
  pointerBytes: 2 | 4 | 8;
  deduplicate: boolean;
  preFilter: CustomPreFilter;
  qualityMode: CustomQualityMode;
  compression: CompressionType;
  meshing: MeshingType;
};

export type VoxelLabConfig = {
  preset: ScenePreset;
  seed: number;
  resolution: GridResolution;
  worldScale: WorldScale;
  dataStructure: DataStructureType;
  bitDepth: BitDepth;
  compression: CompressionType;
  meshing: MeshingType;
  streamingMode: StreamingMode;
  physicsMode: PhysicsMode;
  viewRadius: number;
  ioBandwidthMBs: number;
  lodLevel: LodLevel;
  heatmapMode: HeatmapMode;
  wireframe: boolean;
  showChunkBounds: boolean;
  showOctree: boolean;
  sliceY: number;
  activeTab: WorkspaceTab;
  activeCustomArchId: string | null;
};

export type PhysicsStepResult = {
  tick: number;
  movedVoxels: number;
  activeDynamicVoxels: number;
  collapsedVoxels: number;
  stepMs: number;
  equilibrium: boolean;
};

export type BenchmarkSnapshot = {
  id: string;
  label: string;
  timestamp: string;
  preset: ScenePreset;
  resolution: GridResolution;
  worldScale: WorldScale;
  dataStructure: string;
  bitDepth: number;
  compression: CompressionType;
  meshing: MeshingType;
  lodLevel: LodLevel;
  solidVoxels: number;
  totalVoxels: number;
  fillRatio: number;
  rawBytes: number;
  structureBytes: number;
  compressedBytes: number;
  worldProjectedBytes: number;
  compressionRatio: number;
  losslessVerified: boolean;
  triangles: number;
  vertices: number;
  drawCalls: number;
  vramBytes: number;
  meshingMs: number;
  structureMs: number;
  compressionMs: number;
  decodeMs: number;
  fps: number | null;
};

export type OctreeBox = {
  x: number;
  y: number;
  z: number;
  size: number;
  depth: number;
};

export type VoxelVolume = {
  size: number;
  data: Uint8Array;
  solidCount: number;
  totalCount: number;
  genMs: number;
};

export type StructureAnalysis = {
  type: DataStructureType;
  bytes: number;
  nodeCount: number;
  leafCount: number;
  uniqueSubtrees: number;
  buildMs: number;
  stdDevMs: number;
  timing: TimingStats;
  losslessVerified: boolean;
  mismatchedVoxels: number;
  octreeBoxes: OctreeBox[];
};

export type CompressionAnalysis = {
  type: CompressionType;
  rawBytes: number;
  bitstream8BitBytes: number;
  compressedBytes: number;
  ratio: number;
  savingsPct: number;
  encodeMs: number;
  decodeMs: number;
  stdDevMs: number;
  encodeTiming: TimingStats;
  decodeTiming: TimingStats;
  losslessVerified: boolean;
  mismatchedVoxels: number;
  paletteSize: number;
};

export type MeshResult = {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  triangles: number;
  vertices: number;
  drawCalls: number;
  vramBytes: number;
  buildMs: number;
  instancePositions: Float32Array | null;
  instanceColors: Float32Array | null;
  instanceCount: number;
};

export type StreamingAnalysis = {
  mode: StreamingMode;
  residentChunks: number;
  activeFullChunks: number;
  lod1Chunks: number;
  lod2Chunks: number;
  residentRamBytes: number;
  transferPayloadBytes: number;
  estimatedLoadTimeMs: number;
  chunksPerFrameAt60Fps: number;
};

export type SuiteComparisonRow = {
  category: 'structure' | 'compression' | 'meshing' | 'streaming' | 'custom';
  id: string;
  name: string;
  bytes: number;
  bytesProvenance: MetricProvenance;
  worldBytes: number;
  triangles: number;
  timeMs: number;
  decodeMs: number;
  stdDevMs: number;
  timing: TimingStats;
  ratio: number;
  losslessVerified: boolean;
  note: string;
};

export type CustomArchEvaluation = {
  spec: CustomArchitectureSpec;
  structureBytes: number;
  compressedBytes: number;
  worldBytes: number;
  ratio: number;
  triangles: number;
  vramBytes: number;
  totalTimeMs: number;
  encodeMs: number;
  decodeMs: number;
  meshingMs: number;
  losslessVerified: boolean;
  mismatchedVoxels: number;
  exactMatchPct: number;
  activeBlocks: number;
};
