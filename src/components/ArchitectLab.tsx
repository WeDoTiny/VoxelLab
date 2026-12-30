import React, { useEffect, useMemo, useRef, useState } from 'react';
import { browserHost } from '../services/browserHost';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  Cpu,
  Database,
  Download,
  Eye,
  Layers,
  Play,
  Plus,
  Rocket,
  ShieldCheck,
  Square,
  TestTube,
  Trash2,
  Wrench,
  Zap,
} from 'lucide-react';
import { HolisticEngineLab } from './HolisticEngineLab';
import {
  COMPRESSION_META,
  CUSTOM_LAYOUT_META,
  CUSTOM_PREFILTER_META,
  CUSTOM_QUALITY_META,
  MESHING_META,
  PROVENANCE_META,
  SCENE_PRESET_META,
  formatBytes,
  formatNumber,
} from '../constants';
import { evaluateCustomArchitecture } from '../services/voxelEngine';
import {
  FAILED_EXPERIMENTS_LOG,
  REFERENCE_LIMITS,
  computeSpatialEntropyAnalysis,
  runAsyncLargeScalingExperiment,
  runExperimentalLabSuiteAsync,
  type ExperimentalSuiteReport,
  type LargeScalingPoint,
} from '../services/voxelExperiments';
import { encodeUtf8Base64 } from '../services/voxelUtils';
import type {
  CompressionType,
  CustomArchitectureSpec,
  CustomLayoutKind,
  CustomPreFilter,
  CustomQualityMode,
  LodLevel,
  MeshingType,
  SuiteComparisonRow,
  VoxelLabConfig,
  VoxelVolume,
} from '../types';

type ArchitectLabProps = {
  config: VoxelLabConfig;
  volume: VoxelVolume;
  customArchs: CustomArchitectureSpec[];
  suiteRows: SuiteComparisonRow[];
  onAddCustomArch: (spec: CustomArchitectureSpec) => void;
  onDeleteCustomArch: (id: string) => void;
  onVisualizeCustomArch: (spec: CustomArchitectureSpec) => void;
};

type ArchitectSubView = 'research' | 'holistic' | 'builder' | 'journal';

const DRAFT_DEFAULT: Omit<CustomArchitectureSpec, 'id'> = {
  name: 'Eigene Voxel-Architektur',
  layout: 'brick_pool',
  blockSize: 4,
  bitDepth: 8,
  pointerBytes: 4,
  deduplicate: false,
  preFilter: 'none',
  qualityMode: 'lossless',
  compression: 'palette',
  meshing: 'greedy',
};

