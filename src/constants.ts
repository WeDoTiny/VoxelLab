import type {
  BitDepth,
  CompressionType,
  CustomArchitectureSpec,
  CustomLayoutKind,
  CustomPreFilter,
  CustomQualityMode,
  DataStructureType,
  GridResolution,
  HeatmapMode,
  LodLevel,
  MeshingType,
  MetricProvenance,
  PhysicsMode,
  ScenePreset,
  StreamingMode,
  VoxelLabConfig,
  WorldScale,
} from './types';

export const DEFAULT_CONFIG: VoxelLabConfig = {
  preset: 'alpine',
  seed: 42,
  resolution: 24,
  worldScale: 16,
  dataStructure: 'svo',
  bitDepth: 16,
  compression: 'palette',
  meshing: 'greedy',
  streamingMode: 'clipmap_lod',
  physicsMode: 'sand_gravity',
  viewRadius: 8,
  ioBandwidthMBs: 250,
  lodLevel: 0,
  heatmapMode: 'material',
  wireframe: false,
  showChunkBounds: true,
  showOctree: false,
  sliceY: 100,
  activeTab: 'viewport',
  activeCustomArchId: null,
};

export const DEFAULT_CUSTOM_ARCHITECTURES: CustomArchitectureSpec[] = [
  {
    id: 'custom_hybrid_brick',
    name: 'Hybrid 4³ Brick + LZ77',
    layout: 'brick_pool',
    blockSize: 4,
    bitDepth: 8,
    pointerBytes: 4,
    deduplicate: false,
    preFilter: 'none',
    qualityMode: 'lossless',
    compression: 'lz77',
    meshing: 'greedy',
  },
  {
    id: 'custom_compact_dag',
    name: 'Compact DAG + Surface Nets',
    layout: 'octree',
    blockSize: 8,
    bitDepth: 8,
    pointerBytes: 4,
    deduplicate: true,
    preFilter: 'morton',
    qualityMode: 'lossless',
    compression: 'morton_rle',
    meshing: 'surface_nets',
  },
  {
    id: 'custom_vdb_quant',
    name: 'VDB-2L + 4-Klassen-Quant.',
    layout: 'vdb_two_level',
    blockSize: 4,
    bitDepth: 4,
    pointerBytes: 4,
    deduplicate: false,
    preFilter: 'delta',
    qualityMode: 'quantize_4',
    compression: 'bitplane_rle',
    meshing: 'dual_contouring',
  },
];

export const PROVENANCE_META: Record<
  MetricProvenance,
  { badge: string; label: string; colorClass: string }
> = {
  real: {
    badge: 'REAL',
    label: 'Tatsächlicher Messwert (direkt ausgeführt & gemessen)',
    colorClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  },
  calculated: {
    badge: 'BERECHNET',
    label: 'Berechnete Datengröße (deterministisch aus realen Knoten/Bricks/Bit-Tiefe)',
    colorClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  },
  theoretical: {
    badge: 'THEORETISCH',
    label: 'Theoretische Grenze / Modell (Shannon-Entropie, VRAM-Layout, I/O-Limit)',
    colorClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  },
  projection: {
    badge: 'HOCHRECHNUNG',
    label: 'Skalierungs-Hochrechnung auf Weltgröße / Sichtweite',
    colorClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40',
  },
};

export const SCENE_PRESET_META: Record<
  ScenePreset,
  { label: string; description: string }
> = {
  alpine: {
    label: 'Alpin-Terrain',
    description: 'Schicht-Höhenfeld mit Fels, Gras, Schnee und Wasser',
  },
  caves: {
    label: 'Höhlensystem',
    description: '3D-Noise-Kavernen mit Überhängen und verdeckten Flächen',
  },
  archipelago: {
    label: 'Insel-Archipel',
    description: 'Schwebende Inseln mit hohem Luftanteil (ideal für SVO/Hash/Physik)',
  },
  architecture: {
    label: 'Voxel-Architektur',
    description: 'Stufenförmige Strukturen mit hoher Muster-Redundanz (ideal für SVDAG/LZ77)',
  },
};

export const PHYSICS_MODE_META: Record<
  PhysicsMode,
  { label: string; short: string; description: string }
