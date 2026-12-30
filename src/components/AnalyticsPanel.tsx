import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Cpu,
  Database,
  FileJson,
  FileText,
  HardDrive,
  Layers,
  Network,
  Play,
  Plus,
  Scale,
  ScrollText,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  COMPRESSION_META,
  DATA_STRUCTURE_META,
  MESHING_META,
  PROVENANCE_META,
  SCENE_PRESET_META,
  STREAMING_META,
  WORLD_SCALES,
  formatBytes,
  formatNumber,
} from '../constants';
import type {
  BenchmarkSnapshot,
  CompressionAnalysis,
  MeshResult,
  MetricProvenance,
  StreamingAnalysis,
  StructureAnalysis,
  SuiteComparisonRow,
  VoxelLabConfig,
  VoxelVolume,
} from '../types';

type AnalyticsPanelProps = {
  mode: 'memory' | 'benchmarks';
  config: VoxelLabConfig;
  volume: VoxelVolume;
  structure: StructureAnalysis;
  compression: CompressionAnalysis;
  mesh: MeshResult;
  streaming: StreamingAnalysis;
  suiteRows: SuiteComparisonRow[];
  snapshots: BenchmarkSnapshot[];
  onRunSuite: () => void;
  onCaptureSnapshot: () => void;
  onDeleteSnapshot: (id: string) => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  onExportMarkdown: () => void;
};

