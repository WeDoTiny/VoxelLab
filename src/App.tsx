import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browserHost } from './services/browserHost';
import {
  Activity,
  BarChart3,
  Box,
  Camera,
  Check,
  Cpu,
  Database,
  Droplets,
  Eraser,
  Eye,
  Flame,
  Gauge,
  Grid,
  Hammer,
  HardDrive,
  Info,
  Layers,
  Mouse,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Sliders,
  Sparkles,
  Wrench,
  Zap,
} from 'lucide-react';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { ArchitectLab } from './components/ArchitectLab';
import { IntroModal } from './components/IntroModal';
import { ValidationLab } from './components/ValidationLab';
import { VoxelViewport } from './components/VoxelViewport';
import {
  BIT_DEPTHS,
  COMPRESSION_META,
  DATA_STRUCTURE_META,
  DEFAULT_CONFIG,
  DEFAULT_CUSTOM_ARCHITECTURES,
  HEATMAP_META,
  LOD_LEVELS,
  MESHING_META,
  PHYSICS_MODE_META,
  PROVENANCE_META,
  RESOLUTIONS,
  SCENE_PRESET_META,
  STREAMING_META,
  WORLD_SCALES,
  formatBytes,
  formatNumber,
} from './constants';
import { useFlowState } from './hooks/useFlowState';
import {
  analyzeCompression,
  analyzeDataStructure,
  analyzeStreaming,
  applyLod,
  buildVoxelMesh,
  generateVoxelVolume,
  runFullBenchmarkSuite,
} from './services/voxelEngine';
import { applyPhysicsBrush, stepVoxelPhysics } from './services/voxelPhysics';
import type {
  BenchmarkSnapshot,
  BitDepth,
  CompressionType,
  CustomArchitectureSpec,
  DataStructureType,
  GridResolution,
  HeatmapMode,
  InteractionTool,
  LodLevel,
  MeshingType,
  PhysicsMode,
  PhysicsStepResult,
  ScenePreset,
  StreamingMode,
  VoxelLabConfig,
  VoxelVolume,
  WorkspaceTab,
  WorldScale,
} from './types';

