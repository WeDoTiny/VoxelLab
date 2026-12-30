import React, { useEffect, useMemo, useRef, useState } from 'react';
import { browserHost } from '../services/browserHost';
import {
  Compass,
  Cpu,
  Download,
  Eye,
  Play,
  Rocket,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
} from 'lucide-react';
import { PROVENANCE_META, SCENE_PRESET_META, formatBytes, formatNumber } from '../constants';
import {
  Holistic64TreeEngine,
  runHolisticParetoDiscoveryAsync,
  type HolisticDiscoveryReport,
  type HolisticEngineBlueprint,
  type HolisticPhysicsAxis,
  type HolisticRenderAxis,
  type HolisticStorageAxis,
  type HolisticWorldPolicy,
} from '../services/holisticEngine';
import { encodeUtf8Base64 } from '../services/voxelUtils';
import type { VoxelLabConfig, VoxelVolume } from '../types';

type HolisticEngineLabProps = {
  config: VoxelLabConfig;
  volume: VoxelVolume;
};

const STORAGE_OPTIONS: Array<{ id: HolisticStorageAxis; label: string; desc: string }> = [
  {
    id: 'ipdo_delta',
    label: 'IPDO: Implizit-Prozedural + Sparse Delta',
    desc: '0 B für unmodifizierte Welt; nur Mutationen belegen Speicher.',
  },
  {
    id: 'h64_bitmask',
    label: 'H64M: Hierarchischer 64-Bit-Bitmask-Baum',
    desc: 'Einheitliche 4³-Bitmasken für Storage, Raymarching & Physik.',
  },
  {
    id: 'ahbc_hybrid',
    label: 'AHBC: Autonomer Hybrid-Block-Container',
    desc: 'Pro-Block-Moduswahl (Uniform / Sparse / Bit-Palette / Dense).',
  },
  {
    id: 'cadp_cow',
    label: 'CADP: Inhaltsadressierte CoW-Seiten',
    desc: 'Globale Seiten-Deduplizierung mit Copy-on-Write-Overlay.',
  },
];

const RENDER_OPTIONS: Array<{ id: HolisticRenderAxis; label: string }> = [
  { id: 'direct_dda_zero_mesh', label: 'Direct Compressed 3D-DDA Raymarching (0 Dreiecke)' },
  { id: 'hybrid_ray_mesh', label: 'Hybrid: Primär-Mesh + Sekundär-Bitmask-Raytracing' },
  { id: 'greedy_mesh', label: 'Inkrementelles Dirty-Chunk Greedy Meshing' },
];

const PHYSICS_OPTIONS: Array<{ id: HolisticPhysicsAxis; label: string }> = [
  { id: 'bitmask_native', label: 'Bitmask-Native Kollision & Schwerkraft (Zero-Copy)' },
  { id: 'dirty_brick_delta', label: 'Lokale Dirty-Brick-Simulation + Halo-Sync' },
  { id: 'full_cellular', label: 'Vollständiger Zellulär-Automaten-Tick' },
];

const POLICY_OPTIONS: Array<{ id: HolisticWorldPolicy; label: string }> = [
  { id: 'zero_copy_unified', label: 'Zero-Copy Single-Source-of-Truth Buffer' },
  { id: 'cow_temporal_branch', label: 'CoW-Snapshots + Temporales Event-Sourcing (Replay)' },
  { id: 'streaming_delta', label: 'Asynchrones Predictive Delta-Streaming' },
];