> = {
  sand_gravity: {
    label: 'Granulare Schwerkraft',
    short: 'Sand/Geröll',
    description: 'Erde, Schnee & Sand fallen nach unten und rutschen diagonal ab',
  },
  fluid_flow: {
    label: 'Volumetrische Flüssigkeit',
    short: 'Flüssigkeit',
    description: 'Zelluläre 3D-Wasser-Ausbreitung in Hohlräume und Senken',
  },
  structural_collapse: {
    label: 'Struktur-Stabilität (BFS)',
    short: 'Einsturz',
    description: 'Prüft 3D-Bodenverbindung; abgetrennte Brücken/Inseln stürzen ein',
  },
  erosion_thermal: {
    label: 'Thermische Erosion',
    short: 'Erosion',
    description: 'Steile Klippen verwittern schrittweise zu Geröllhängen',
  },
};

export const DATA_STRUCTURE_META: Record<
  DataStructureType,
  { label: string; short: string; description: string }
> = {
  flat_array: {
    label: 'Flaches 3D-Array',
    short: 'Flat 3D',
    description: 'O(1)-Direktzugriff, speichert alle Voxel inkl. Luft',
  },
  chunk_grid: {
    label: 'Chunk-Gitter (8³)',
    short: 'Chunks 8³',
    description: 'Überspringt leere Sub-Chunks via Zeigertabelle',
  },
  svo: {
    label: 'Sparse Voxel Octree',
    short: 'SVO',
    description: 'Hierarchischer Oktalbaum, fasst homogene Bereiche zusammen',
  },
  brickmap: {
    label: 'Sparse Brickmap (4³)',
    short: 'Brickmap',
    description: '64-Bit-Belegungsmasken mit indirektem 4³-Brick-Pool',
  },
  svdag: {
    label: 'Sparse Voxel DAG',
    short: 'SVDAG',
    description: 'Deduplizierter Octree mit gemeinsam genutzten Teilbäumen',
  },
  sparse_hash: {
    label: 'Spatial Hash Map',
    short: 'Hash Map',
    description: 'Offene Hashtabelle (75% Lastfaktor), speichert nur solide Voxel',
  },
  vdb_tree: {
    label: 'VDB-Baum (8³→4³)',
    short: 'VDB Tree',
    description: 'Zweistufiger Bitmasken-Baum nach OpenVDB-Prinzip (Internal + Leaf)',
  },
};

export const COMPRESSION_META: Record<
  CompressionType,
  { label: string; short: string; description: string }
> = {
  none: {
    label: 'Unkomprimiert',
    short: 'Raw',
    description: 'Direkte Rohdaten ohne Kodierungs-Overhead',
  },
  rle: {
    label: 'Run-Length (RLE)',
    short: 'RLE',
    description: 'Verlustfreie Lauflängenkodierung im linearen Datenstrom',
  },
  palette: {
    label: 'Bit-Packed Palette',
    short: 'Palette',
    description: 'Pro-Chunk-Farbtabelle mit echtem Bit-Packing je Index',
  },
  morton_rle: {
    label: 'Morton Z-Order + RLE',
    short: 'Z-Order RLE',
    description: '3D-Z-Kurve für räumliche Lokalität + verlustfreie RLE',
  },
  delta_rle: {
    label: 'Delta-Prädiktion + RLE',
    short: 'Delta RLE',
    description: 'Differenzkodierung aufeinanderfolgender Voxel + RLE',
  },
  lz77: {
    label: 'LZ77 Sliding-Window',
    short: 'LZ77',
    description: 'Wörterbuch-Kompression wiederkehrender 3D-Mustersequenzen',
  },
  bitplane_rle: {
    label: 'Bit-Plane RLE',
    short: 'Bit-Plane',
    description: 'Zerlegt Voxel-Bytes in 8 Bit-Ebenen mit separater RLE',
  },
};

export const MESHING_META: Record<
  MeshingType,
  { label: string; short: string; description: string }
> = {
  naive: {
    label: 'Naives Meshing',
    short: 'Naiv',
    description: 'Erzeugt alle 6 Seiten pro Voxel ohne Nachbarprüfung',
  },
  culled: {
    label: 'Face Culling',
    short: 'Culled',
    description: 'Entfernt verdeckte Innenflächen zwischen Nachbar-Voxeln',
  },
  greedy: {
    label: 'Greedy Meshing',
    short: 'Greedy',
    description: 'Verschmilzt angrenzende koplanare Flächen zu großen Quads',
  },
  instanced: {
    label: 'GPU Instancing',
    short: 'Instanced',
    description: 'Rendert sichtbare Oberflächen-Voxel in einem Draw Call',
  },
  surface_nets: {
    label: 'Surface Nets (Glatt)',
    short: 'Surf. Nets',
    description: 'Duale Iso-Oberflächenrekonstruktion mit glatten Normalen',
  },
  dual_contouring: {
    label: 'Dual Contouring',
    short: 'Dual Cont.',
    description: 'Kanten-erhaltende Dual-Rekonstruktion mit QEF-Gewichtung',
  },
};

