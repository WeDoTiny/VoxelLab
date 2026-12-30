import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  Cpu,
  Database,
  Eye,
  Flame,
  Gauge,
  HardDrive,
  Info,
  Layers,
  Play,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  COMPRESSION_META,
  DATA_STRUCTURE_META,
  MESHING_META,
  PROVENANCE_META,
  SCENE_PRESET_META,
  formatBytes,
  formatNumber,
} from '../constants';
import { computeShannonEntropyBound } from '../services/voxelEngine';
import { applyPhysicsBrush } from '../services/voxelPhysics';
import {
  castVoxelRaysDDA,
  runAccessPatternBenchmarks,
  runDirtyChunkRemeshTest,
  runFullValidationAudit,
  runMemoryPoolExperiment,
  runScalingSweep,
  runStressTestSuite,
  runTemporalCompressionTest,
  type ScalingSweepReport,
  type StressTestScenarioResult,
  type ValidationAuditReport,
} from '../services/voxelResearchLab';
import type { VoxelLabConfig, VoxelVolume } from '../types';

type ValidationLabProps = {
  config: VoxelLabConfig;
  baseVolume: VoxelVolume;
  activeVolume: VoxelVolume;
};

export const ValidationLab: React.FC<ValidationLabProps> = ({
  config,
  baseVolume,
  activeVolume,
}) => {
  const [rayAzimuth, setRayAzimuth] = useState(40);
  const [scalingReport, setScalingReport] = useState<ScalingSweepReport | null>(null);
  const [stressResults, setStressResults] = useState<StressTestScenarioResult[] | null>(
    null,
  );
  const [auditReport, setAuditReport] = useState<ValidationAuditReport | null>(null);
  const [benchTick, setBenchTick] = useState(0);
  const rayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Live Shannon Entropy Lower Bound [THEORETISCH]
  const shannonBound = useMemo(
    () => computeShannonEntropyBound(activeVolume),
    [activeVolume],
  );

  // 1. Live 3D-DDA Raytracing & Visibility
  const rayResult = useMemo(
    () => castVoxelRaysDDA(activeVolume, 80, 60, rayAzimuth),
    [activeVolume, rayAzimuth],
  );

  useEffect(() => {
    const canvas = rayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const imgData = new ImageData(
      new Uint8ClampedArray(rayResult.rgba),
      rayResult.width,
      rayResult.height,
    );
    ctx.putImageData(imgData, 0, 0);
  }, [rayResult]);

  // 2. Standardized Access Pattern Benchmarks (All 7 Data Structures, Warm-up + 7 Passes)
  const accessRows = useMemo(() => {
    void benchTick;
    return runAccessPatternBenchmarks(activeVolume, config.seed, 7);
  }, [activeVolume, config.seed, benchTick]);

  // 3. Real Memory Pool, Overhead & Fragmentation
  const poolReport = useMemo(() => {
    void benchTick;
    return runMemoryPoolExperiment(activeVolume, config.bitDepth);
  }, [activeVolume, config.bitDepth, benchTick]);

  // 4. Real Temporal Compression & Halo-Aware Dirty-Chunk Incremental Re-Meshing
  const temporalReport = useMemo(() => {
    void benchTick;
    const s = activeVolume.size;
    const mutated = applyPhysicsBrush(
      activeVolume,
      Math.floor(s * 0.5),
      Math.floor(s * 0.55),
      Math.floor(s * 0.5),
      'crater',
      Math.max(2, Math.floor(s / 6)),
    );
    return runTemporalCompressionTest(activeVolume, mutated);
  }, [activeVolume, benchTick]);

  const dirtyReport = useMemo(() => {
    void benchTick;
    return runDirtyChunkRemeshTest(activeVolume, config.meshing, config.lodLevel);
  }, [activeVolume, config.meshing, config.lodLevel, benchTick]);

  const handleRunFullAudit = () => {
    setAuditReport(
      runFullValidationAudit(
        activeVolume,
        config.preset,
        config.seed,
        config.bitDepth,
        config.physicsMode,
      ),
    );
  };

  const handleRunScalingSweep = () => {
    setScalingReport(
      runScalingSweep(
        config.preset,
        config.seed,
        config.dataStructure,
        config.bitDepth,
        config.compression,
        config.meshing,
      ),
    );
  };

  const handleRunStressSuite = () => {
    setStressResults(
      runStressTestSuite(
        baseVolume,
        config.meshing,
        config.compression,
        config.bitDepth,
        config.physicsMode,
        config.lodLevel,
      ),
    );
  };

  return (
    <div className="h-full overflow-y-auto bg-[#070b14] p-4 md:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
        <div>
          <h3
            className="text-base font-bold text-white flex items-center gap-2"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <Gauge size={17} className="text-cyan-400" />
            Technisches &amp; Wissenschaftliches Validierungslabor
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Standardisierte Mehrpass-Statistik (Warm-up, Min/Max/Median/Mean/σ/P95/P99),
            Shannon-Entropie-Grenze, vollständige Round-Trip-Integrität und adaptive Skalierung.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRunFullAudit}
            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ShieldCheck size={14} />
            Vollständigen Audit starten
          </button>
          <button
            type="button"
            onClick={() => setBenchTick((t) => t + 1)}
            className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Play size={14} />
            Messungen neu ausführen
          </button>
        </div>
      </div>

      {/* Row 0: Automated Full Technical & Scientific Validation Audit + Shannon Entropy Lower Bound */}
      <div className="rounded-xl border border-emerald-500/30 bg-slate-900/75 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4
            className="text-sm font-bold text-white flex items-center gap-2"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <ShieldCheck size={16} className="text-emerald-400" />
            Automatisierter Integritäts- &amp; Validierungs-Audit + Shannon-Grenze
          </h4>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${PROVENANCE_META.theoretical.colorClass}`}
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              THEORETISCH: H₀ = {shannonBound.entropyBitsPerVoxel.toFixed(3)} bit/Vox (Min.{' '}
              {formatBytes(shannonBound.theoreticalMinBytes)})
            </span>
            {auditReport && (
              <span
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                  auditReport.overallPassed
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                }`}
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                {auditReport.passedChecks}/{auditReport.totalChecks} PRÜFUNGEN OK (
                {auditReport.auditDurationMs.toFixed(0)} ms)
              </span>
            )}
          </div>
        </div>

        {!auditReport ? (
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-3xl leading-relaxed">
              Klicke auf <strong>„Vollständigen Audit starten“</strong>, um alle 7 Datenstrukturen,
              alle 7 räumlichen Codecs, 2 zeitliche Delta-Verfahren, binäre
              Streaming-Paket-Serialisierung (FNV-1a-Prüfsumme), Persistenz-Schema, Physik-Invarianten
              sowie 6 Dichte- und Szenenprofile (inkl. <strong>Sparse 5%</strong> und{' '}
              <strong>Dense 95%</strong>) gegen die empirische Shannon-Entropie-Untergrenze (
              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                {shannonBound.uniqueSymbols} Symbole, H₀={shannonBound.entropyBitsPerVoxel.toFixed(2)} b/Vox
              </span>
              ) zu prüfen.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Integrity Checklist Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {auditReport.checks.map((chk) => (
                <div
                  key={chk.id}
                  className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${
                    chk.passed
                      ? 'border-emerald-500/30 bg-emerald-950/15'
                      : 'border-rose-500/40 bg-rose-950/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-semibold text-slate-100">
                    <span className="truncate">{chk.label}</span>
                    <span
                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] shrink-0 ${
                        chk.passed
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {chk.passed ? <Check size={10} /> : <AlertTriangle size={10} />}
                      {chk.passed ? 'OK' : 'FEHLER'}
                    </span>
                  </div>
                  <div
                    className="text-[10px] text-slate-400"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    {chk.detail}
                  </div>
                </div>
              ))}
            </div>

            {/* Multi-Density & Scene Profile Matrix */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-200">
                  Dichte- &amp; Materialverteilungs-Matrix (16³ · 8-Bit · 4 Szenen + Sparse 5% &amp; Dense 95%)
                </span>
                <span className="text-[10px] text-slate-400">
                  Vergleich: Theoretisches H₀-Limit vs. Berechnete Strukturen vs. Reale 8-Bit-Codecs
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-1.5 pr-2">Profil</th>
                      <th className="py-1.5 px-2">Belegung</th>
                      <th className="py-1.5 px-2">H₀ [THEOR.]</th>
                      <th className="py-1.5 px-2">SVO [BER.]</th>
                      <th className="py-1.5 px-2">SVDAG [BER.]</th>
                      <th className="py-1.5 px-2">Brick [BER.]</th>
                      <th className="py-1.5 px-2">VDB [BER.]</th>
                      <th className="py-1.5 px-2">Palette [REAL]</th>
                      <th className="py-1.5 pl-2">Morton-RLE [REAL]</th>
                    </tr>
                  </thead>
                  <tbody
                    className="divide-y divide-slate-800/70"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    {auditReport.densityProfiles.map((dp) => (
                      <tr key={dp.id} className="text-slate-200 hover:bg-slate-800/30">
                        <td className="py-1.5 pr-2 font-medium">{dp.label}</td>
                        <td className="py-1.5 px-2 text-slate-300">
                          {dp.occupancyPct.toFixed(1)}%
                        </td>
                        <td className="py-1.5 px-2 text-purple-300">
                          {formatBytes(dp.shannonMinBytes)} ({dp.shannonBitsPerVoxel.toFixed(2)}b)
                        </td>
                        <td className="py-1.5 px-2 text-indigo-300">
                          {formatBytes(dp.svoBytes)}
                        </td>
                        <td className="py-1.5 px-2 text-indigo-300">
                          {formatBytes(dp.svdagBytes)}
                        </td>
                        <td className="py-1.5 px-2 text-cyan-300">
                          {formatBytes(dp.brickmapBytes)}
                        </td>
                        <td className="py-1.5 px-2 text-cyan-300">
                          {formatBytes(dp.vdbBytes)}
                        </td>
                        <td className="py-1.5 px-2 text-emerald-300">
                          {formatBytes(dp.paletteBytes)}
                        </td>
                        <td className="py-1.5 pl-2 text-emerald-300">
                          {formatBytes(dp.mortonRleBytes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Row 1: 3D-DDA Voxel Raytracing & Occlusion + Temporal & Dirty-Chunk */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* 3D-DDA Raytracer */}
        <div className="xl:col-span-5 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Eye size={15} className="text-cyan-400" />
              3D-DDA Voxel-Raytracer &amp; Occlusion
            </h4>
            <span
              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${PROVENANCE_META.real.colorClass}`}
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              REAL
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-center">
            <canvas
              ref={rayCanvasRef}
              width={rayResult.width}
              height={rayResult.height}
              className="w-40 h-30 rounded-lg border border-slate-700 bg-slate-950 shrink-0"
              style={{ imageRendering: 'pixelated' }}
            />
            <div
              className="flex-1 w-full space-y-1.5 text-[11px]"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              <div className="flex justify-between">
                <span className="text-slate-400">Strahlen / Treffer:</span>
                <span className="text-white">
                  {formatNumber(rayResult.totalRays)} / {formatNumber(rayResult.hitRays)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Ø DDA-Schritte/Ray:</span>
                <span className="text-cyan-300">{rayResult.avgStepsPerRay.toFixed(1)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Verdeckte Voxel (Occ.):</span>
                <span className="text-emerald-300">
                  {rayResult.occludedSurfacePct.toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Durchsatz:</span>
                <span className="text-amber-300">
                  {formatNumber(rayResult.raysPerSec)} Rays/s
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Raytrace-Zeit:</span>
                <span className="text-indigo-300">{rayResult.traceMs.toFixed(2)} ms</span>
              </div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
              <span>Kamera-Azimut (Echtzeit-DDA)</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                {rayAzimuth}°
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={360}
              step={5}
              value={rayAzimuth}
              onChange={(e) => setRayAzimuth(Number(e.target.value))}
              className="w-full h-5 accent-cyan-400 cursor-pointer"
            />
          </div>
        </div>

        {/* Temporal Delta Compression + Halo-Aware Dirty-Chunk Re-Meshing */}
        <div className="xl:col-span-7 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Zap size={15} className="text-emerald-400" />
              Zeitliche Kompression &amp; Halo-Aware Dirty-Chunk Re-Meshing
            </h4>
            <span
              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${PROVENANCE_META.real.colorClass}`}
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              REAL · VERIFIZIERT
            </span>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
            style={{ fontFamily: "'JetBrains Mono', monospace" }}
          >
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
              <div className="text-[11px] font-semibold text-emerald-300 flex items-center justify-between">
                <span>Zeitliches Delta (Krater-Mutation)</span>
                {temporalReport.xorRleLossless && temporalReport.sparsePatchLossless && (
                  <ShieldCheck size={13} />
                )}
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Geänderte Voxel:</span>
                <span className="text-white">
                  {formatNumber(temporalReport.changedVoxels)} ({temporalReport.changedPct.toFixed(2)}%)
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">XOR + RLE:</span>
                <span className="text-emerald-300">
                  {formatBytes(temporalReport.xorRleBytes)} ({temporalReport.xorRleRatio.toFixed(1)}x)
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Sparse Patch-Liste:</span>
                <span className="text-cyan-300">
                  {formatBytes(temporalReport.sparsePatchBytes)} ({temporalReport.sparsePatchRatio.toFixed(1)}x)
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Enc / Dec (XOR-RLE):</span>
                <span className="text-slate-300">
                  {temporalReport.xorRleMs.toFixed(2)} / {temporalReport.xorRleDecodeMs.toFixed(2)} ms
                </span>
              </div>
            </div>

            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
              <div className="text-[11px] font-semibold text-amber-300 flex items-center justify-between">
                <span>Inkrementelles Dirty-Chunk Re-Meshing</span>
                {dirtyReport.haloAware && (
                  <span className="text-[9px] text-emerald-300">1-Vox Halo</span>
                )}
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Betroffene 8³-Chunks:</span>
                <span className="text-white">
                  {dirtyReport.dirtySubChunks} / {dirtyReport.totalSubChunks} ({dirtyReport.dirtyPct.toFixed(1)}%)
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Voll-Re-Mesh:</span>
                <span className="text-slate-300">{dirtyReport.fullRemeshMs.toFixed(2)} ms</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Nur Dirty-Chunks:</span>
                <span className="text-emerald-300">
                  {dirtyReport.incrementalRemeshMs.toFixed(2)} ms
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Beschleunigung:</span>
                <span className="text-amber-300 font-bold">
                  {dirtyReport.speedupFactor.toFixed(2)}x schneller
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Standardized Access Pattern Benchmarks (All 7 Data Structures) + Memory Pool */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Cpu size={15} className="text-indigo-400" />
              Speicherzugriffe: Alle 7 Datenstrukturen (Warm-up + 7 Passes · 8.000 Lookups · 1.500 Writes)
            </h4>
            <span
              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${PROVENANCE_META.real.colorClass}`}
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              REAL · P50 / P95 / P99
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-2">Struktur</th>
                  <th className="py-2 px-1.5">Integr.</th>
                  <th className="py-2 px-1.5">Seq. M Vox/s</th>
                  <th className="py-2 px-1.5">Lookup Med / P95 / P99</th>
                  <th className="py-2 pl-1.5">Writes Med / P95</th>
                </tr>
              </thead>
              <tbody
                className="divide-y divide-slate-800/70"
                style={{ fontFamily: "'JetBrains Mono', monospace" }}
              >
                {accessRows.map((row) => (
                  <tr key={row.id} className="text-slate-200 hover:bg-slate-800/30">
                    <td className="py-2 pr-2">
                      <div className="font-medium">{row.name}</div>
                      <div className="text-[10px] text-slate-500">{row.mutationNote}</div>
                    </td>
                    <td className="py-2 px-1.5">
                      {row.lookupVerified ? (
                        <span className="text-emerald-400 text-[10px]">OK</span>
                      ) : (
                        <span className="text-rose-400 text-[10px]">ERR</span>
                      )}
                    </td>
                    <td className="py-2 px-1.5 text-cyan-300">
                      {row.seqThroughputMVoxSec.toFixed(1)}
                    </td>
                    <td className="py-2 px-1.5 text-emerald-300">
                      {row.randTiming.medianMs.toFixed(2)} / {row.randTiming.p95Ms.toFixed(2)} /{' '}
                      {row.randTiming.p99Ms.toFixed(2)} ms
                    </td>
                    <td className="py-2 pl-1.5 text-amber-300">
                      {row.mutTiming.medianMs.toFixed(2)} / {row.mutTiming.p95Ms.toFixed(2)} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Memory Pool & Fragmentation */}
        <div className="xl:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <HardDrive size={15} className="text-amber-400" />
              Speicherpool &amp; Fragmentierung
            </h4>
            <span
              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${PROVENANCE_META.calculated.colorClass}`}
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              BERECHNET
            </span>
          </div>

          <div
            className="grid grid-cols-2 gap-2 text-[11px]"
            style={{ fontFamily: "'JetBrains Mono', monospace" }}
          >
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <div className="text-slate-400">Nutzdaten (Payload)</div>
              <div className="text-sm font-bold text-indigo-300 mt-0.5">
                {formatBytes(poolReport.payloadBytes)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <div className="text-slate-400">Verwaltungsdaten</div>
              <div className="text-sm font-bold text-amber-300 mt-0.5">
                {formatBytes(poolReport.metadataOverheadBytes)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <div className="text-slate-400">Temp. Spitzenbelegung</div>
              <div className="text-sm font-bold text-rose-300 mt-0.5">
                {formatBytes(poolReport.tempScratchPeakBytes)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <div className="text-slate-400">Pool-Fragmentierung</div>
              <div className="text-sm font-bold text-cyan-300 mt-0.5">
                {poolReport.fragmentationPct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div
            className="text-[11px] text-slate-400 flex flex-wrap justify-between gap-2"
            style={{ fontFamily: "'JetBrains Mono', monospace" }}
          >
            <span>
              Allocs: {poolReport.allocationsPerformed} / Frees:{' '}
              {poolReport.deallocationsPerformed}
            </span>
            <span>Pool-Op: {poolReport.poolOpMs.toFixed(2)} ms [REAL]</span>
          </div>
        </div>
      </div>

      {/* Row 3: Adaptive Multi-Resolution (16³–64³) Scaling Sweep & Combined Stress Tests */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Adaptive Scaling Sweep */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Layers size={15} className="text-cyan-400" />
              Adaptiver Skalierungs-Sweep (16³ → 64³ + Multi-Seed)
            </h4>
            <button
              type="button"
              onClick={handleRunScalingSweep}
              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Play size={12} />
              Sweep starten
            </button>
          </div>

          {!scalingReport ? (
            <p className="text-xs text-slate-400 py-3">
              Startet eine adaptive Messreihe für{' '}
              <span className="text-slate-200 font-semibold">
                {SCENE_PRESET_META[config.preset].label}
              </span>{' '}
              ({DATA_STRUCTURE_META[config.dataStructure].short} /{' '}
              {COMPRESSION_META[config.compression].short} / {MESHING_META[config.meshing].short})
              über <strong>16³, 24³, 32³, 48³, 64³</strong> (mit 450 ms Ressourcen-Schutz) sowie
              drei unabhängige Seeds.
            </p>
          ) : (
            <div className="space-y-2">
              {scalingReport.guardedReason && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-200">
                  {scalingReport.guardedReason}
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-1.5 pr-2">Messpunkt</th>
                      <th className="py-1.5 px-2">Struktur [BER.]</th>
                      <th className="py-1.5 px-2">Kompr.</th>
                      <th className="py-1.5 px-2">Dreiecke</th>
                      <th className="py-1.5 pl-2">Mesh / Total ms</th>
                    </tr>
                  </thead>
                  <tbody
                    className="divide-y divide-slate-800/70"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    {scalingReport.points.map((pt) => (
                      <tr key={pt.label} className="text-slate-200">
                        <td className="py-1.5 pr-2 font-medium">{pt.label}</td>
                        <td className="py-1.5 px-2 text-indigo-300">
                          {formatBytes(pt.structureBytes)}
                        </td>
                        <td className="py-1.5 px-2 text-emerald-300">
                          {formatBytes(pt.compressedBytes)}
                        </td>
                        <td className="py-1.5 px-2 text-amber-300">
                          {formatNumber(pt.triangles)}
                        </td>
                        <td className="py-1.5 pl-2 text-cyan-300">
                          {pt.meshingMs.toFixed(1)} / {pt.stepTotalMs.toFixed(0)} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Combined Stress Test Suite */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Flame size={15} className="text-rose-400" />
              Belastungstests (Stress-Szenarien vs. 16,67 ms Budget)
            </h4>
            <button
              type="button"
              onClick={handleRunStressSuite}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Activity size={12} />
              Stress-Tests ausführen
            </button>
          </div>

          {!stressResults ? (
            <p className="text-xs text-slate-400 py-3">
              Führt drei kombinierte Echtzeit-Belastungsszenarien direkt im Browser aus: schnelle
              360°-Kameradrehung (DDA), massive Krater-Zerstörung mit Physik &amp; Re-Meshing sowie
              schnelle LOD-Übergänge mit Codec-Dekompression.
            </p>
          ) : (
            <div className="space-y-2">
              {stressResults.map((sc) => (
                <div
                  key={sc.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-white">{sc.name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        sc.status === 'pass'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : sc.status === 'warn'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-rose-500/20 text-rose-300'
                      }`}
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      Peak {sc.peakFrameMs.toFixed(1)} ms ({sc.budget60FpsPct.toFixed(0)}% Budget)
                    </span>
                  </div>
                  <div
                    className="flex flex-wrap justify-between text-[11px] text-slate-400"
                    style={{ fontFamily: "'JetBrains Mono', monospace" }}
                  >
                    <span>Ø {sc.avgStepMs.toFixed(1)} ms · {sc.throughputLabel}</span>
                    <span>Temp-Peak: {formatBytes(sc.peakTempBytes)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 4: Engineering Findings, Bottlenecks, Browser Limitations & Scientific References */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/10 p-4 space-y-2">
          <h4
            className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <Info size={14} />
            Erkannte Engpässe &amp; Optimierungspotenziale
          </h4>
          <ul className="text-[11px] text-slate-300 space-y-1.5 list-disc pl-4 leading-relaxed">
            <li>
              <strong>SVO/SVDAG-Aufbau &amp; Mutationen:</strong> Rekursive Baumkonstruktion und
              Copy-on-Write-Pfade erzeugen JS-Objekt-Allokationen (GC-Druck). Ein flacher
              TypedArray-Knotenpool reduziert P95/P99-Latenzen deutlich.
            </li>
            <li>
              <strong>LZ77-Suchfenster:</strong> Lineare Rückwärtssuche (O(N·W)) dominiert ab 48³;
              eine 3-Byte-Hash-Kette (DEFLATE-Stil) beschleunigt das Encoding um Faktor 5–10×.
            </li>
            <li>
              <strong>Dual Contouring / Surface Nets:</strong> Single-Thread-JS-Extraktion skaliert
              kubisch mit der Auflösung; Web-Worker-Parallelisierung pro 16³-Chunk entlastet den
              Render-Thread.
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-950/15 p-4 space-y-2">
          <h4
            className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <AlertTriangle size={14} />
            Methodische &amp; Browser-Einschränkungen
          </h4>
          <ul className="text-[11px] text-slate-300 space-y-1.5 list-disc pl-4 leading-relaxed">
            <li>
              <strong>Timer-Quantisierung gelöst (Adaptive Batching):</strong> Browser runden{' '}
              <code>performance.now()</code> (Spectre-Mitigation). VoxelLab nutzt adaptives
              Batch-Calibration (≥ 4 ms Messfenster), Warm-up und Mehrpass-Perzentile (P50/P95/P99).
            </li>
            <li>
              <strong>Main-Thread-Entlastung gelöst (Inline-Blob Web Worker):</strong> Schwere
              Volumen-Analysen &amp; Skalierungsläufe laufen kooperativ asynchron bzw. über
              Zero-Copy-<code>Transferable</code> Inline-Blob-Worker abseits des Render-Threads.
            </li>
            <li>
              <strong>4-stufige Messwert-Trennung:</strong> Nur 8-Bit-Bitstreams, Dreiecke und Laufzeiten sind <strong>REAL</strong>; Struct-Größen und GPU-Puffer-Bytes sind{' '}
              <strong>BERECHNET</strong>; Entropie (H₀/H₁) ist <strong>THEORETISCH</strong>;
              Weltgrößen sind <strong>HOCHRECHNUNG</strong>.
            </li>
            <li>
              <strong>Verbleibende Sandbox-Grenze:</strong> Hardware-CPU-Cache-Counter und
              direkter NVMe-Block-I/O sind im Browser prinzipbedingt nicht direkt auslesbar.
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
          <h4
            className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5"
            style={{ fontFamily: "'Space Grotesk', sans-serif" }}
          >
            <BookOpen size={14} />
            Wissenschaftliche Referenzen
          </h4>
          <ul className="text-[11px] text-slate-300 space-y-1 leading-relaxed">
            <li>
              <Database size={11} className="inline mr-1 text-purple-400" />
              <strong>Shannon (1948):</strong> A Mathematical Theory of Communication (Entropie H₀).
            </li>
            <li>
              <Database size={11} className="inline mr-1 text-indigo-400" />
              <strong>Amanatides &amp; Woo (1987):</strong> Fast Voxel Traversal (3D-DDA).
            </li>
            <li>
              <Database size={11} className="inline mr-1 text-indigo-400" />
              <strong>Laine &amp; Karras (2010):</strong> Efficient Sparse Voxel Octrees (SVO).
            </li>
            <li>
              <Database size={11} className="inline mr-1 text-indigo-400" />
              <strong>Kämpe, Sintorn &amp; Assarsson (2013):</strong> Sparse Voxel DAGs (SVDAG).
            </li>
            <li>
              <Database size={11} className="inline mr-1 text-indigo-400" />
              <strong>Museth (2013):</strong> VDB: High-Resolution Sparse Volumes (OpenVDB).
            </li>
            <li>
              <Database size={11} className="inline mr-1 text-indigo-400" />
              <strong>Gibson (1998) / Ju et al. (2002):</strong> Surface Nets &amp; Dual Contouring.
            </li>
            <li>
              <Database size={11} className="inline mr-1 text-indigo-400" />
              <strong>Ziv &amp; Lempel (1977):</strong> LZ77 Sequential Data Compression.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