export const HolisticEngineLab: React.FC<HolisticEngineLabProps> = ({ config, volume }) => {
  const [azimuth, setAzimuth] = useState(38);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [report, setReport] = useState<HolisticDiscoveryReport | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [blueprint, setBlueprint] = useState<HolisticEngineBlueprint>({
    name: 'Holistic Engine Prototype v1',
    storage: 'h64_bitmask',
    rendering: 'direct_dda_zero_mesh',
    physics: 'bitmask_native',
    worldPolicy: 'zero_copy_unified',
  });

  // Live H64M Zero-Mesh Direct Raymarch Engine on active volume
  const liveH64 = useMemo(() => new Holistic64TreeEngine(volume), [volume]);
  const liveH64Mem = useMemo(() => liveH64.getMemoryBreakdown(), [liveH64]);
  const liveRaymarch = useMemo(
    () => liveH64.raymarchDirect(112, 84, azimuth),
    [liveH64, azimuth],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new ImageData(
      new Uint8ClampedArray(liveRaymarch.rgba),
      liveRaymarch.width,
      liveRaymarch.height,
    );
    ctx.putImageData(img, 0, 0);
  }, [liveRaymarch]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleRunDiscovery = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setProgress(0);
    setStatus('Starte Holistic Engine & Pareto-Frontier Discovery…');

    try {
      const res = await runHolisticParetoDiscoveryAsync(
        volume,
        config.preset,
        config.seed,
        config.physicsMode,
        azimuth,
        ctrl.signal,
        (pct, label) => {
          setProgress(pct);
          setStatus(label);
        },
      );
      setReport(res);
    } catch {
      if (ctrl.signal.aborted) {
        setStatus('Discovery abgebrochen.');
      }
    } finally {
      setRunning(false);
    }
  };

  const handleAbort = () => {
    abortRef.current?.abort();
    setRunning(false);
    setStatus('Abgebrochen.');
  };

  const handleExportBlueprint = async (fmt: 'json' | 'md') => {
    setExportMsg(null);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    try {
      if (fmt === 'json') {
        const json = JSON.stringify(
          {
            tool: 'VoxelLab Holistic Engine Lab',
            exportedAt: new Date().toISOString(),
            blueprint,
            testVolume: {
              preset: config.preset,
              resolution: volume.size,
              seed: config.seed,
            },
            liveH64ZeroMesh: {
              totalBytes: liveH64Mem.totalBytes,
              activeBricks: liveH64Mem.activeBricks,
              meshVramBytes: 0,
              traceMs: liveRaymarch.traceMs,
              raysPerSec: Math.round(liveRaymarch.raysPerSec),
              skipEfficiencyPct: liveRaymarch.skipEfficiencyPct,
            },
            paretoDiscovery: report,
          },
          null,
          2,
        );
        await browserHost.download({
          base64: encodeUtf8Base64(json),
          mimeType: 'application/json',
          filename: `holistic_engine_spec_${stamp}.json`,
        });
        setExportMsg('Engine-Spezifikation als JSON exportiert.');
      } else {
        const lines: string[] = [
          `# ${blueprint.name} — Proprietary Engine Blueprint`,
          '',
          `- **Speicher-Paradigma:** ${STORAGE_OPTIONS.find((s) => s.id === blueprint.storage)?.label ?? blueprint.storage}`,
          `- **Rendering-Pipeline:** ${RENDER_OPTIONS.find((r) => r.id === blueprint.rendering)?.label ?? blueprint.rendering}`,
          `- **Physik-Kopplung:** ${PHYSICS_OPTIONS.find((p) => p.id === blueprint.physics)?.label ?? blueprint.physics}`,
          `- **Welt- & Speicherpolitik:** ${POLICY_OPTIONS.find((w) => w.id === blueprint.worldPolicy)?.label ?? blueprint.worldPolicy}`,
          '',
          `## Live-Messung H64M Zero-Mesh (${SCENE_PRESET_META[config.preset].label}, ${volume.size}³, Seed #${config.seed})`,
          `- **Unified RAM [REAL]:** ${formatBytes(liveH64Mem.totalBytes)} (${liveH64Mem.activeBricks}/${liveH64Mem.totalBricks} aktive 4³-Bricks)`,
          `- **Dreiecks-Mesh-Puffer [BERECHNET]:** 0 B (direktes komprimiertes 3D-DDA-Raymarching ohne Dreiecke)`,
          `- **Raymarch-Zeit [REAL]:** ${liveRaymarch.traceMs.toFixed(2)} ms (${formatNumber(Math.round(liveRaymarch.raysPerSec))} Rays/s · ${liveRaymarch.skipEfficiencyPct.toFixed(1)}% Empty-Brick-Skips)`,
        ];
        if (report) {
          lines.push(
            '',
            '## Pareto-Frontier Discovery (Memory × Direct Query × Mutation)',
            '',
            '| Paradigma | RAM [REAL] | Faktor | Query (3k) | Mutation | Dreiecks-Mesh-Puffer | Status |',
            '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
            ...report.candidates.map(
              (c) =>
                `| ${c.name} | ${formatBytes(c.totalBytes)} | ${c.ratio.toFixed(1)}× | ${c.queryMs.toFixed(2)} ms | ${c.mutationMs.toFixed(2)} ms | ${formatBytes(c.meshVramBytes)} | ${c.paretoBadge} |`,
            ),
          );
        }
        await browserHost.download({
          base64: encodeUtf8Base64(lines.join('\n')),
          mimeType: 'text/markdown',
          filename: `holistic_engine_spec_${stamp}.md`,
        });
        setExportMsg('Engine-Spezifikation als Markdown exportiert.');
      }
    } catch {
      setExportMsg('Export fehlgeschlagen.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Row: Live Zero-Mesh H64M Raymarcher + Holistic Engine Synthesizer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Live Zero-Mesh H64M Direct Raymarching Card */}
        <div className="xl:col-span-5 rounded-xl border border-cyan-500/35 bg-cyan-950/15 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Eye size={15} className="text-cyan-400" />
              H64M: Zero-Mesh Direct Bitmask Raymarching
            </h4>
            <span
              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${PROVENANCE_META.real.colorClass}`}
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              {PROVENANCE_META.real.badge}
            </span>
          </div>

          <p className="text-[11px] text-slate-300 leading-relaxed">
            Rendert die Szene direkt aus der komprimierten 64-Bit-Belegungsmaske mit hierarchischem
            Empty-Brick-Skipping — <strong>0 Dreiecke, 0 B Dreiecks-Mesh-Puffer (kein Gesamt-VRAM-Wert), keine Dekompression</strong>.
          </p>

          <div className="flex flex-col sm:flex-row items-center gap-3">
            <canvas
              ref={canvasRef}
              width={112}
              height={84}
              className="w-44 h-32 rounded-lg border border-slate-700 bg-slate-950 shrink-0"
              style={{ imageRendering: 'pixelated' }}
            />
            <div
              className="flex-1 w-full space-y-1.5 text-[11px]"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              <div className="flex justify-between">
                <span className="text-slate-400">Unified RAM:</span>
                <span className="text-cyan-300 font-bold">{formatBytes(liveH64Mem.totalBytes)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Dreiecks-Mesh-Puffer:</span>
                <span className="text-emerald-400 font-bold">0 B (Zero-Mesh)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Trace-Zeit:</span>
                <span className="text-amber-300">{liveRaymarch.traceMs.toFixed(2)} ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Durchsatz:</span>
                <span className="text-indigo-300">
                  {formatNumber(Math.round(liveRaymarch.raysPerSec))} Rays/s
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Brick-Skip-Quote:</span>
                <span className="text-emerald-300">
                  {liveRaymarch.skipEfficiencyPct.toFixed(1)} %
                </span>
              </div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
              <span>Live-Kamera-Azimut (Direkt-Raymarch)</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{azimuth}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={355}
              step={5}
              value={azimuth}
              onChange={(e) => setAzimuth(Number(e.target.value))}
              className="w-full h-5 accent-cyan-400 cursor-pointer"
            />
          </div>
        </div>

        {/* Proprietary / Holistic Engine Pipeline Synthesizer */}
        <div className="xl:col-span-7 rounded-xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Rocket size={15} className="text-indigo-400" />
              Proprietary / Holistic Engine Synthesizer
            </h4>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleExportBlueprint('json')}
                className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Download size={11} className="text-cyan-400" />
                Spec JSON
              </button>
              <button
                type="button"
                onClick={() => handleExportBlueprint('md')}
                className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Download size={11} className="text-indigo-400" />
                Spec MD
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">
                Name der eigenen Engine-Architektur
              </label>
              <input
                type="text"
                value={blueprint.name}
                onChange={(e) => setBlueprint((p) => ({ ...p, name: e.target.value }))}
                maxLength={48}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                1. Einheitliches Welt- &amp; Speicher-Paradigma
              </label>
              <select
                value={blueprint.storage}
                onChange={(e) =>
                  setBlueprint((p) => ({ ...p, storage: e.target.value as HolisticStorageAxis }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              >
                {STORAGE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                2. Rendering- &amp; Sichtbarkeits-Pipeline
              </label>
              <select
                value={blueprint.rendering}
                onChange={(e) =>
                  setBlueprint((p) => ({ ...p, rendering: e.target.value as HolisticRenderAxis }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              >
                {RENDER_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                3. Volumetrische Physik-Kopplung
              </label>
              <select
                value={blueprint.physics}
                onChange={(e) =>
                  setBlueprint((p) => ({ ...p, physics: e.target.value as HolisticPhysicsAxis }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              >
                {PHYSICS_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                4. Speicher-, Zeit- &amp; Streaming-Politik
              </label>
              <select
                value={blueprint.worldPolicy}
                onChange={(e) =>
                  setBlueprint((p) => ({
                    ...p,
                    worldPolicy: e.target.value as HolisticWorldPolicy,
                  }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              >
                {POLICY_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-indigo-500/25 bg-indigo-950/15 px-3 py-2 text-[11px] text-slate-300 flex items-center justify-between gap-2">
            <span>
              <strong className="text-indigo-300">Kernprinzip:</strong>{' '}
              {STORAGE_OPTIONS.find((s) => s.id === blueprint.storage)?.desc}
            </span>
            {exportMsg && <span className="text-emerald-300 shrink-0">{exportMsg}</span>}
          </div>
        </div>
      </div>

      {/* Bottom Panel: Real Multi-Objective Pareto-Frontier Discovery */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4
              className="text-sm font-bold text-white flex items-center gap-2"
              style={{ fontFamily: "'Space Grotesk', sans-serif" }}
            >
              <Compass size={15} className="text-emerald-400" />
              Pareto-Frontier Discovery: Unentdeckte Trade-offs finden
            </h4>
            <p className="text-xs text-slate-400 mt-0.5">
              Evaluiert neuartige Paradigmen (inkl. <strong>IPDO 0-Byte Prozedural+Delta</strong> &amp;{' '}
              <strong>H64M Zero-Mesh 64-Tree</strong>) real auf dem aktiven Volumen und identifiziert
              mathematisch nicht-dominierte Pareto-Optima (Speicher × Direktzugriff × Mutation).
            </p>
          </div>

          {!running ? (
            <button
              type="button"
              onClick={handleRunDiscovery}
              className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Play size={13} />
              Pareto-Discovery starten
            </button>
          ) : (
            <button
              type="button"
              onClick={handleAbort}
              className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Square size={12} />
              Abbrechen
            </button>
          )}
        </div>

        {(running || status) && (
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-300">
              <span>{status}</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{progress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {report && (
          <div className="space-y-4">
            {/* Highlight KPIs for IPDO, H64M & Inline-Blob Web Worker */}
            <div
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
              style={{ fontFamily: "'JetBrains Mono', monospace" }}
            >
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/15 p-3">
                <div className="flex items-center justify-between text-[10px] text-emerald-300">
                  <span className="flex items-center gap-1">
                    <Sparkles size={11} />
                    IPDO (Unmodifiziert)
                  </span>
                  <ShieldCheck size={12} />
                </div>
                <div className="text-lg font-bold text-white mt-1">
                  {formatBytes(report.ipdoUnmodifiedBytes)}
                </div>
                <div className="text-[10px] text-slate-400">
                  statt {formatBytes(report.rawBytes)} ({(report.rawBytes / Math.max(1, report.ipdoUnmodifiedBytes)).toFixed(0)}× · 0-Diff)
                </div>
              </div>

              <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/15 p-3">
                <div className="flex items-center justify-between text-[10px] text-cyan-300">
                  <span className="flex items-center gap-1">
                    <Target size={11} />
                    IPDO (Krater + Physik)
                  </span>
                  <span>{report.ipdoLossless ? '0-Diff OK' : 'ERR'}</span>
                </div>
                <div className="text-lg font-bold text-white mt-1">
                  {formatBytes(report.ipdoMutatedBytes)}
                </div>
                <div className="text-[10px] text-slate-400">
                  {formatNumber(report.ipdoDeltaCount)} reale Delta-Einträge
                </div>
              </div>

              <div className="rounded-lg border border-indigo-500/30 bg-indigo-950/15 p-3">
                <div className="flex items-center justify-between text-[10px] text-indigo-300">
                  <span className="flex items-center gap-1">
                    <Cpu size={11} />
                    Pareto-Optima
                  </span>
                  <span>{report.durationMs.toFixed(0)} ms</span>
                </div>
                <div className="text-lg font-bold text-white mt-1">
                  {report.paretoCount} / {report.candidates.length} Paradigmen
                </div>
                <div className="text-[10px] text-slate-400">
                  Nicht-dominiert (RAM × Query × Mut.)
                </div>
              </div>

              <div className="rounded-lg border border-purple-500/30 bg-purple-950/15 p-3">
                <div className="flex items-center justify-between text-[10px] text-purple-300">
                  <span>Inline-Blob Worker</span>
                  <span>{report.workerOffload.executedInWorker ? 'OFF-THREAD' : 'FALLBACK'}</span>
                </div>
                <div className="text-lg font-bold text-white mt-1">
                  {report.workerOffload.workerComputeMs.toFixed(2)} ms
                </div>
                <div className="text-[10px] text-slate-400">
                  Zero-Copy {formatBytes(report.workerOffload.zeroCopyTransferBytes)} · {report.workerOffload.activeBricks} Bricks
                </div>
              </div>
            </div>

            {/* Pareto Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-3">Engine-Paradigma</th>
                    <th className="py-2 px-2">Konzept</th>
                    <th className="py-2 px-2">RAM [REAL]</th>
                    <th className="py-2 px-2">Faktor</th>
                    <th className="py-2 px-2">3k Queries [REAL]</th>
                    <th className="py-2 px-2">Mutation [REAL]</th>
                    <th className="py-2 px-2">Dreiecks-Mesh-Puffer</th>
                    <th className="py-2 pl-2">Pareto-Status</th>
                  </tr>
                </thead>
                <tbody
                  className="divide-y divide-slate-800/70"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {report.candidates.map((c) => (
                    <tr
                      key={c.id}
                      className={
                        c.isParetoOptimal
                          ? 'bg-emerald-950/20 text-white'
                          : 'text-slate-400 hover:bg-slate-800/30'
                      }
                    >
                      <td className="py-2 pr-3 font-semibold">{c.name}</td>
                      <td className="py-2 px-2 text-slate-400">{c.paradigm}</td>
                      <td className="py-2 px-2 text-cyan-300">{formatBytes(c.totalBytes)}</td>
                      <td className="py-2 px-2 text-emerald-300">{c.ratio.toFixed(1)}×</td>
                      <td className="py-2 px-2 text-indigo-300">{c.queryMs.toFixed(2)} ms</td>
                      <td className="py-2 px-2 text-amber-300">{c.mutationMs.toFixed(2)} ms</td>
                      <td className="py-2 px-2 text-slate-300">
                        {c.meshVramBytes === 0 ? (
                          <span className="text-emerald-400 font-semibold">0 B</span>
                        ) : (
                          formatBytes(c.meshVramBytes)
                        )}
                      </td>
                      <td className="py-2 pl-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            c.isParetoOptimal
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {c.paretoBadge}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