import { isValidConfig, isValidSnapshots, isValidCustomArchs } from './services/persistedState';

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function App() {
  const [config, setConfig] = useFlowState<VoxelLabConfig>(
    'voxellab.config.v3',
    DEFAULT_CONFIG,
    isValidConfig,
  );
  const [snapshots, setSnapshots] = useFlowState<BenchmarkSnapshot[]>(
    'voxellab.snapshots.v2',
    [],
    isValidSnapshots,
  );
  const [customArchs, setCustomArchs] = useFlowState<CustomArchitectureSpec[]>(
    'voxellab.custom_archs.v2',
    DEFAULT_CUSTOM_ARCHITECTURES,
    isValidCustomArchs,
  );

  // Ephemeral UI & Simulation State
  const [showIntro, setShowIntro] = useState(true);
  const [tool, setTool] = useState<InteractionTool>('orbit');
  const [liveFps, setLiveFps] = useState<number | null>(null);
  const [rendererUnavailable, setRendererUnavailable] = useState(false);
  useEffect(() => {
    if (config.activeTab !== 'viewport') { setLiveFps(null); setRendererUnavailable(false); }
  }, [config.activeTab]);
  const handleRenderError = useCallback(() => { setLiveFps(null); setRendererUnavailable(true); }, []);
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [simVolume, setSimVolume] = useState<VoxelVolume | null>(null);
  const [physicsStats, setPhysicsStats] = useState<PhysicsStepResult | null>(null);
  const [physicsRunning, setPhysicsRunning] = useState(false);
  const [suiteTick, setSuiteTick] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [snapFlash, setSnapFlash] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const updateConfig = useCallback(
    <K extends keyof VoxelLabConfig>(key: K, value: VoxelLabConfig[K]) => {
      setConfig((prev) => ({ ...prev, [key]: value }));
    },
    [setConfig],
  );

  // 1. Procedural Base Volume
  const proceduralVolume = useMemo(
    () => generateVoxelVolume(config.preset, config.resolution, config.seed, edits),
    [config.preset, config.resolution, config.seed, edits],
  );

  // Clear active physics volume when base scene parameters change
  useEffect(() => {
    setSimVolume(null);
    setPhysicsStats(null);
    setPhysicsRunning(false);
  }, [config.preset, config.resolution, config.seed]);

  const effectiveBaseVolume = simVolume ?? proceduralVolume;

  // 2. LOD-scaled Volume
  const activeVolume = useMemo(
    () => applyLod(effectiveBaseVolume, config.lodLevel),
    [effectiveBaseVolume, config.lodLevel],
  );

  // Physics Stepper (1 or N ticks)
  const runPhysicsTicks = useCallback(
    (steps: number) => {
      let cur = simVolume ?? proceduralVolume;
      let tick = physicsStats?.tick ?? 0;
      let lastStats: PhysicsStepResult | null = null;

      for (let i = 0; i < steps; i++) {
        const res = stepVoxelPhysics(cur, config.physicsMode, tick);
        cur = res.nextVolume;
        tick = res.stats.tick;
        lastStats = res.stats;
        if (res.stats.equilibrium) break;
      }

      setSimVolume(cur);
      if (lastStats) {
        setPhysicsStats(lastStats);
        if (lastStats.equilibrium) {
          setPhysicsRunning(false);
        }
      }
    },
    [simVolume, proceduralVolume, physicsStats?.tick, config.physicsMode],
  );

  // Bounded client-side 3D cellular physics animation loop (auto-stops at equilibrium)
  useEffect(() => {
    if (!physicsRunning) return;
    const id = window.setTimeout(() => {
      runPhysicsTicks(1);
    }, 110);
    return () => window.clearTimeout(id);
  }, [physicsRunning, runPhysicsTicks, simVolume]);

  const handleResetPhysics = useCallback(() => {
    setPhysicsRunning(false);
    setSimVolume(null);
    setPhysicsStats(null);
    setEdits({});
  }, []);

  // 3. Real Data Structure Analysis with Round-Trip Lossless Verification
  const structureAnalysis = useMemo(
    () =>
      analyzeDataStructure(
        activeVolume,
        config.dataStructure,
        config.bitDepth,
        config.showOctree && (config.dataStructure === 'svo' || config.dataStructure === 'svdag'),
        3,
      ),
    [activeVolume, config.dataStructure, config.bitDepth, config.showOctree],
  );

  const octreeOverlayBoxes = useMemo(() => {
    if (!config.showOctree) return [];
    if (config.dataStructure === 'svo' || config.dataStructure === 'svdag') {
      return structureAnalysis.octreeBoxes;
    }
    return analyzeDataStructure(activeVolume, 'svo', config.bitDepth, true, 1).octreeBoxes;
  }, [
    config.showOctree,
    config.dataStructure,
    structureAnalysis.octreeBoxes,
    activeVolume,
    config.bitDepth,
  ]);

  // 4. Real Bitstream Compression Analysis
  const compressionAnalysis = useMemo(
    () => analyzeCompression(activeVolume, config.compression, config.bitDepth, 3),
    [activeVolume, config.compression, config.bitDepth],
  );

  // 5. Real 3D Surface Reconstruction & Meshing
  const meshResult = useMemo(
    () =>
      buildVoxelMesh(
        activeVolume,
        config.meshing,
        config.heatmapMode,
        config.lodLevel,
        config.sliceY,
      ),
    [activeVolume, config.meshing, config.heatmapMode, config.lodLevel, config.sliceY],
  );

  // 6. Streaming Pipeline Analysis
  const streamingAnalysis = useMemo(
    () =>
      analyzeStreaming(
        config.streamingMode,
        config.viewRadius,
        config.ioBandwidthMBs,
        structureAnalysis.bytes,
        compressionAnalysis.compressedBytes,
        compressionAnalysis.decodeMs,
        meshResult.buildMs,
      ),
    [
      config.streamingMode,
      config.viewRadius,
      config.ioBandwidthMBs,
      structureAnalysis.bytes,
      compressionAnalysis.compressedBytes,
      compressionAnalysis.decodeMs,
      meshResult.buildMs,
    ],
  );

  // 7. Full Objective Benchmark Suite
  const suiteRows = useMemo(() => {
    void suiteTick;
    return runFullBenchmarkSuite(
      activeVolume,
      config.bitDepth,
      config.worldScale,
      config.lodLevel,
      config.viewRadius,
      config.ioBandwidthMBs,
      customArchs,
    );
  }, [
    activeVolume,
    config.bitDepth,
    config.worldScale,
    config.lodLevel,
    config.viewRadius,
    config.ioBandwidthMBs,
    customArchs,
    suiteTick,
  ]);

  // Interactive 3D Sculpting & Volumetric Physics Brushes
  const handleVoxelEdit = useCallback(
    (x: number, y: number, z: number, mode: Exclude<InteractionTool, 'orbit'>) => {
      const factor = config.lodLevel === 0 ? 1 : config.lodLevel === 1 ? 2 : 4;
      const bx = x * factor;
      const by = y * factor;
      const bz = z * factor;
      if (
        bx < 0 ||
        bx >= config.resolution ||
        by < 0 ||
        by >= config.resolution ||
        bz < 0 ||
        bz >= config.resolution
      ) {
        return;
      }

      if (mode === 'crater' || mode === 'pour_water' || mode === 'drop_sand') {
        const current = simVolume ?? proceduralVolume;
        const radius = Math.max(2, Math.floor(config.resolution / 8));
        const updated = applyPhysicsBrush(current, bx, by, bz, mode, radius);
        setSimVolume(updated);
        return;
      }

      if (simVolume) {
        const s = simVolume.size;
        const nextData = new Uint8Array(simVolume.data);
        let solidCount = simVolume.solidCount;
        for (let dy = 0; dy < factor; dy++) {
          for (let dz = 0; dz < factor; dz++) {
            for (let dx = 0; dx < factor; dx++) {
              const ex = bx + dx;
              const ey = by + dy;
              const ez = bz + dz;
              if (ex < s && ey < s && ez < s) {
                const i = ex + ez * s + ey * s * s;
                const prev = nextData[i];
                const nextVal = mode === 'add' ? 8 : 0;
                if (prev === 0 && nextVal !== 0) solidCount++;
                else if (prev !== 0 && nextVal === 0) solidCount--;
                nextData[i] = nextVal;
              }
            }
          }
        }
        setSimVolume({ ...simVolume, data: nextData, solidCount });
        return;
      }

      setEdits((prev) => {
        const next = { ...prev };
        for (let dy = 0; dy < factor; dy++) {
          for (let dz = 0; dz < factor; dz++) {
            for (let dx = 0; dx < factor; dx++) {
              const ex = bx + dx;
              const ey = by + dy;
              const ez = bz + dz;
              if (
                ex < config.resolution &&
                ey < config.resolution &&
                ez < config.resolution
              ) {
                next[`${ex},${ey},${ez}`] = mode === 'add' ? 8 : 0;
              }
            }
          }
        }
        return next;
      });
    },
    [config.lodLevel, config.resolution, simVolume, proceduralVolume],
  );

  // Custom Architecture Handlers
  const handleAddCustomArch = useCallback(
    (spec: CustomArchitectureSpec) => {
      setCustomArchs((prev) => [spec, ...prev].slice(0, 20));
    },
    [setCustomArchs],
  );

  const handleDeleteCustomArch = useCallback(
    (id: string) => {
      setCustomArchs((prev) => prev.filter((a) => a.id !== id));
      setConfig((prev) =>
        prev.activeCustomArchId === id ? { ...prev, activeCustomArchId: null } : prev,
      );
    },
    [setCustomArchs, setConfig],
  );

  const handleVisualizeCustomArch = useCallback(
    (spec: CustomArchitectureSpec) => {
      const mappedStructure: DataStructureType =
        spec.layout === 'flat'
          ? 'flat_array'
          : spec.layout === 'chunked'
            ? 'chunk_grid'
            : spec.layout === 'brick_pool'
              ? 'brickmap'
              : spec.layout === 'hash_sparse'
                ? 'sparse_hash'
                : spec.layout === 'vdb_two_level'
                  ? 'vdb_tree'
                  : spec.deduplicate
                    ? 'svdag'
                    : 'svo';
      const mappedBits: BitDepth = spec.bitDepth === 4 ? 8 : spec.bitDepth;
      setConfig((prev) => ({
        ...prev,
        dataStructure: mappedStructure,
        bitDepth: mappedBits,
        compression: spec.compression,
        meshing: spec.meshing,
        showOctree: spec.layout === 'octree',
        activeCustomArchId: spec.id,
        activeTab: 'viewport',
      }));
    },
    [setConfig],
  );

  // Capture Benchmark Snapshot
  const handleCaptureSnapshot = useCallback(() => {
    const worldChunks = config.worldScale * config.worldScale;
    const rawBytes = Math.ceil(activeVolume.totalCount * (config.bitDepth / 8));
    const snap: BenchmarkSnapshot = {
      id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: `Test #${snapshots.length + 1}`,
      timestamp: new Date().toLocaleTimeString('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      preset: config.preset,
      resolution: config.resolution,
      worldScale: config.worldScale,
      dataStructure: DATA_STRUCTURE_META[config.dataStructure].short,
      bitDepth: config.bitDepth,
      compression: config.compression,
      meshing: config.meshing,
      lodLevel: config.lodLevel,
      solidVoxels: activeVolume.solidCount,
      totalVoxels: activeVolume.totalCount,
      fillRatio: (activeVolume.solidCount / Math.max(1, activeVolume.totalCount)) * 100,
      rawBytes,
      structureBytes: structureAnalysis.bytes,
      compressedBytes: compressionAnalysis.compressedBytes,
      worldProjectedBytes: structureAnalysis.bytes * worldChunks,
      compressionRatio: compressionAnalysis.ratio,
      losslessVerified:
        structureAnalysis.losslessVerified && compressionAnalysis.losslessVerified,
      triangles: meshResult.triangles,
      vertices: meshResult.vertices,
      drawCalls: meshResult.drawCalls,
      vramBytes: meshResult.vramBytes,
      meshingMs: meshResult.buildMs,
      structureMs: structureAnalysis.buildMs,
      compressionMs: compressionAnalysis.encodeMs,
      decodeMs: compressionAnalysis.decodeMs,
      fps: liveFps,
    };
    setSnapshots((prev) => [snap, ...prev].slice(0, 40));
    setSnapFlash(true);
    setTimeout(() => setSnapFlash(false), 1200);
  }, [
    config,
    activeVolume,
    structureAnalysis,
    compressionAnalysis,
    meshResult,
    liveFps,
    snapshots.length,
    setSnapshots,
  ]);

  const handleDeleteSnapshot = useCallback(
    (id: string) => {
      setSnapshots((prev) => prev.filter((s) => s.id !== id));
    },
    [setSnapshots],
  );

  // Download 3D viewport PNG locally
  const handleSaveViewport = useCallback(async () => {
    if (!canvasRef.current || saveState === 'saving') return;
    setSaveState('saving');
    setErrorMsg(null);
    try {
      const dataUrl = canvasRef.current.toDataURL('image/png');
      const base64 = dataUrl.split(',')[1];
      await browserHost.download({
        base64,
        mimeType: 'image/png',
        filename: `VoxelLab_${config.preset}_${config.meshing}_${config.resolution}.png`,
      });
      setSaveState('saved');
      setTimeout(() => setSaveState('idle'), 2000);
    } catch {
      setSaveState('error');
      setErrorMsg('3D-Snapshot konnte nicht als PNG heruntergeladen werden.');
      setTimeout(() => setSaveState('idle'), 2500);
    }
  }, [config.preset, config.meshing, config.resolution, saveState]);

  // Export JSON via browserHost.download
  const handleExportJson = useCallback(async () => {
    setErrorMsg(null);
    try {
      const payload = {
        tool: 'VoxelLab',
        exportedAt: new Date().toISOString(),
        provenanceLegend: PROVENANCE_META,
        testConditions: {
          preset: config.preset,
          seed: config.seed,
          resolution: config.resolution,
          activeLodResolution: activeVolume.size,
          lodLevel: config.lodLevel,
          bitDepth: config.bitDepth,
          worldScale: config.worldScale,
          viewRadius: config.viewRadius,
          ioBandwidthMBs: config.ioBandwidthMBs,
          physicsMode: config.physicsMode,
        },
        physicsTelemetry: physicsStats,
        suiteBenchmarks: suiteRows,
        customArchitectures: customArchs,
        savedSnapshots: snapshots,
      };
      const base64 = utf8ToBase64(JSON.stringify(payload, null, 2));
      await browserHost.download({
        base64,
        mimeType: 'application/json',
        filename: `voxellab_benchmarks_${config.preset}_${config.resolution}.json`,
      });
    } catch {
      setErrorMsg('JSON-Export fehlgeschlagen.');
    }
  }, [config, activeVolume.size, physicsStats, suiteRows, customArchs, snapshots]);

  // Export CSV via browserHost.download
  const handleExportCsv = useCallback(async () => {
    setErrorMsg(null);
    try {
      const header = [
        'Kategorie',
        'Verfahren',
        'Bytes_Typ',
        'Bytes_Chunk',
        'Bytes_Welt_Hochrechnung',
        'Dreiecke_Real',
        'Min_ms_Real',
        'Median_ms_Real',
        'Mean_ms_Real',
        'StdDev_ms_Real',
        'P95_ms_Real',
        'P99_ms_Real',
        'Decode_ms_Real',
        'Faktor',
        'Verlustfrei_Verifiziert',
        'Hinweis',
      ].join(',');
      const lines = suiteRows.map((r) =>
        [
          r.category,
          `"${r.name}"`,
          PROVENANCE_META[r.bytesProvenance].badge,
          Math.round(r.bytes),
          Math.round(r.worldBytes),
          r.triangles,
          r.timing.minMs.toFixed(3),
          r.timeMs.toFixed(3),
          r.timing.meanMs.toFixed(3),
          r.stdDevMs.toFixed(3),
          r.timing.p95Ms.toFixed(3),
          r.timing.p99Ms.toFixed(3),
          r.decodeMs.toFixed(3),
          r.ratio.toFixed(2),
          r.losslessVerified ? 'JA' : 'NEIN',
          `"${r.note}"`,
        ].join(','),
      );
      const csv = [header, ...lines].join('\n');
      const base64 = utf8ToBase64(csv);
      await browserHost.download({
        base64,
        mimeType: 'text/csv',
        filename: `voxellab_suite_${config.preset}_${config.resolution}.csv`,
      });
    } catch {
      setErrorMsg('CSV-Export fehlgeschlagen.');
    }
  }, [config.preset, config.resolution, suiteRows]);

  // Export Structured Markdown Research Report via browserHost.download
  const handleExportMarkdown = useCallback(async () => {
    setErrorMsg(null);
    try {
      const lines: string[] = [
        `# VoxelLab Forschungs- & Validierungsbericht`,
        ``,
        `- **Zeitpunkt:** ${new Date().toLocaleString('de-DE')}`,
        `- **Testszene:** ${SCENE_PRESET_META[config.preset].label} (Seed #${config.seed})`,
        `- **Auflösung / LOD:** ${config.resolution}³ (Aktiv: ${activeVolume.size}³, LOD ${config.lodLevel})`,
        `- **Belegung [REAL]:** ${formatNumber(activeVolume.solidCount)} / ${formatNumber(activeVolume.totalCount)} Voxel (${((activeVolume.solidCount / Math.max(1, activeVolume.totalCount)) * 100).toFixed(1)}%)`,
        `- **Bit-Tiefe:** ${config.bitDepth}-Bit | **Welt-Hochrechnung:** ${config.worldScale}×${config.worldScale} Chunks`,
        `- **Streaming:** ${STREAMING_META[config.streamingMode].label} (Radius ${config.viewRadius} Chunks, ${config.ioBandwidthMBs} MB/s)`,
        ``,
        `## Kennzeichnung der Messwerte (4-stufige Trennung)`,
        `- **REAL:** Direkt gemessene 8-Bit-Bitstreams, Dreiecke, 5-Pass-Statistik (Warm-up, Min/Max/Median/Mean/σ/P95/P99) und Round-Trip-Verlustfreiheit.`,
        `- **BERECHNET:** Deterministisch berechnete Speicher-/Zeiger-Strukturen, 16/32-Bit-Nutzdaten und GPU-Buffer-Layouts.`,
        `- **THEORETISCH:** Informationstheoretische Grenzen (Shannon-Entropie H₀) und analytische Komplexitätsgrenzen.`,
        `- **HOCHRECHNUNG:** Lineare/räumliche Skalierungs-Projektion auf Weltgröße und Streaming-Sichtweite.`,
        ``,
        `## Standardisierte Benchmark-Matrix (Warm-up + 5 Passes)`,
        `| Kategorie | Verfahren | Typ | Speicher | Welt-Hochr. | Dreiecke | Min / Med / P95 / P99 [REAL] | Verlustfrei |`,
        `| --- | --- | --- | --- | --- | --- | --- | --- |`,
        ...suiteRows.map(
          (r) =>
            `| ${r.category} | ${r.name} | ${PROVENANCE_META[r.bytesProvenance].badge} | ${formatBytes(r.bytes)} | ${formatBytes(r.worldBytes)} | ${formatNumber(r.triangles)} | ${r.timing.minMs.toFixed(2)} / ${r.timeMs.toFixed(2)} / ${r.timing.p95Ms.toFixed(2)} / ${r.timing.p99Ms.toFixed(2)} ms | ${r.losslessVerified ? 'JA' : 'QUANT.'} |`,
        ),
      ];

      if (physicsStats) {
        lines.push(
          ``,
          `## Volumetrische Physik-Messung [REAL]`,
          `- **Modus:** ${PHYSICS_MODE_META[config.physicsMode].label}`,
          `- **Letzter Tick:** #${physicsStats.tick} (${physicsStats.movedVoxels} bewegte Voxel, ${physicsStats.stepMs.toFixed(2)} ms/Tick, Status: ${physicsStats.equilibrium ? 'Gleichgewicht' : 'Aktiv'})`,
        );
      }

      const md = lines.join('\n');
      const base64 = utf8ToBase64(md);
      await browserHost.download({
        base64,
        mimeType: 'text/markdown',
        filename: `voxellab_bericht_${config.preset}_${config.resolution}.md`,
      });
    } catch {
      setErrorMsg('Markdown-Bericht konnte nicht exportiert werden.');
    }
  }, [config, activeVolume, suiteRows, physicsStats]);

  const editCount = Object.keys(edits).length;
  const allLossless =
    structureAnalysis.losslessVerified && compressionAnalysis.losslessVerified;

  return (
    <div className="h-screen w-full flex flex-col bg-[#060911] text-slate-100 overflow-hidden">

      <IntroModal open={showIntro} onClose={() => setShowIntro(false)} />

      {/* Compact Workspace Navigation & Tool Strip */}
      <nav className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/90 bg-slate-950">
        <div className="flex flex-wrap items-center gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800">
          {(
            [
              { id: 'viewport', label: '3D-Labor', icon: Box },
              { id: 'memory', label: 'Speicher & Streaming', icon: Database },
              { id: 'benchmarks', label: `Benchmarks (${snapshots.length})`, icon: BarChart3 },
              { id: 'architect', label: `Architektur-Labor (${customArchs.length})`, icon: Wrench },
              { id: 'validation', label: 'Forschung & Tests', icon: Gauge },
            ] as Array<{
              id: WorkspaceTab;
              label: string;
              icon: React.ComponentType<{ size?: number }>;
            }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = config.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => updateConfig('activeTab', tab.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {config.activeTab === 'viewport' && (
            <button
              type="button"
              onClick={handleSaveViewport}
              disabled={saveState === 'saving' || rendererUnavailable || liveFps === null}
              className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {saveState === 'saved' ? (
                <Check size={14} className="text-emerald-400" />
              ) : (
                <Camera size={14} className="text-cyan-400" />
              )}
              <span>
                {saveState === 'saving'
                  ? 'Speichert...'
                  : saveState === 'saved'
                    ? 'Download angefordert'
                    : 'PNG herunterladen'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowIntro(true)}
            title="Über VoxelLab"
            className="p-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <Info size={15} />
          </button>
        </div>
      </nav>

      {errorMsg && (
        <div className="shrink-0 px-3 py-1.5 bg-rose-950/80 border-b border-rose-800 text-rose-200 text-xs flex items-center justify-between">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-300 hover:text-white cursor-pointer"
          >
            Schließen
          </button>
        </div>
      )}

      {/* Main Responsive Split Workspace */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
        {/* Primary Viewport / Analytics / Architect Stage */}
        <main
          className={`order-1 overflow-hidden relative ${
            config.activeTab === 'viewport'
              ? 'shrink-0 min-h-[260px] max-h-[46vh] md:max-h-none md:min-h-0 md:flex-1'
              : 'flex-1 min-h-0'
          }`}
        >
          {config.activeTab === 'viewport' ? (
            <>
              <VoxelViewport
                mesh={meshResult}
                gridSize={activeVolume.size}
                wireframe={config.wireframe}
                showChunkBounds={config.showChunkBounds}
                showOctree={config.showOctree}
                octreeBoxes={octreeOverlayBoxes}
                tool={tool}
                onVoxelEdit={handleVoxelEdit}
                onFpsUpdate={setLiveFps}
                onRenderError={handleRenderError}
                canvasRef={canvasRef}
              />

              {/* Top-Left Real-Time Telemetry HUD */}
              <div
                className="pointer-events-none absolute top-2.5 left-2.5 flex flex-wrap gap-1.5 max-w-[calc(100%-1.25rem)]"
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                <div className="px-2 py-1 rounded-md bg-slate-950/85 border border-slate-800/90 backdrop-blur text-[11px] flex items-center gap-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full ${liveFps === null ? 'bg-slate-400' : 'bg-emerald-400'}`} />
                  <span className="text-slate-300 font-semibold">{liveFps === null ? (rendererUnavailable ? 'FPS nicht verfügbar' : 'FPS wird gemessen…') : `${liveFps} FPS`}</span>
                </div>
                <div className="px-2 py-1 rounded-md bg-slate-950/85 border border-slate-800/90 backdrop-blur text-[11px] text-amber-300">
                  {formatNumber(meshResult.triangles)} Tris
                </div>
                <div className="px-2 py-1 rounded-md bg-slate-950/85 border border-slate-800/90 backdrop-blur text-[11px] text-cyan-300">
                  {MESHING_META[config.meshing].short} {meshResult.buildMs.toFixed(1)} ms
                </div>
                <div className="px-2 py-1 rounded-md bg-slate-950/85 border border-slate-800/90 backdrop-blur text-[11px] text-indigo-300">
                  {DATA_STRUCTURE_META[config.dataStructure].short}:{' '}
                  {formatBytes(structureAnalysis.bytes)}
                </div>
                <div className="px-2 py-1 rounded-md bg-slate-950/85 border border-slate-800/90 backdrop-blur text-[11px] text-emerald-300">
                  {COMPRESSION_META[config.compression].short}:{' '}
                  {formatBytes(compressionAnalysis.compressedBytes)} (
                  {compressionAnalysis.ratio.toFixed(1)}x)
                </div>
                <div
                  className={`px-2 py-1 rounded-md bg-slate-950/85 border backdrop-blur text-[11px] flex items-center gap-1 ${
                    allLossless
                      ? 'border-emerald-500/40 text-emerald-300'
                      : 'border-rose-500/40 text-rose-300'
                  }`}
                >
                  <ShieldCheck size={12} />
                  {allLossless ? '8-Bit-Roundtrip: 0 Diff' : 'Diff!'}
                </div>
                {physicsStats && (
                  <div className="px-2 py-1 rounded-md bg-slate-950/85 border border-amber-500/40 backdrop-blur text-[11px] text-amber-300">
                    Physik #{physicsStats.tick}: {physicsStats.movedVoxels} bew. ·{' '}
                    {physicsStats.stepMs.toFixed(1)} ms
                    {physicsStats.equilibrium ? ' (Ruhe)' : ''}
                  </div>
                )}
              </div>

              {/* Bottom 3D Interaction, Physics Brushes & Overlay Bar */}
              <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg bg-slate-950/90 border border-slate-800 p-1 backdrop-blur">
                  {(
                    [
                      { id: 'orbit', label: 'Kamera', icon: Mouse },
                      { id: 'add', label: 'Voxel +', icon: Hammer },
                      { id: 'carve', label: 'Abtragen', icon: Eraser },
                      { id: 'crater', label: 'Krater', icon: Flame },
                      { id: 'pour_water', label: 'Wasser', icon: Droplets },
                      { id: 'drop_sand', label: 'Sand', icon: Sparkles },
                    ] as Array<{
                      id: InteractionTool;
                      label: string;
                      icon: React.ComponentType<{ size?: number }>;
                    }>
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = tool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTool(item.id)}
                        className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                          active
                            ? 'bg-cyan-500 text-slate-950 font-semibold'
                            : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <Icon size={12} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="pointer-events-auto flex items-center gap-1 rounded-lg bg-slate-950/90 border border-slate-800 p-1 backdrop-blur">
                  <button
                    type="button"
                    onClick={() => updateConfig('wireframe', !config.wireframe)}
                    className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                      config.wireframe
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    <Grid size={12} />
                    Wireframe
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateConfig('showChunkBounds', !config.showChunkBounds)
                    }
                    className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                      config.showChunkBounds
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    <Box size={12} />
                    Chunks
                  </button>
                  <button
                    type="button"
                    onClick={() => updateConfig('showOctree', !config.showOctree)}
                    className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                      config.showOctree
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    <Layers size={12} />
                    Octree
                  </button>
                </div>
              </div>
            </>
          ) : config.activeTab === 'architect' ? (
            <ArchitectLab
              config={config}
              volume={activeVolume}
              customArchs={customArchs}
              suiteRows={suiteRows}
              onAddCustomArch={handleAddCustomArch}
              onDeleteCustomArch={handleDeleteCustomArch}
              onVisualizeCustomArch={handleVisualizeCustomArch}
            />
          ) : config.activeTab === 'validation' ? (
            <ValidationLab
              config={config}
              baseVolume={effectiveBaseVolume}
              activeVolume={activeVolume}
            />
          ) : (
            <AnalyticsPanel
              mode={config.activeTab}
              config={config}
              volume={activeVolume}
              structure={structureAnalysis}
              compression={compressionAnalysis}
              mesh={meshResult}
              streaming={streamingAnalysis}
              suiteRows={suiteRows}
              snapshots={snapshots}
              onRunSuite={() => setSuiteTick((t) => t + 1)}
              onCaptureSnapshot={handleCaptureSnapshot}
              onDeleteSnapshot={handleDeleteSnapshot}
              onExportJson={handleExportJson}
              onExportCsv={handleExportCsv}
              onExportMarkdown={handleExportMarkdown}
            />
          )}
        </main>

        {/* Engineering Parameters Sidebar */}
        <aside
          className={`${
            config.activeTab === 'viewport' ? 'flex' : 'hidden md:flex'
          } order-2 flex-1 min-h-0 flex-col w-full md:w-80 lg:w-88 md:flex-none md:shrink-0 md:h-full border-t md:border-t-0 md:border-l border-slate-800 bg-slate-950`}
        >
          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">
            {/* Section 1: Scene & Seed */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Sliders size={13} className="text-cyan-400" />
                  3D-Testszene &amp; Volumen
                </h2>
                <div className="flex items-center gap-1">
                  {(editCount > 0 || simVolume !== null) && (
                    <button
                      type="button"
                      onClick={handleResetPhysics}
                      title="Volumen & Physik zurücksetzen"
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-amber-300 flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={10} />
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      handleResetPhysics();
                      updateConfig('seed', Math.floor(Math.random() * 9999) + 1);
                    }}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <RefreshCw size={11} />
                    Seed #{config.seed}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(SCENE_PRESET_META) as ScenePreset[]).map((p) => {
                  const active = config.preset === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        handleResetPhysics();
                        updateConfig('preset', p);
                      }}
                      className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-cyan-500/60 bg-cyan-950/35 text-white'
                          : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {SCENE_PRESET_META[p].label}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Section 2: Volumetric Physics Simulation */}
            <section className="space-y-2 pt-2 border-t border-slate-800/80">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Flame size={13} className="text-amber-400" />
                  Volumetrische 3D-Physik
                </h2>
                {physicsStats && (
                  <span
                    className="text-[10px] text-amber-300"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    {physicsStats.stepMs.toFixed(1)} ms/Tick
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(PHYSICS_MODE_META) as PhysicsMode[]).map((pm) => {
                  const active = config.physicsMode === pm;
                  return (
                    <button
                      key={pm}
                      type="button"
                      onClick={() => updateConfig('physicsMode', pm)}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-amber-500/60 bg-amber-950/30 text-white'
                          : 'border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {PHYSICS_MODE_META[pm].short}
                      </div>
                      <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
                        {PHYSICS_MODE_META[pm].label}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPhysicsRunning((r) => !r)}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    physicsRunning
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-800 hover:bg-slate-700 text-white'
                  }`}
                >
                  {physicsRunning ? <Pause size={13} /> : <Play size={13} />}
                  {physicsRunning ? 'Pause' : 'Simulieren'}
                </button>
                <button
                  type="button"
                  onClick={() => runPhysicsTicks(1)}
                  className="py-1.5 px-2.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-200 cursor-pointer"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  +1
                </button>
                <button
                  type="button"
                  onClick={() => runPhysicsTicks(10)}
                  className="py-1.5 px-2.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-200 cursor-pointer"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  +10
                </button>
              </div>
            </section>

            {/* Section 3: Resolution, World Scale & LOD */}
            <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Cpu size={13} className="text-indigo-400" />
                Auflösung, Weltgröße &amp; LOD
              </h2>

              <div className="space-y-2">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Chunk-Auflösung</span>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                      {config.resolution}³ ({formatNumber(config.resolution ** 3)} Voxel)
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {RESOLUTIONS.map((res: GridResolution) => (
                      <button
                        key={res}
                        type="button"
                        onClick={() => {
                          handleResetPhysics();
                          updateConfig('resolution', res);
                        }}
                        className={`py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer ${
                          config.resolution === res
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
                        }`}
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {res}³
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Weltgröße (Hochrechnung)</span>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                      {formatNumber(config.worldScale * config.worldScale)} Chunks
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {WORLD_SCALES.map((ws: WorldScale) => (
                      <button
                        key={ws}
                        type="button"
                        onClick={() => updateConfig('worldScale', ws)}
                        className={`py-1.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                          config.worldScale === ws
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
                        }`}
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {ws}×{ws}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Detailstufe (LOD)</span>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                      Aktiv: {activeVolume.size}³
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {LOD_LEVELS.map((lod: LodLevel) => (
                      <button
                        key={lod}
                        type="button"
                        onClick={() => updateConfig('lodLevel', lod)}
                        className={`py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                          config.lodLevel === lod
                            ? 'bg-cyan-600 text-white'
                            : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
                        }`}
                      >
                        LOD {lod} {lod === 0 ? '(Voll)' : lod === 1 ? '(1/2)' : '(1/4)'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* Section 4: Data Structure & Bit Depth */}
            <section className="space-y-2 pt-2 border-t border-slate-800/80">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Database size={13} className="text-indigo-400" />
                  Datenstruktur (7) &amp; Bit-Tiefe
                </h2>
                <div className="flex items-center gap-1">
                  {BIT_DEPTHS.map((bd: BitDepth) => (
                    <button
                      key={bd}
                      type="button"
                      onClick={() => updateConfig('bitDepth', bd)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                        config.bitDepth === bd
                          ? 'bg-indigo-500 text-white'
                          : 'bg-slate-900 text-slate-400 border border-slate-800'
                      }`}
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {bd}b
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(DATA_STRUCTURE_META) as DataStructureType[]).map((ds) => {
                  const active = config.dataStructure === ds;
                  return (
                    <button
                      key={ds}
                      type="button"
                      onClick={() => updateConfig('dataStructure', ds)}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-indigo-500/60 bg-indigo-950/35 text-white'
                          : 'border-slate-800/90 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {DATA_STRUCTURE_META[ds].short}
                      </div>
                      <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
                        {DATA_STRUCTURE_META[ds].label}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Section 5: Compression (7 Codecs) */}
            <section className="space-y-2 pt-2 border-t border-slate-800/80">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <HardDrive size={13} className="text-emerald-400" />
                Kompression (7 verlustfreie Codecs)
              </h2>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(COMPRESSION_META) as CompressionType[]).map((c) => {
                  const active = config.compression === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateConfig('compression', c)}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-emerald-500/60 bg-emerald-950/30 text-white'
                          : 'border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {COMPRESSION_META[c].short}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 leading-tight">
                        {COMPRESSION_META[c].label}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Section 6: Surface Reconstruction & Meshing */}
            <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Zap size={13} className="text-amber-400" />
                Oberflächenrekonstruktion &amp; Meshing
              </h2>

              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(MESHING_META) as MeshingType[]).map((m) => {
                  const active = config.meshing === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateConfig('meshing', m)}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-amber-500/60 bg-amber-950/30 text-white'
                          : 'border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {MESHING_META[m].short}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 leading-tight">
                        {MESHING_META[m].label}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                  <span className="flex items-center gap-1">
                    <Eye size={12} />
                    Analyse-Färbung
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(Object.keys(HEATMAP_META) as HeatmapMode[]).map((hm) => (
                    <button
                      key={hm}
                      type="button"
                      onClick={() => updateConfig('heatmapMode', hm)}
                      className={`py-1.5 px-2 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                        config.heatmapMode === hm
                          ? 'bg-slate-700 text-white border border-slate-600'
                          : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
                      }`}
                    >
                      {HEATMAP_META[hm].label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                  <span className="flex items-center gap-1">
                    <Scissors size={12} className="text-cyan-400" />
                    Y-Querschnitt (Innenansicht)
                  </span>
                  <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                    {config.sliceY}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={2}
                  value={config.sliceY}
                  onChange={(e) => updateConfig('sliceY', Number(e.target.value))}
                  className="w-full h-6 accent-cyan-400 cursor-pointer"
                />
              </div>
            </section>

            {/* Section 7: Streaming Pipeline Parameters */}
            <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Network size={13} className="text-cyan-400" />
                Streaming-Verfahren &amp; I/O-Budget
              </h2>

              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(STREAMING_META) as StreamingMode[]).map((sm) => {
                  const active = config.streamingMode === sm;
                  return (
                    <button
                      key={sm}
                      type="button"
                      onClick={() => updateConfig('streamingMode', sm)}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-cyan-500/60 bg-cyan-950/30 text-white'
                          : 'border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {STREAMING_META[sm].short}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                    <span>Sichtweite (Radius)</span>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                      {config.viewRadius} Chunks
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={24}
                    step={1}
                    value={config.viewRadius}
                    onChange={(e) => updateConfig('viewRadius', Number(e.target.value))}
                    className="w-full h-5 accent-cyan-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                    <span>I/O-Bandbreite (Theor. Modell)</span>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                      {config.ioBandwidthMBs} MB/s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={25}
                    max={2000}
                    step={25}
                    value={config.ioBandwidthMBs}
                    onChange={(e) => updateConfig('ioBandwidthMBs', Number(e.target.value))}
                    className="w-full h-5 accent-indigo-400 cursor-pointer"
                  />
                </div>
              </div>
            </section>
          </div>

          {/* Sticky Bottom Benchmark Actions */}
          <div className="shrink-0 p-3 border-t border-slate-800 bg-slate-950 flex items-center gap-2">
            <button
              type="button"
              onClick={handleCaptureSnapshot}
              className="flex-1 py-2 px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              {snapFlash ? <Check size={14} /> : <Plus size={14} />}
              {snapFlash ? 'Erfasst!' : 'Snapshot erfassen'}
            </button>
            <button
              type="button"
              onClick={() => {
                setSuiteTick((t) => t + 1);
                updateConfig('activeTab', 'benchmarks');
              }}
              className="py-2 px-3 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Activity size={14} className="text-amber-400" />
              Suite
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default App;