export const STREAMING_META: Record<
  StreamingMode,
  { label: string; short: string; description: string }
> = {
  ring_buffer: {
    label: 'Radialer Ring-Puffer',
    short: 'Ring-Puffer',
    description: 'Lädt alle Chunks im Radius gleichmäßig in voller Auflösung',
  },
  frustum_priority: {
    label: 'Frustum-Priorisiert',
    short: 'Frustum',
    description: 'Priorisiert 70°-Sichtkegel und reduziert Rückraum-Residenz',
  },
  clipmap_lod: {
    label: 'Clipmap-LOD-Ringe',
    short: 'Clipmap LOD',
    description: 'Kombiniert LOD 0 (nah), LOD 1 (mittel) und LOD 2 (fern)',
  },
  async_delta: {
    label: 'Asynchrones Kompr.-Streaming',
    short: 'Async Kompr.',
    description: 'Überträgt komprimierte Chunks mit Dekompression im Worker-Budget',
  },
};

export const CUSTOM_LAYOUT_META: Record<
  CustomLayoutKind,
  { label: string; description: string }
> = {
  flat: {
    label: 'Dichtes Array',
    description: 'Direkte lineare Ablage aller Zellen',
  },
  chunked: {
    label: 'Sub-Chunk-Gitter',
    description: 'Überspringt leere N³-Blöcke per Zeigertabelle',
  },
  octree: {
    label: 'Hierarchischer Octree',
    description: 'Rekursive Unterteilung (optional mit DAG-Deduplizierung)',
  },
  brick_pool: {
    label: 'Sparse Brick-Pool',
    description: 'Bitmaske pro aktivem Block + gepackte solide Voxel',
  },
  hash_sparse: {
    label: 'Spatial Hash Map',
    description: 'Hashtabelle ausschließlich für belegte Koordinaten',
  },
  vdb_two_level: {
    label: 'VDB 2-Ebenen-Baum',
    description: 'Hierarchische Internal- & Leaf-Bitmasken nach OpenVDB',
  },
};

export const CUSTOM_PREFILTER_META: Record<CustomPreFilter, { label: string }> = {
  none: { label: 'Kein Vorfilter' },
  morton: { label: 'Morton Z-Kurve' },
  delta: { label: 'Delta-Differenz' },
};

export const CUSTOM_QUALITY_META: Record<
  CustomQualityMode,
  { label: string; description: string }
> = {
  lossless: {
    label: 'Streng verlustfrei',
    description: '100% exakte Material-Rekonstruktion',
  },
  quantize_4: {
    label: '4-Klassen-Quantisierung (Experimentell)',
    description: 'Reduziert Materialien auf 4 Hauptklassen für höhere Kompression',
  },
};

export const HEATMAP_META: Record<HeatmapMode, { label: string }> = {
  material: { label: 'Material' },
  density: { label: 'Höhe / Tiefe' },
  lod: { label: 'LOD-Stufe' },
  overdraw: { label: 'Flächenkosten' },
};

export const RESOLUTIONS: GridResolution[] = [16, 24, 32, 48];
export const WORLD_SCALES: WorldScale[] = [1, 4, 16, 64, 256];
export const BIT_DEPTHS: BitDepth[] = [8, 16, 32];
export const LOD_LEVELS: LodLevel[] = [0, 1, 2];

export const MATERIAL_COLORS: Record<number, [number, number, number]> = {
  1: [0.38, 0.43, 0.50], // Fels / Stein
  2: [0.22, 0.68, 0.42], // Gras
  3: [0.89, 0.93, 0.98], // Schnee
  4: [0.11, 0.56, 0.85], // Wasser
  5: [0.53, 0.36, 0.24], // Erde
  6: [0.22, 0.25, 0.32], // Basalt
  7: [0.68, 0.72, 0.78], // Beton
  8: [0.96, 0.62, 0.04], // Energie / Sand / Akzent Amber
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('de-DE').format(Math.round(n));
}
