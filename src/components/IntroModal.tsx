import React from 'react';
import { Activity, Box, Cpu, Database, Layers, X } from 'lucide-react';

type IntroModalProps = {
  open: boolean;
  onClose: () => void;
};

export const IntroModal: React.FC<IntroModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg rounded-xl border border-slate-700/80 bg-slate-900 shadow-2xl overflow-hidden">
        <div className="h-1 w-full bg-gradient-to-r from-cyan-500 via-indigo-500 to-emerald-500" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Schließen"
          className="absolute top-3.5 right-3.5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X size={18} />
        </button>

        <div className="p-6 space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
              <Box size={26} />
            </div>
            <div>
              <h2
                className="text-xl font-bold tracking-tight text-white"
                style={{ fontFamily: "'Space Grotesk', sans-serif" }}
              >
                VoxelLab
              </h2>
              <p className="text-xs text-cyan-300 font-medium">
                Interaktives 3D-Forschungs- &amp; Benchmark-Labor für Voxel-Engines
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed">
            Untersuche Voxel-Datenstrukturen, Speicherarchitekturen, Kompressionsverfahren und
            Rendering-Techniken direkt an echten 3D-Volumina mit objektiven Messwerten.
          </p>

          <div className="space-y-2.5 text-xs text-slate-300">
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-800/70 border border-slate-700/60">
              <Layers size={16} className="text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-white">Echtzeit-3D-Experimente:</span>{' '}
                Vergleiche Naives Meshing, Face Culling, Greedy Meshing und GPU Instancing inkl.
                Wireframe, Octree-Overlay, Y-Schnitt und 3D-Voxel-Bearbeitung.
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-800/70 border border-slate-700/60">
              <Database size={16} className="text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-white">Speicher- &amp; Kompressionsanalyse:</span>{' '}
                Flaches Array, Chunk-Gitter, SVO, Brickmap (4³) und SVDAG kombiniert mit RLE,
                Bit-Packed Palette und Morton Z-Order inkl. Weltgrößen-Hochrechnung.
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-800/70 border border-slate-700/60">
              <Activity size={16} className="text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-white">Objektive Benchmark-Suite:</span>{' '}
                Führe automatische Vergleichsläufe aus, speichere Snapshots und exportiere
                Messdaten als JSON oder CSV.
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Cpu size={16} />
            VoxelLab öffnen
          </button>
        </div>
      </div>
    </div>
  );
};