export const ArchitectLab: React.FC<ArchitectLabProps> = ({
  config,
  volume,
  customArchs,
  suiteRows,
  onAddCustomArch,
  onDeleteCustomArch,
  onVisualizeCustomArch,
}) => {
  const [subView, setSubView] = useState<ArchitectSubView>('research');
  const [draft, setDraft] = useState<Omit<CustomArchitectureSpec, 'id'>>(DRAFT_DEFAULT);

  // Experimental R&D Suite State (Interruptible Async)
  const [expRunning, setExpRunning] = useState(false);
  const [expProgress, setExpProgress] = useState(0);
  const [expStatus, setExpStatus] = useState('');
  const [expReport, setExpReport] = useState<ExperimentalSuiteReport | null>(null);
  const [expError, setExpError] = useState<string | null>(null);
  const expAbortRef = useRef<AbortController | null>(null);

  // Large-Volume Interruptible Scaling State
  const [maxScaleRes, setMaxScaleRes] = useState<48 | 64 | 80>(64);
  const [scaleRunning, setScaleRunning] = useState(false);
  const [scaleProgress, setScaleProgress] = useState(0);
  const [scaleStatus, setScaleStatus] = useState('');
  const [scalePoints, setScalePoints] = useState<LargeScalingPoint[]>([]);
  const [scaleGuard, setScaleGuard] = useState<string | null>(null);
  const scaleAbortRef = useRef<AbortController | null>(null);

  // Export feedback
  const [exportNote, setExportNote] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      expAbortRef.current?.abort();
      scaleAbortRef.current?.abort();
    };
  }, []);

  // Live Spatial Conditional Entropy (H0, H1 Scanline, H1 Morton 3D)
  const liveEntropy = useMemo(() => computeSpatialEntropyAnalysis(volume), [volume]);

  const liveDraftEval = useMemo(
    () =>
      evaluateCustomArchitecture(
        volume,
        { ...draft, id: 'draft_preview' },
        config.worldScale,
        config.lodLevel as LodLevel,
      ),
    [volume, draft, config.worldScale, config.lodLevel],
  );

  const savedEvaluations = useMemo(
    () =>
      customArchs.map((spec) =>
        evaluateCustomArchitecture(
          volume,
          spec,
          config.worldScale,
          config.lodLevel as LodLevel,
        ),
      ),
    [customArchs, volume, config.worldScale, config.lodLevel],
  );

  const baselineStructures = useMemo(
    () => suiteRows.filter((r) => r.category === 'structure'),
    [suiteRows],
  );

  const handleCreate = () => {
    const cleanName = draft.name.trim() || `Architektur #${customArchs.length + 1}`;
    onAddCustomArch({
      ...draft,
      name: cleanName,
      id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    });
  };

  const handleStartExperimentalSuite = async () => {
    expAbortRef.current?.abort();
    const ctrl = new AbortController();
    expAbortRef.current = ctrl;
    setExpRunning(true);
    setExpError(null);
    setExpProgress(0);
    setExpStatus('Initialisiere experimentelle Prototyp-Suite…');

    try {
      const report = await runExperimentalLabSuiteAsync(
        volume,
        config.preset,
        config.seed,
        config.physicsMode,
        ctrl.signal,
        (pct, label) => {
          setExpProgress(pct);
          setExpStatus(label);
        },
      );
      setExpReport(report);
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setExpError(err instanceof Error ? err.message : 'Experiment fehlgeschlagen.');
      } else {
        setExpStatus('Experiment durch Benutzer abgebrochen.');
      }
    } finally {
      setExpRunning(false);
    }
  };

  const handleAbortExperimentalSuite = () => {
    expAbortRef.current?.abort();
    setExpRunning(false);
    setExpStatus('Abgebrochen.');
  };

  const handleStartLargeScaling = async () => {
    scaleAbortRef.current?.abort();
    const ctrl = new AbortController();
    scaleAbortRef.current = ctrl;
    setScaleRunning(true);
    setScalePoints([]);
    setScaleGuard(null);
    setScaleProgress(0);
    setScaleStatus(`Starte asynchronen Skalierungslauf bis ${maxScaleRes}³…`);

    try {
      const res = await runAsyncLargeScalingExperiment(
        config.preset,
        config.seed,
        maxScaleRes,
        ctrl.signal,
        (pt, pct, label) => {
          setScalePoints((prev) => [...prev, pt]);
          setScaleProgress(pct);
          setScaleStatus(label);
        },
      );
      setScaleGuard(res.guardedReason);
    } finally {
      setScaleRunning(false);
    }
  };

  const handleAbortLargeScaling = () => {
    scaleAbortRef.current?.abort();
    setScaleRunning(false);
    setScaleStatus('Skalierungslauf abgebrochen.');
  };

  const handleExportReport = async (format: 'json' | 'md') => {
    if (!expReport) return;
    setExportNote(null);
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      if (format === 'json') {
        const payload = JSON.stringify(
          {
            tool: 'VoxelLab Architektur-Labor',
            exportedAt: new Date().toISOString(),
            report: expReport,
            largeScaling: scalePoints,
            referenceLimits: REFERENCE_LIMITS,
            failedExperiments: FAILED_EXPERIMENTS_LOG,
          },
          null,
          2,
        );
        await browserHost.download({
          base64: encodeUtf8Base64(payload),
          mimeType: 'application/json',
          filename: `voxellab_forschung_${stamp}.json`,
        });
        setExportNote('JSON-Forschungsbericht exportiert.');
      } else {
        const lines: string[] = [
          `# VoxelLab Forschungsbericht (${expReport.timestamp})`,
          '',
          `- **Szene:** ${SCENE_PRESET_META[expReport.preset].label} · ${expReport.resolution}³ · Seed #${expReport.seed}`,
          `- **Entropie [THEORETISCH]:** H₀ = ${expReport.entropy.h0BitsPerVoxel.toFixed(3)} b/Vox (${formatBytes(expReport.entropy.h0MinBytes)}) | H₁ Scanline = ${expReport.entropy.h1ScanlineBitsPerVoxel.toFixed(3)} b/Vox | H₁ Morton 3D = ${expReport.entropy.h1MortonBitsPerVoxel.toFixed(3)} b/Vox (${expReport.entropy.spatialRedundancyPct.toFixed(1)}% räumliche Redundanz)`,
          '',
          '## Experimentelle Prototypen (8-Bit, 0-Diff-Verifiziert)',
          '',
          '| Prototyp | Gesamt [REAL] | Faktor | Bits/Vox | Aufbau | Lookup Med/P95 | Lokal-Mut. | Bulk-Mut. | Parallel-Last | Integrität |',
          '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
          ...expReport.prototypes.map(
            (p) =>
              `| ${p.shortName} | ${formatBytes(p.totalBytes)} | ${p.ratio.toFixed(2)}x | ${p.bitsPerVoxel.toFixed(2)} | ${p.buildMs.toFixed(2)} ms | ${p.lookupTiming.medianMs.toFixed(2)} / ${p.lookupTiming.p95Ms.toFixed(2)} ms | ${p.localMutationMs.toFixed(2)} ms | ${p.bulkMutationMs.toFixed(2)} ms | ${p.concurrentMs.toFixed(2)} ms | ${p.losslessRoundTrip && p.lookupVerified && p.mutationVerified ? 'OK (0 Diff)' : 'ERR'} |`,
          ),
          '',
          '## Dokumentierte Negativergebnisse',
          '',
          ...FAILED_EXPERIMENTS_LOG.map(
            (f) => `- **${f.title}** (${f.outcome}): ${f.measuredCause} → *Erkenntnis:* ${f.lessonLearned}`,
          ),
        ];
        await browserHost.download({
          base64: encodeUtf8Base64(lines.join('\n')),
          mimeType: 'text/markdown',
          filename: `voxellab_forschung_${stamp}.md`,
        });
        setExportNote('Markdown-Bericht exportiert.');
      }
    } catch {
      setExportNote('Export fehlgeschlagen.');
    }
  };

  const maxCompareBytes = Math.max(
    1,
    ...savedEvaluations.map((e) => e.structureBytes),
    ...baselineStructures.map((b) => b.bytes),
  );

  return (
    <div className="h-full overflow-y-auto bg-[#070b14] p-4 md:p-6 space-y-5">
      {/* Header & Sub-View Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div>
          <h3
            className="text-base font-bold text-white flex items-center gap-2"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <TestTube size={17} className="text-cyan-400" />
            Architektur-Labor: Experimentelle Voxel-Forschung
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Funktionsfähige Prototypen, konditionale 3D-Entropie, asynchrone Großvolumen-Tests und
            offene Vergleichbarkeit gegen alle Referenzverfahren.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setSubView('research')}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                subView === 'research'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TestTube size={13} />
              Forschung &amp; Prototypen
            </button>
            <button
              type="button"
              onClick={() => setSubView('holistic')}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                subView === 'holistic'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Rocket size={13} />
              Holistic Engine Lab
            </button>
            <button
              type="button"
              onClick={() => setSubView('builder')}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                subView === 'builder'
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Wrench size={13} />
              Architektur-Baukasten
            </button>
            <button
              type="button"
              onClick={() => setSubView('journal')}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                subView === 'journal'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen size={13} />
              Forschungslogbuch
            </button>
          </div>

          <div
            className="px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-900/90 text-[11px] text-cyan-300"
            style={{ fontFamily: "'JetBrains Mono', monospace" }}
          >
            {SCENE_PRESET_META[config.preset].label} · {volume.size}³ · Seed #{config.seed}
          </div>
        </div>
      </div>

      {/* =================================================================== */}
      {/* SUB-VIEW: HOLISTIC ENGINE LAB                                       */}
      {/* =================================================================== */}
      {subView === 'holistic' && <HolisticEngineLab config={config} volume={volume} />}

      {/* =================================================================== */}
      {/* SUB-VIEW 1: FORSCHUNG & PROTOTYPEN                                  */}
      {/* =================================================================== */}
      {subView === 'research' && (
        <div className="space-y-5">
          {/* Spatial Conditional Entropy Bar (H0, H1 Scanline, H1 Morton 3D) */}
          <div className="rounded-xl border border-purple-500/30 bg-purple-950/15 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity size={15} className="text-purple-400" />
                <h4
                  className="text-sm font-bold text-white"
                  style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  Räumliche Entropieanalyse (H₀ vs. bedingte Entropie H₁)
                </h4>
              </div>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${PROVENANCE_META.theoretical.colorClass}`}
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                {PROVENANCE_META.theoretical.badge}
              </span>
            </div>

            <div
              className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400">H₀ Marginal (0. Ordnung)</div>
                <div className="text-base font-bold text-purple-300 mt-0.5">
                  {liveEntropy.h0BitsPerVoxel.toFixed(3)} b/Vox
                </div>
                <div className="text-[10px] text-slate-500">
                  Min: {formatBytes(liveEntropy.h0MinBytes)} ({liveEntropy.uniqueSymbols} Symbole)
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400">H₁ Scanline (X→Z→Y)</div>
                <div className="text-base font-bold text-indigo-300 mt-0.5">
                  {liveEntropy.h1ScanlineBitsPerVoxel.toFixed(3)} b/Vox
                </div>
                <div className="text-[10px] text-slate-500">
                  Min: {formatBytes(liveEntropy.h1ScanlineMinBytes)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400">H₁ Morton 3D (Z-Order)</div>
                <div className="text-base font-bold text-cyan-300 mt-0.5">
                  {liveEntropy.h1MortonBitsPerVoxel.toFixed(3)} b/Vox
                </div>
                <div className="text-[10px] text-slate-500">
                  Min: {formatBytes(liveEntropy.h1MortonMinBytes)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="text-[10px] text-slate-400">Räumliche Redundanz (H₀→H₁)</div>
                <div className="text-base font-bold text-emerald-300 mt-0.5">
                  {liveEntropy.spatialRedundancyPct.toFixed(1)} %
                </div>
                <div className="text-[10px] text-slate-500">
                  Rohdaten: {formatBytes(liveEntropy.totalVoxels)}
                </div>
              </div>
            </div>
          </div>

          {/* Async Experiment Control Panel */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4
                  className="text-sm font-bold text-white flex items-center gap-2"
                  style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  <Zap size={15} className="text-cyan-400" />
                  Experimentelle Prototyp-Suite (4 Prototypen vs. 9 Referenzen)
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Testet AHBC, DACB, CADP und PCRB unter identischen 8-Bit-Bedingungen: Aufbau,
                  4.000 komprimierte Direktzugriffe (P50/P95/P99), lokale Krater- &amp; 600-Voxel-Bulk-Mutationen,
                  parallele Physik+Mesh-Last und 0-Diff-Round-Trip-Integrität.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!expRunning ? (
                  <button
                    type="button"
                    onClick={handleStartExperimentalSuite}
                    className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Play size={13} />
                    Experiment-Suite starten
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleAbortExperimentalSuite}
                    className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Square size={12} />
                    Abbrechen
                  </button>
                )}

                {expReport && !expRunning && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleExportReport('json')}
                      className="px-2.5 py-2 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Download size={12} className="text-cyan-400" />
                      JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportReport('md')}
                      className="px-2.5 py-2 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Download size={12} className="text-indigo-400" />
                      Markdown
                    </button>
                  </>
                )}
              </div>
            </div>

            {(expRunning || expStatus) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>{expStatus}</span>
                  <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{expProgress}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-cyan-400 transition-all duration-200"
                    style={{ width: `${expProgress}%` }}
                  />
                </div>
              </div>
            )}

            {expError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
                {expError}
              </div>
            )}
            {exportNote && (
              <div className="text-[11px] text-emerald-300">{exportNote}</div>
            )}
          </div>

          {/* 4 Detailed Prototype Cards */}
          {expReport && (
            <>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {expReport.prototypes.map((p) => {
                  const allOk = p.losslessRoundTrip && p.lookupVerified && p.mutationVerified;
                  return (
                    <div
                      key={p.id}
                      className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-white">{p.name}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{p.internalNote}</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              p.suitability === 'hoch'
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                : p.suitability === 'mittel'
                                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                            }`}
                          >
                            Dynamik: {p.suitability}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border flex items-center gap-1 ${
                              allOk
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                            }`}
                          >
                            <ShieldCheck size={11} />
                            {allOk ? '0-Diff OK' : `ERR (${p.mismatchedVoxels})`}
                          </span>
                        </div>
                      </div>

                      <div
                        className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]"
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                          <span className="text-[10px] text-slate-400 block">Gesamt [REAL]</span>
                          <span className="text-sm font-bold text-cyan-300">
                            {formatBytes(p.totalBytes)}
                          </span>
                          <span className="text-[10px] text-slate-500 block">
                            {p.ratio.toFixed(2)}× · {p.bitsPerVoxel.toFixed(2)} b/V
                          </span>
                        </div>

                        <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                          <span className="text-[10px] text-slate-400 block">Payload / Meta</span>
                          <span className="text-xs font-semibold text-indigo-300">
                            {formatBytes(p.payloadBytes)}
                          </span>
                          <span className="text-[10px] text-slate-500 block">
                            + {formatBytes(p.metadataBytes)} Meta
                          </span>
                        </div>

                        <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                          <span className="text-[10px] text-slate-400 block">
                            Lookup (4k, P50/P95)
                          </span>
                          <span className="text-xs font-semibold text-emerald-300">
                            {p.lookupTiming.medianMs.toFixed(2)} / {p.lookupTiming.p95Ms.toFixed(2)} ms
                          </span>
                          <span className="text-[10px] text-slate-500 block">
                            {p.lookupDirectMode}
                          </span>
                        </div>

                        <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                          <span className="text-[10px] text-slate-400 block">
                            Mut. Lokal / Bulk
                          </span>
                          <span className="text-xs font-semibold text-amber-300">
                            {p.localMutationMs.toFixed(2)} / {p.bulkMutationMs.toFixed(2)} ms
                          </span>
                          <span className="text-[10px] text-slate-500 block">
                            Parallel: {p.concurrentMs.toFixed(1)} ms
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] pt-1">
                        <div className="rounded-lg bg-emerald-950/15 border border-emerald-500/20 p-2.5 space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                            Messbare Stärken
                          </div>
                          <ul className="list-disc pl-3.5 text-slate-300 space-y-0.5">
                            {p.strengths.map((sItem) => (
                              <li key={sItem}>{sItem}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="rounded-lg bg-amber-950/15 border border-amber-500/20 p-2.5 space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                            Grenzen &amp; Nachteile
                          </div>
                          <ul className="list-disc pl-3.5 text-slate-300 space-y-0.5">
                            {p.weaknesses.map((wItem) => (
                              <li key={wItem}>{wItem}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Unified Comparison Table vs. 9 References */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4
                    className="text-sm font-bold text-white flex items-center gap-2"
                    style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                  >
                    <Layers size={15} className="text-cyan-400" />
                    Objektiver Gesamtvergleich: 4 Experimentelle Prototypen vs. 9 Referenzen (8-Bit)
                  </h4>
                  <span
                    className="text-[11px] text-slate-400"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    Suite-Laufzeit: {expReport.totalDurationMs.toFixed(0)} ms · Sortiert nach Speicher
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                        <th className="py-2 pr-3">Verfahren</th>
                        <th className="py-2 px-2">Kategorie</th>
                        <th className="py-2 px-2">Speicher</th>
                        <th className="py-2 px-2">Typ</th>
                        <th className="py-2 px-2">Bits/Vox</th>
                        <th className="py-2 px-2">Faktor</th>
                        <th className="py-2 px-2">Direktzugriff</th>
                        <th className="py-2 px-2">Mutierbarkeit</th>
                        <th className="py-2 pl-2">Aufbau [REAL]</th>
                      </tr>
                    </thead>
                    <tbody
                      className="divide-y divide-slate-800/70"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {expReport.comparisonTable.map((row) => (
                        <tr
                          key={row.id}
                          className={
                            row.kind === 'Experimentell'
                              ? 'bg-cyan-950/25 text-white'
                              : 'text-slate-300 hover:bg-slate-800/30'
                          }
                        >
                          <td className="py-2 pr-3 font-semibold">{row.name}</td>
                          <td className="py-2 px-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] ${
                                row.kind === 'Experimentell'
                                  ? 'bg-cyan-500/20 text-cyan-200'
                                  : row.kind === 'Referenz-Codec'
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {row.kind}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-indigo-300">
                            {formatBytes(row.totalBytes)}
                          </td>
                          <td className="py-2 px-2">
                            <span
                              className={`px-1 py-0.5 rounded border text-[9px] ${PROVENANCE_META[row.provenance].colorClass}`}
                            >
                              {PROVENANCE_META[row.provenance].badge}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-purple-300">
                            {row.bitsPerVoxel.toFixed(2)}
                          </td>
                          <td className="py-2 px-2 text-emerald-300">{row.ratio.toFixed(2)}×</td>
                          <td className="py-2 px-2 text-slate-300">{row.directAccess}</td>
                          <td className="py-2 px-2 text-slate-400">{row.mutable}</td>
                          <td className="py-2 pl-2 text-amber-300">
                            {row.buildOrEncodeMs.toFixed(2)} ms
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Interruptible Large-Volume Scaling Experiment (16³ → 48³ / 64³ / 80³) */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4
                  className="text-sm font-bold text-white flex items-center gap-2"
                  style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  <Cpu size={15} className="text-indigo-400" />
                  Asynchrone Großvolumen-Skalierung (16³ → {maxScaleRes}³, unterbrechbar)
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Skaliert AHBC, DACB und CADP kooperativ ohne UI-Blockade (1.200 ms Ressourcen-Schutz
                  pro Schritt) inkl. vollständiger 0-Diff-Round-Trip-Prüfung.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
                  {([48, 64, 80] as Array<48 | 64 | 80>).map((r) => (
                    <button
                      key={r}
                      type="button"
                      disabled={scaleRunning}
                      onClick={() => setMaxScaleRes(r)}
                      className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                        maxScaleRes === r
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      bis {r}³
                    </button>
                  ))}
                </div>

                {!scaleRunning ? (
                  <button
                    type="button"
                    onClick={handleStartLargeScaling}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play size={12} />
                    Skalierung starten
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleAbortLargeScaling}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Square size={11} />
                    Stopp
                  </button>
                )}
              </div>
            </div>

            {(scaleRunning || scaleStatus) && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>{scaleStatus}</span>
                  <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{scaleProgress}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-indigo-400 transition-all duration-200"
                    style={{ width: `${scaleProgress}%` }}
                  />
                </div>
              </div>
            )}

            {scaleGuard && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 px-3 py-2 text-xs text-amber-200">
                {scaleGuard}
              </div>
            )}

            {scalePoints.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-1.5 pr-2">Volumen</th>
                      <th className="py-1.5 px-2">Rohdaten</th>
                      <th className="py-1.5 px-2">AHBC [REAL]</th>
                      <th className="py-1.5 px-2">DACB [REAL]</th>
                      <th className="py-1.5 px-2">CADP [REAL]</th>
                      <th className="py-1.5 px-2">Aufbau (A/D/C)</th>
                      <th className="py-1.5 pl-2">0-Diff</th>
                    </tr>
                  </thead>
                  <tbody
                    className="divide-y divide-slate-800/70"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    {scalePoints.map((pt) => (
                      <tr key={pt.resolution} className="text-slate-200">
                        <td className="py-1.5 pr-2 font-bold text-white">
                          {pt.resolution}³ ({formatNumber(pt.totalVoxels)})
                        </td>
                        <td className="py-1.5 px-2 text-slate-400">{formatBytes(pt.rawBytes)}</td>
                        <td className="py-1.5 px-2 text-cyan-300">
                          {formatBytes(pt.ahbcBytes)} ({(pt.rawBytes / Math.max(1, pt.ahbcBytes)).toFixed(1)}×)
                        </td>
                        <td className="py-1.5 px-2 text-emerald-300">
                          {formatBytes(pt.dacbBytes)} ({(pt.rawBytes / Math.max(1, pt.dacbBytes)).toFixed(1)}×)
                        </td>
                        <td className="py-1.5 px-2 text-indigo-300">
                          {formatBytes(pt.cadpBytes)} ({(pt.rawBytes / Math.max(1, pt.cadpBytes)).toFixed(1)}×)
                        </td>
                        <td className="py-1.5 px-2 text-amber-300">
                          {pt.ahbcBuildMs.toFixed(1)} / {pt.dacbBuildMs.toFixed(1)} /{' '}
                          {pt.cadpBuildMs.toFixed(1)} ms
                        </td>
                        <td className="py-1.5 pl-2">
                          <span className={pt.allLossless ? 'text-emerald-400' : 'text-rose-400'}>
                            {pt.allLossless ? 'OK' : 'ERR'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 2: ARCHITEKTUR-BAUKASTEN (100% PRESERVED)                  */}
      {/* =================================================================== */}
      {subView === 'builder' && (
        <div className="space-y-6">
          {/* Builder + Live Preview Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Composer Form */}
            <div className="xl:col-span-7 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h4
                  className="text-sm font-bold text-white flex items-center gap-2"
                  style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  <Database size={15} className="text-indigo-400" />
                  Architektur-Baukasten
                </h4>
                <span className="text-[11px] text-slate-400">
                  Echtzeit-Round-Trip-Prüfung aktiv
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Architektur-Bezeichnung
                  </label>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                    maxLength={42}
                    placeholder="z. B. Kompakt-Brickmap 4³ + LZ77"
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Raumaufteilung (Spatial Layout)
                  </label>
                  <select
                    value={draft.layout}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        layout: e.target.value as CustomLayoutKind,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    {(Object.keys(CUSTOM_LAYOUT_META) as CustomLayoutKind[]).map((k) => (
                      <option key={k} value={k}>
                        {CUSTOM_LAYOUT_META[k].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Block-/Brick-Größe
                  </label>
                  <div className="grid grid-cols-4 gap-1">
                    {([2, 4, 8, 16] as Array<2 | 4 | 8 | 16>).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, blockSize: b }))}
                        className={`py-1.5 rounded text-xs font-semibold cursor-pointer ${
                          draft.blockSize === b
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-950 text-slate-400 border border-slate-800'
                        }`}
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {b}³
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Bit-Tiefe pro Voxel
                  </label>
                  <div className="grid grid-cols-4 gap-1">
                    {([4, 8, 16, 32] as Array<4 | 8 | 16 | 32>).map((bd) => (
                      <button
                        key={bd}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, bitDepth: bd }))}
                        className={`py-1.5 rounded text-xs font-semibold cursor-pointer ${
                          draft.bitDepth === bd
                            ? 'bg-cyan-600 text-white'
                            : 'bg-slate-950 text-slate-400 border border-slate-800'
                        }`}
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {bd}b
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Zeiger- / Header-Breite
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {([2, 4, 8] as Array<2 | 4 | 8>).map((pb) => (
                      <button
                        key={pb}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, pointerBytes: pb }))}
                        className={`py-1.5 rounded text-xs font-semibold cursor-pointer ${
                          draft.pointerBytes === pb
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-950 text-slate-400 border border-slate-800'
                        }`}
                        style={{ fontFamily: "'JetBrains Mono', monospace" }}
                      >
                        {pb} B
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Integrierte Kompression
                  </label>
                  <select
                    value={draft.compression}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        compression: e.target.value as CompressionType,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    {(Object.keys(COMPRESSION_META) as CompressionType[]).map((c) => (
                      <option key={c} value={c}>
                        {COMPRESSION_META[c].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Oberflächen-Rekonstruktion
                  </label>
                  <select
                    value={draft.meshing}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        meshing: e.target.value as MeshingType,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    {(Object.keys(MESHING_META) as MeshingType[]).map((m) => (
                      <option key={m} value={m}>
                        {MESHING_META[m].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Experimenteller Vorfilter
                  </label>
                  <select
                    value={draft.preFilter}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        preFilter: e.target.value as CustomPreFilter,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    {(Object.keys(CUSTOM_PREFILTER_META) as CustomPreFilter[]).map((pf) => (
                      <option key={pf} value={pf}>
                        {CUSTOM_PREFILTER_META[pf].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Qualitäts- / Quantisierungsmodus
                  </label>
                  <select
                    value={draft.qualityMode}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        qualityMode: e.target.value as CustomQualityMode,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    {(Object.keys(CUSTOM_QUALITY_META) as CustomQualityMode[]).map((qm) => (
                      <option key={qm} value={qm}>
                        {CUSTOM_QUALITY_META[qm].label}
                      </option>
                    ))}
                  </select>
                </div>

                {draft.layout === 'octree' && (
                  <div className="sm:col-span-2 flex items-center justify-between px-3 py-2 rounded-lg bg-slate-950/80 border border-slate-800">
                    <div>
                      <div className="text-xs font-medium text-white">
                        Teilbaum-Deduplizierung (DAG-Hashing)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Ersetzt identische Octree-Teilbäume durch gemeinsame Referenzen
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, deduplicate: !prev.deduplicate }))
                      }
                      className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                        draft.deduplicate
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {draft.deduplicate ? 'Aktiv' : 'Aus'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCreate}
                  className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus size={14} />
                  Architektur speichern &amp; vergleichen
                </button>
                <button
                  type="button"
                  onClick={() => onVisualizeCustomArch({ ...draft, id: 'draft_live' })}
                  className="px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Eye size={14} className="text-cyan-400" />
                  Entwurf in 3D visualisieren
                </button>
              </div>
            </div>

            {/* Live Draft Measurement Card */}
            <div className="xl:col-span-5 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4
                  className="text-sm font-bold text-white flex items-center gap-2"
                  style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  <Cpu size={15} className="text-emerald-400" />
                  Live-Auswertung des Entwurfs
                </h4>
                <span
                  className={`px-2 py-0.5 rounded border text-[10px] font-semibold flex items-center gap-1 ${
                    liveDraftEval.losslessVerified
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  }`}
                >
                  <ShieldCheck size={12} />
                  {liveDraftEval.losslessVerified
                    ? '100% Verlustfrei'
                    : `${liveDraftEval.exactMatchPct.toFixed(1)}% Treue (${liveDraftEval.mismatchedVoxels} quant.)`}
                </span>
              </div>

              <div
                className="grid grid-cols-2 gap-2.5 text-xs"
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Struktur-RAM</span>
                    <span className={`px-1 rounded border ${PROVENANCE_META.calculated.colorClass}`}>
                      {PROVENANCE_META.calculated.badge}
                    </span>
                  </div>
                  <div className="mt-1 text-base font-bold text-indigo-300">
                    {formatBytes(liveDraftEval.structureBytes)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {formatNumber(liveDraftEval.activeBlocks)} aktive Blöcke
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Komprimiert</span>
                    <span className={`px-1 rounded border ${PROVENANCE_META[draft.bitDepth === 8 ? 'real' : 'calculated'].colorClass}`}>
                      {PROVENANCE_META[draft.bitDepth === 8 ? 'real' : 'calculated'].badge}
                    </span>
                  </div>
                  <div className="mt-1 text-base font-bold text-emerald-300">
                    {formatBytes(liveDraftEval.compressedBytes)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Faktor {liveDraftEval.ratio.toFixed(2)}x
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Dreiecke</span>
                    <span className={`px-1 rounded border ${PROVENANCE_META.real.colorClass}`}>
                      {PROVENANCE_META.real.badge}
                    </span>
                  </div>
                  <div className="mt-1 text-base font-bold text-amber-300">
                    {formatNumber(liveDraftEval.triangles)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    GPU-Puffer ~{formatBytes(liveDraftEval.vramBytes)}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Welt ({config.worldScale}×{config.worldScale})</span>
                    <span className={`px-1 rounded border ${PROVENANCE_META.projection.colorClass}`}>
                      {PROVENANCE_META.projection.badge}
                    </span>
                  </div>
                  <div className="mt-1 text-base font-bold text-cyan-300">
                    {formatBytes(liveDraftEval.worldBytes)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    CPU: {liveDraftEval.totalTimeMs.toFixed(2)} ms
                  </div>
                </div>
              </div>

              <div
                className="p-2.5 rounded-lg bg-slate-950/50 border border-slate-800/80 text-[11px] text-slate-400 flex flex-wrap justify-between gap-2"
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                <span>Encode: {liveDraftEval.encodeMs.toFixed(2)} ms</span>
                <span>Decode: {liveDraftEval.decodeMs.toFixed(2)} ms</span>
                <span>Meshing: {liveDraftEval.meshingMs.toFixed(2)} ms</span>
              </div>
            </div>
          </div>

          {/* Saved Custom Architectures & Objective Head-to-Head Comparison */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4
                className="text-sm font-bold text-white flex items-center gap-2"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                <Layers size={16} className="text-cyan-400" />
                Objektiver Direktvergleich: Eigene Architekturen vs. Referenzen ({savedEvaluations.length})
              </h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {savedEvaluations.map((ev) => {
                const isSelected = config.activeCustomArchId === ev.spec.id;
                const barPct = Math.max(4, (ev.structureBytes / maxCompareBytes) * 100);
                return (
                  <div
                    key={ev.spec.id}
                    className={`rounded-lg p-3 border space-y-2 ${
                      isSelected
                        ? 'border-cyan-500/70 bg-cyan-950/25'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          <span>{ev.spec.name}</span>
                          {ev.losslessVerified && (
                            <Check size={13} className="text-emerald-400" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {CUSTOM_LAYOUT_META[ev.spec.layout].label} ({ev.spec.blockSize}³,{' '}
                          {ev.spec.bitDepth}b) · {COMPRESSION_META[ev.spec.compression].short} ·{' '}
                          {MESHING_META[ev.spec.meshing].short}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onVisualizeCustomArch(ev.spec)}
                          className="px-2 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        >
                          <Eye size={12} />
                          3D
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCustomArch(ev.spec.id)}
                          aria-label="Architektur löschen"
                          className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-cyan-400"
                        style={{ width: `${barPct}%` }}
                      />
                    </div>

                    <div
                      className="grid grid-cols-3 gap-2 text-[11px] text-slate-300"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      <div>
                        <span className="text-slate-500 block text-[10px]">Struktur</span>
                        <span className="text-indigo-300">{formatBytes(ev.structureBytes)}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Komprimiert ({ev.spec.bitDepth === 8 ? 'REAL' : 'BERECHNET'})</span>
                        <span className="text-emerald-300">
                          {formatBytes(ev.compressedBytes)} ({ev.ratio.toFixed(1)}x)
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">Dreiecke / Zeit</span>
                        <span className="text-amber-300">
                          {formatNumber(ev.triangles)} · {ev.totalTimeMs.toFixed(1)}ms
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="overflow-x-auto pt-2 border-t border-slate-800/80">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-3">Architektur</th>
                    <th className="py-2 px-2">Typ</th>
                    <th className="py-2 px-2">Struktur-RAM [BERECH.]</th>
                    <th className="py-2 px-2">Welt-RAM [HOCHR.]</th>
                    <th className="py-2 px-2">Faktor</th>
                    <th className="py-2 px-2">Verlustfrei [REAL]</th>
                    <th className="py-2 pl-2">CPU-Zeit [REAL]</th>
                  </tr>
                </thead>
                <tbody
                  className="divide-y divide-slate-800/70"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {savedEvaluations.map((ev) => (
                    <tr key={ev.spec.id} className="bg-cyan-950/20 text-white">
                      <td className="py-2 pr-3 font-semibold">{ev.spec.name}</td>
                      <td className="py-2 px-2 text-cyan-300">Eigene</td>
                      <td className="py-2 px-2 text-indigo-300">
                        {formatBytes(ev.structureBytes)}
                      </td>
                      <td className="py-2 px-2 text-slate-200">
                        {formatBytes(ev.worldBytes)}
                      </td>
                      <td className="py-2 px-2 text-emerald-300">{ev.ratio.toFixed(2)}x</td>
                      <td className="py-2 px-2 text-emerald-400">
                        {ev.losslessVerified ? 'OK (0 Diff)' : `ERR (${ev.mismatchedVoxels})`}
                      </td>
                      <td className="py-2 pl-2 text-amber-300">
                        {ev.totalTimeMs.toFixed(2)} ms
                      </td>
                    </tr>
                  ))}
                  {baselineStructures.map((row) => (
                    <tr key={row.id} className="text-slate-300 hover:bg-slate-800/30">
                      <td className="py-2 pr-3 font-medium">{row.name}</td>
                      <td className="py-2 px-2 text-slate-500">Referenz</td>
                      <td className="py-2 px-2 text-indigo-300">{formatBytes(row.bytes)}</td>
                      <td className="py-2 px-2 text-slate-400">
                        {formatBytes(row.worldBytes)}
                      </td>
                      <td className="py-2 px-2 text-emerald-300">{row.ratio.toFixed(2)}x</td>
                      <td className="py-2 px-2 text-emerald-400">
                        {row.losslessVerified ? 'OK (0 Diff)' : 'ERR'}
                      </td>
                      <td className="py-2 pl-2 text-slate-300">
                        {row.timeMs.toFixed(2)} ± {row.stdDevMs.toFixed(2)} ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 3: FORSCHUNGSLOGBUCH (GRENZEN & NEGATIVERGEBNISSE)         */}
      {/* =================================================================== */}
      {subView === 'journal' && (
        <div className="space-y-5">
          {/* Reference Limits */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Database size={15} className="text-cyan-400" />
              Systematische Grenzen etablierter Referenzverfahren
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {REFERENCE_LIMITS.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5 text-xs"
                >
                  <div className="font-bold text-cyan-300">{entry.architecture}</div>
                  <div className="text-slate-300">
                    <span className="text-slate-500 font-semibold">Strukturgrenze: </span>
                    {entry.structuralLimit}
                  </div>
                  <div className="text-slate-300">
                    <span className="text-slate-500 font-semibold">Messbefund: </span>
                    {entry.empiricalFinding}
                  </div>
                  <div className="text-emerald-300/90">
                    <span className="text-emerald-500 font-semibold">Forschungsansatz: </span>
                    {entry.researchDirection}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Failed Experiments & Negative Results */}
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/10 p-4 space-y-3">
            <h4
              className="text-sm font-bold text-amber-200 flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <AlertTriangle size={15} className="text-amber-400" />
              Dokumentierte Fehlschläge &amp; Negativergebnisse
            </h4>
            <div className="space-y-3">
              {FAILED_EXPERIMENTS_LOG.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-amber-500/25 bg-slate-950/75 p-3 space-y-1.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-white">{item.title}</span>
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[10px] font-semibold">
                      {item.outcome}
                    </span>
                  </div>
                  <p className="text-slate-400">
                    <strong className="text-slate-300">Hypothese:</strong> {item.hypothesis}
                  </p>
                  <p className="text-slate-300">
                    <strong className="text-amber-300">Gemessene Ursache:</strong>{' '}
                    {item.measuredCause}
                  </p>
                  <p className="text-cyan-200/90">
                    <strong className="text-cyan-400">Konsequenz:</strong> {item.lessonLearned}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