function ProvenanceTag({ type }: { type: MetricProvenance }) {
  const meta = PROVENANCE_META[type];
  return (
    <span
      title={meta.label}
      className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold tracking-wide ${meta.colorClass}`}
      style={{ fontFamily: "'JetBrains Mono', monospace" }}
    >
      {meta.badge}
    </span>
  );
}

function ProvenanceLegend() {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800/90 bg-slate-900/60 px-3 py-2 text-[11px] text-slate-300">
      <span className="font-semibold text-slate-400 mr-1">Messwert-Kennzeichnung:</span>
      {(['real', 'calculated', 'theoretical', 'projection'] as MetricProvenance[]).map((p) => (
        <span key={p} className="inline-flex items-center gap-1.5">
          <ProvenanceTag type={p} />
          <span className="text-slate-400">{PROVENANCE_META[p].label}</span>
        </span>
      ))}
    </div>
  );
}

export const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({
  mode,
  config,
  volume,
  structure,
  compression,
  mesh,
  streaming,
  suiteRows,
  snapshots,
  onRunSuite,
  onCaptureSnapshot,
  onDeleteSnapshot,
  onExportJson,
  onExportCsv,
  onExportMarkdown,
}) => {
  const [compareCategory, setCompareCategory] = useState<
    'structure' | 'compression' | 'meshing' | 'streaming'
  >('structure');
  const [compareA, setCompareA] = useState<string>('flat_array');
  const [compareB, setCompareB] = useState<string>('svdag');

  const fillPct = (volume.solidCount / Math.max(1, volume.totalCount)) * 100;
  const worldChunks = config.worldScale * config.worldScale;
  const rawBytes = Math.ceil(volume.totalCount * (config.bitDepth / 8));

  const structureRows = suiteRows.filter((r) => r.category === 'structure');
  const compressionRows = suiteRows.filter((r) => r.category === 'compression');
  const meshingRows = suiteRows.filter((r) => r.category === 'meshing');
  const streamingRows = suiteRows.filter((r) => r.category === 'streaming');

  const activeCompareList =
    compareCategory === 'structure'
      ? structureRows
      : compareCategory === 'compression'
        ? compressionRows
        : compareCategory === 'meshing'
          ? meshingRows
          : streamingRows;

  const rowA =
    activeCompareList.find((r) => r.id === compareA) ?? activeCompareList[0];
  const rowB =
    activeCompareList.find((r) => r.id === compareB) ??
    activeCompareList[activeCompareList.length - 1] ??
    activeCompareList[0];

  const maxStructBytes = Math.max(1, ...structureRows.map((r) => r.bytes));
  const maxCompBytes = Math.max(1, ...compressionRows.map((r) => r.bytes));
  const maxMeshTris = Math.max(1, ...meshingRows.map((r) => r.triangles));

  if (mode === 'memory') {
    return (
      <div className="h-full overflow-y-auto bg-[#070b14] p-4 md:p-6 space-y-5">
        <ProvenanceLegend />

        {/* Top KPI Summary */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3.5">
            <div className="flex items-center justify-between gap-1 text-[11px] uppercase tracking-wider text-slate-400">
              <span>Belegungsdichte</span>
              <ProvenanceTag type="real" />
            </div>
            <div
              className="mt-1.5 text-xl font-bold text-white"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              {fillPct.toFixed(1)}%
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {formatNumber(volume.solidCount)} / {formatNumber(volume.totalCount)} Voxel
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3.5">
            <div className="flex items-center justify-between gap-1 text-[11px] uppercase tracking-wider text-slate-400">
              <span>Struktur-RAM</span>
              <ProvenanceTag type="calculated" />
            </div>
            <div
              className="mt-1.5 text-xl font-bold text-indigo-300"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              {formatBytes(structure.bytes)}
            </div>
            <div className="mt-1 text-xs text-slate-400 flex items-center gap-1.5">
              <span>{DATA_STRUCTURE_META[config.dataStructure].short}</span>
              {structure.losslessVerified && (
                <span className="text-emerald-400 inline-flex items-center gap-0.5">
                  <ShieldCheck size={12} /> 0 Diff
                </span>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3.5">
            <div className="flex items-center justify-between gap-1 text-[11px] uppercase tracking-wider text-slate-400">
              <span>Komprimiert</span>
              <ProvenanceTag type={config.bitDepth === 8 ? 'real' : 'calculated'} />
            </div>
            <div
              className="mt-1.5 text-xl font-bold text-emerald-300"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              {formatBytes(compression.compressedBytes)}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {compression.ratio.toFixed(2)}x · Decode {compression.decodeMs.toFixed(2)} ms
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3.5">
            <div className="flex items-center justify-between gap-1 text-[11px] uppercase tracking-wider text-slate-400">
              <span>Welt ({config.worldScale}×{config.worldScale})</span>
              <ProvenanceTag type="projection" />
            </div>
            <div
              className="mt-1.5 text-xl font-bold text-amber-300"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              {formatBytes(structure.bytes * worldChunks)}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Roh: {formatBytes(rawBytes * worldChunks)}
            </div>
          </div>
        </div>

        {/* Live Data Structure & Compression Comparisons */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3
                className="text-sm font-bold text-white flex items-center gap-2"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <Database size={16} className="text-indigo-400" />
                Datenstrukturen (Round-Trip verifiziert)
              </h3>
              <ProvenanceTag type="calculated" />
            </div>

            <div className="space-y-2">
              {structureRows.map((row) => {
                const isActive = row.id === config.dataStructure;
                const pct = Math.max(4, (row.bytes / maxStructBytes) * 100);
                return (
                  <div
                    key={row.id}
                    className={`rounded-lg p-2.5 border transition-colors ${
                      isActive
                        ? 'border-indigo-500/60 bg-indigo-950/30'
                        : 'border-slate-800/80 bg-slate-950/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                        {row.name}
                        {row.losslessVerified && (
                          <ShieldCheck size={12} className="text-emerald-400" />
                        )}
                      </span>
                      <span
                        className="text-indigo-300 font-semibold"
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {formatBytes(row.bytes)} ({row.ratio.toFixed(2)}x)
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isActive ? 'bg-indigo-400' : 'bg-slate-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>{row.note}</span>
                      <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                        Med {row.timeMs.toFixed(2)} · P95 {row.timing.p95Ms.toFixed(2)} ms [REAL]
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3
                className="text-sm font-bold text-white flex items-center gap-2"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <HardDrive size={16} className="text-emerald-400" />
                Kompression (Echte Bitstream-Kodierung)
              </h3>
              <ProvenanceTag type={config.bitDepth === 8 ? 'real' : 'calculated'} />
            </div>

            <div className="space-y-2">
              {compressionRows.map((row) => {
                const isActive = row.id === config.compression;
                const pct = Math.max(4, (row.bytes / maxCompBytes) * 100);
                return (
                  <div
                    key={row.id}
                    className={`rounded-lg p-2.5 border transition-colors ${
                      isActive
                        ? 'border-emerald-500/60 bg-emerald-950/30'
                        : 'border-slate-800/80 bg-slate-950/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                        {row.name}
                        {row.losslessVerified && (
                          <ShieldCheck size={12} className="text-emerald-400" />
                        )}
                      </span>
                      <span
                        className="text-emerald-300 font-semibold"
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {formatBytes(row.bytes)} ({row.ratio.toFixed(2)}x)
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isActive ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>{row.note}</span>
                      <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                        Enc Med {row.timeMs.toFixed(2)} · P95 {row.timing.p95Ms.toFixed(2)} ms
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Streaming Pipeline Analysis */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Network size={16} className="text-cyan-400" />
              Streaming-Pipeline-Simulation (Sichtweite {config.viewRadius} Chunks · {config.ioBandwidthMBs} MB/s I/O)
            </h3>
            <div className="flex items-center gap-1.5">
              <ProvenanceTag type="projection" />
              <ProvenanceTag type="calculated" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {streamingRows.map((row) => {
              const isActive = row.id === config.streamingMode;
              return (
                <div
                  key={row.id}
                  className={`rounded-lg p-3 border ${
                    isActive
                      ? 'border-cyan-500/60 bg-cyan-950/25'
                      : 'border-slate-800 bg-slate-950/60'
                  }`}
                >
                  <div className="text-xs font-semibold text-white">
                    {row.name}
                    {isActive && (
                      <span className="ml-1.5 text-[10px] text-cyan-400">● Aktiv</span>
                    )}
                  </div>
                  <div
                    className="mt-2 space-y-1 text-[11px]"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    <div className="flex justify-between">
                      <span className="text-slate-400">Residenz-RAM:</span>
                      <span className="text-indigo-300">{formatBytes(row.bytes)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">I/O-Transfer:</span>
                      <span className="text-emerald-300">{formatBytes(row.worldBytes)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Ladezeit (gesch.):</span>
                      <span className="text-amber-300">{row.timeMs.toFixed(1)} ms</span>
                    </div>
                    <div className="text-[10px] text-slate-500 pt-1">{row.note}</div>
                  </div>
                </div>
              );
            })}
          </div>

          <div
            className="text-[11px] text-slate-400 flex flex-wrap gap-4 pt-1"
            style={{ fontFamily: "'JetBrains Mono', monospace" }}
          >
            <span>
              Aktiver Modus ({STREAMING_META[config.streamingMode].short}):{' '}
              {streaming.activeFullChunks} LOD0 / {streaming.lod1Chunks} LOD1 /{' '}
              {streaming.lod2Chunks} LOD2 Chunks
            </span>
            <span>
              Durchsatz-Budget @60FPS: ~{streaming.chunksPerFrameAt60Fps} Chunks/Frame
            </span>
          </div>
        </div>

        {/* World-Scale Projection Matrix */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <BarChart3 size={16} className="text-cyan-400" />
              Skalierbarkeits-Projektion nach Weltgröße
            </h3>
            <ProvenanceTag type="projection" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3">Weltgröße</th>
                  <th className="py-2 px-3">Chunks</th>
                  <th className="py-2 px-3">Flaches Array (Roh)</th>
                  <th className="py-2 px-3">
                    {DATA_STRUCTURE_META[config.dataStructure].short}
                  </th>
                  <th className="py-2 px-3">
                    {COMPRESSION_META[config.compression].short}
                  </th>
                  <th className="py-2 pl-3">
                    GPU-Puffer [BERECHNET] ({MESHING_META[config.meshing].short})
                  </th>
                </tr>
              </thead>
              <tbody
                className="divide-y divide-slate-800/70"
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                {WORLD_SCALES.map((scale) => {
                  const chunks = scale * scale;
                  const isCurrent = scale === config.worldScale;
                  return (
                    <tr
                      key={scale}
                      className={isCurrent ? 'bg-cyan-950/30 text-white' : 'text-slate-300'}
                    >
                      <td className="py-2 pr-3 font-semibold">
                        {scale}×{scale}
                        {isCurrent && (
                          <span className="ml-1.5 text-[10px] text-cyan-400">●</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-400">{formatNumber(chunks)}</td>
                      <td className="py-2 px-3 text-slate-400">
                        {formatBytes(rawBytes * chunks)}
                      </td>
                      <td className="py-2 px-3 text-indigo-300">
                        {formatBytes(structure.bytes * chunks)}
                      </td>
                      <td className="py-2 px-3 text-emerald-300">
                        {formatBytes(compression.compressedBytes * chunks)}
                      </td>
                      <td className="py-2 pl-3 text-amber-300">
                        {formatBytes(mesh.vramBytes * chunks)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // Benchmarks View
  return (
    <div className="h-full overflow-y-auto bg-[#070b14] p-4 md:p-6 space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
        <div>
          <h3
            className="text-base font-bold text-white flex items-center gap-2"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <Activity size={17} className="text-cyan-400" />
            Reproduzierbare Benchmark-Suite (3-Pass Median ± σ)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Alle Verfahren werden mit deterministischem Seed #{config.seed} auf demselben {volume.size}³-Volumen
            gemessen und auf Verlustfreiheit geprüft.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRunSuite}
            className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Play size={14} />
            Suite neu messen
          </button>
          <button
            type="button"
            onClick={onCaptureSnapshot}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus size={14} />
            Snapshot erfassen
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <FileJson size={14} className="text-cyan-400" />
            JSON
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <FileText size={14} className="text-emerald-400" />
            CSV
          </button>
          <button
            type="button"
            onClick={onExportMarkdown}
            className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ScrollText size={14} className="text-amber-400" />
            Bericht (.md)
          </button>
        </div>
      </div>

      <ProvenanceLegend />

      {/* Direct Technology A vs. B Comparison */}
      {rowA && rowB && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Scale size={16} className="text-cyan-400" />
              Direkter Technologievergleich (A vs. B)
            </h4>
            <div className="flex flex-wrap items-center gap-1 bg-slate-950 p-0.5 rounded-lg border border-slate-800">
              {(
                [
                  { id: 'structure', label: 'Datenstrukturen' },
                  { id: 'compression', label: 'Kompression' },
                  { id: 'meshing', label: 'Meshing' },
                  { id: 'streaming', label: 'Streaming' },
                ] as Array<{
                  id: 'structure' | 'compression' | 'meshing' | 'streaming';
                  label: string;
                }>
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCompareCategory(cat.id);
                    const list = suiteRows.filter((r) => r.category === cat.id);
                    if (list[0]) setCompareA(list[0].id);
                    if (list[list.length - 1]) setCompareB(list[list.length - 1].id);
                  }}
                  className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                    compareCategory === cat.id
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
              <div className="text-[10px] uppercase tracking-wider text-cyan-400 font-semibold">
                Technologie A (Referenz)
              </div>
              <select
                value={rowA.id}
                onChange={(e) => setCompareA(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-slate-700 text-xs text-white"
              >
                {activeCompareList.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <div
                className="text-xs space-y-1 text-slate-300"
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                <div className="flex justify-between">
                  <span className="text-slate-500">Speicher:</span>
                  <span>{formatBytes(rowA.bytes)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Laufzeit:</span>
                  <span>{rowA.timeMs.toFixed(2)} ms</span>
                </div>
                {compareCategory === 'meshing' && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Dreiecke:</span>
                    <span>{formatNumber(rowA.triangles)}</span>
                  </div>
                )}
              </div>
            </div>

            <div
              className="rounded-lg border border-indigo-500/40 bg-indigo-950/20 p-3 space-y-1.5 text-center"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              <div className="text-[10px] uppercase tracking-wider text-indigo-300 font-semibold">
                Delta (B gegenüber A)
              </div>
              {(() => {
                const byteDelta = ((rowB.bytes - rowA.bytes) / Math.max(1, rowA.bytes)) * 100;
                const timeDelta = ((rowB.timeMs - rowA.timeMs) / Math.max(0.01, rowA.timeMs)) * 100;
                const triDelta =
                  rowA.triangles > 0
                    ? ((rowB.triangles - rowA.triangles) / Math.max(1, rowA.triangles)) * 100
                    : null;
                return (
                  <div className="space-y-1 text-xs">
                    <div
                      className={`font-bold ${
                        byteDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      Speicher: {byteDelta > 0 ? '+' : ''}
                      {byteDelta.toFixed(1)}% ({(rowA.bytes / Math.max(1, rowB.bytes)).toFixed(2)}x)
                    </div>
                    <div
                      className={`font-semibold ${
                        timeDelta <= 0 ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      Zeit: {timeDelta > 0 ? '+' : ''}
                      {timeDelta.toFixed(1)}%
                    </div>
                    {triDelta !== null && (
                      <div
                        className={`font-semibold ${
                          triDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        Dreiecke: {triDelta > 0 ? '+' : ''}
                        {triDelta.toFixed(1)}%
                      </div>
                    )}
                    <div className="pt-1 flex justify-center gap-1">
                      <ProvenanceTag type={rowB.bytesProvenance} />
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
              <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">
                Technologie B (Kandidat)
              </div>
              <select
                value={rowB.id}
                onChange={(e) => setCompareB(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-slate-700 text-xs text-white"
              >
                {activeCompareList.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <div
                className="text-xs space-y-1 text-slate-300"
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                <div className="flex justify-between">
                  <span className="text-slate-500">Speicher:</span>
                  <span className="text-emerald-300">{formatBytes(rowB.bytes)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Laufzeit:</span>
                  <span>{rowB.timeMs.toFixed(2)} ms</span>
                </div>
                {compareCategory === 'meshing' && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Dreiecke:</span>
                    <span className="text-amber-300">{formatNumber(rowB.triangles)}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Surface Reconstruction & Meshing Comparison */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4
            className="text-sm font-bold text-white flex items-center gap-2"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <Zap size={16} className="text-amber-400" />
            Oberflächenrekonstruktion &amp; Meshing (6 Algorithmen)
          </h4>
          <div className="flex items-center gap-1.5">
            <ProvenanceTag type="real" />
            <ProvenanceTag type="calculated" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {meshingRows.map((row) => {
            const isActive = row.id === config.meshing;
            const pct = Math.max(4, (row.triangles / maxMeshTris) * 100);
            return (
              <div
                key={row.id}
                className={`rounded-lg p-3 border ${
                  isActive
                    ? 'border-amber-500/60 bg-amber-950/20'
                    : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">{row.name}</span>
                  <span
                    className="text-amber-300 font-semibold"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    {formatNumber(row.triangles)} Tris
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      isActive ? 'bg-amber-400' : 'bg-cyan-500/70'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div
                  className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  <span>Puffer [BERECHNET] {formatBytes(row.bytes)}</span>
                  <span>
                    Med {row.timeMs.toFixed(2)} · P95 {row.timing.p95Ms.toFixed(2)} ms
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">{row.note}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Saved Snapshots Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h4
            className="text-sm font-bold text-white flex items-center gap-2"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <Layers size={15} className="text-indigo-400" />
            Gespeicherte Konfigurations-Snapshots ({snapshots.length})
          </h4>
        </div>

        {snapshots.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700/80 bg-slate-950/40 p-6 text-center space-y-2">
            <p className="text-sm text-slate-300">
              Noch keine Mess-Snapshots gespeichert.
            </p>
            <p className="text-xs text-slate-500">
              Klicke auf „Snapshot erfassen“, um die aktuelle Konfiguration mit allen realen
              Messwerten, Schätzungen und Hochrechnungen festzuhalten.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3">Snapshot</th>
                  <th className="py-2 px-2">Konfiguration</th>
                  <th className="py-2 px-2">Struktur [BERECHNET]</th>
                  <th className="py-2 px-2">Komprimiert (8b real / 16–32b berechnet)</th>
                  <th className="py-2 px-2">Welt [HOCHR.]</th>
                  <th className="py-2 px-2">Dreiecke [REAL]</th>
                  <th className="py-2 px-2">Encode/Decode</th>
                  <th className="py-2 px-2">Verlustfrei</th>
                  <th className="py-2 pl-2 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {snapshots.map((snap) => (
                  <tr key={snap.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-white">{snap.label}</div>
                      <div className="text-[10px] text-slate-500">{snap.timestamp}</div>
                    </td>
                    <td className="py-2.5 px-2 text-slate-300">
                      <div>
                        {SCENE_PRESET_META[snap.preset].label} · {snap.resolution}³ · LOD{' '}
                        {snap.lodLevel}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {snap.dataStructure} / {COMPRESSION_META[snap.compression].short} /{' '}
                        {MESHING_META[snap.meshing].short}
                      </div>
                    </td>
                    <td
                      className="py-2.5 px-2 text-indigo-300"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {formatBytes(snap.structureBytes)}
                    </td>
                    <td
                      className="py-2.5 px-2 text-emerald-300"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {formatBytes(snap.compressedBytes)} ({snap.compressionRatio.toFixed(1)}x) <ProvenanceTag type={snap.bitDepth === 8 ? 'real' : 'calculated'} />
                    </td>
                    <td
                      className="py-2.5 px-2 text-slate-300"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {formatBytes(snap.worldProjectedBytes)}
                    </td>
                    <td
                      className="py-2.5 px-2 text-amber-300"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {formatNumber(snap.triangles)}
                    </td>
                    <td
                      className="py-2.5 px-2 text-cyan-300"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {snap.compressionMs.toFixed(2)} / {snap.decodeMs.toFixed(2)} ms
                    </td>
                    <td
                      className="py-2.5 px-2 text-emerald-400"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {snap.losslessVerified ? 'OK' : 'DIFF'}
                    </td>
                    <td className="py-2.5 pl-2 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteSnapshot(snap.id)}
                        aria-label="Snapshot löschen"
                        className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
