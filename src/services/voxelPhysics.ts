import type { PhysicsMode, PhysicsStepResult, VoxelVolume } from '../types';

/**
 * Real 3D Volumetric Physics Engine operating directly on a mutable Uint8Array voxel grid.
 * Materials: 1=Stone, 2=Grass, 3=Snow, 4=Water, 5=Dirt/Sand, 6=Basalt, 7=Concrete, 8=Granular/Energy
 */
export function stepVoxelPhysics(
  volume: VoxelVolume,
  mode: PhysicsMode,
  tick: number,
): { nextVolume: VoxelVolume; stats: PhysicsStepResult } {
  const t0 = performance.now();
  const s = volume.size;
  const src = volume.data;
  const dst = new Uint8Array(src);
  const idx = (x: number, y: number, z: number) => x + z * s + y * s * s;

  let movedVoxels = 0;
  let activeDynamicVoxels = 0;
  let collapsedVoxels = 0;

  if (mode === 'sand_gravity') {
    // Granular materials (Dirt=5, Snow=3, Energy/Sand=8, Grass=2) fall under gravity with 3D diagonal repose
    const isGranular = (m: number) => m === 5 || m === 3 || m === 8 || m === 2;
    const dirs: Array<[number, number]> =
      tick % 2 === 0
        ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
        : [[0, -1], [0, 1], [-1, 0], [1, 0]];

    for (let y = 1; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const i = idx(x, y, z);
          const m = dst[i];
          if (!isGranular(m)) continue;
          activeDynamicVoxels++;

          const below = idx(x, y - 1, z);
          if (dst[below] === 0 || dst[below] === 4) {
            const displaced = dst[below];
            dst[below] = m;
            dst[i] = displaced;
            movedVoxels++;
            continue;
          }

          // Diagonal repose slide
          for (let d = 0; d < 4; d++) {
            const nx = x + dirs[d][0];
            const nz = z + dirs[d][1];
            if (nx >= 0 && nx < s && nz >= 0 && nz < s) {
              const diag = idx(nx, y - 1, nz);
              if (dst[diag] === 0) {
                dst[diag] = m;
                dst[i] = 0;
                movedVoxels++;
                break;
              }
            }
          }
        }
      }
    }
  } else if (mode === 'fluid_flow') {
    // 3D Cellular Fluid Simulation (Water=4): gravity first, then lateral spread into lower-pressure neighbors
    const dirs: Array<[number, number]> =
      tick % 2 === 0
        ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
        : [[-1, 0], [1, 0], [0, -1], [0, 1]];

    for (let y = 0; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const i = idx(x, y, z);
          if (src[i] !== 4 || dst[i] !== 4) continue;
          activeDynamicVoxels++;

          if (y > 0) {
            const below = idx(x, y - 1, z);
            if (dst[below] === 0) {
              dst[below] = 4;
              dst[i] = 0;
              movedVoxels++;
              continue;
            }
          }

          // Spread laterally if adjacent cell is empty and either has air beneath or open basin
          for (let d = 0; d < 4; d++) {
            const nx = x + dirs[d][0];
            const nz = z + dirs[d][1];
            if (nx >= 0 && nx < s && nz >= 0 && nz < s) {
              const side = idx(nx, y, nz);
              if (dst[side] === 0) {
                const dropBelow = y > 0 && dst[idx(nx, y - 1, nz)] === 0;
                if (dropBelow || (x + z + tick) % 3 === 0) {
                  dst[side] = 4;
                  dst[i] = 0;
                  movedVoxels++;
                  break;
                }
              }
            }
          }
        }
      }
    }
  } else if (mode === 'structural_collapse') {
    // Real 3D BFS ground-connectivity check: voxels connected to y=0 are supported; unsupported islands collapse
    const supported = new Uint8Array(volume.totalCount);
    const queue = new Int32Array(volume.totalCount);
    let qHead = 0;
    let qTail = 0;

    for (let z = 0; z < s; z++) {
      for (let x = 0; x < s; x++) {
        const i = idx(x, 0, z);
        if (src[i] !== 0 && src[i] !== 4) {
          supported[i] = 1;
          queue[qTail++] = i;
        }
      }
    }

    const s2 = s * s;
    while (qHead < qTail) {
      const cur = queue[qHead++];
      const cy = Math.floor(cur / s2);
      const rem = cur - cy * s2;
      const cz = Math.floor(rem / s);
      const cx = rem - cz * s;

      const checkNeighbor = (nx: number, ny: number, nz: number) => {
        if (nx < 0 || nx >= s || ny < 0 || ny >= s || nz < 0 || nz >= s) return;
        const ni = idx(nx, ny, nz);
        if (!supported[ni] && src[ni] !== 0 && src[ni] !== 4) {
          supported[ni] = 1;
          queue[qTail++] = ni;
        }
      };

      checkNeighbor(cx + 1, cy, cz);
      checkNeighbor(cx - 1, cy, cz);
      checkNeighbor(cx, cy + 1, cz);
      checkNeighbor(cx, cy - 1, cz);
      checkNeighbor(cx, cy, cz + 1);
      checkNeighbor(cx, cy, cz - 1);
    }

    // Move unsupported voxels downward by 1 unit
    for (let y = 1; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const i = idx(x, y, z);
          const m = dst[i];
          if (m !== 0 && m !== 4 && !supported[i]) {
            activeDynamicVoxels++;
            const below = idx(x, y - 1, z);
            if (dst[below] === 0 || dst[below] === 4) {
              dst[below] = m;
              dst[i] = 0;
              movedVoxels++;
              collapsedVoxels++;
            }
          }
        }
      }
    }
  } else {
    // Thermal Erosion: steep cliff faces with >= 2 vertical drop crumble into talus below
    const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y = 2; y < s; y++) {
      for (let z = 0; z < s; z++) {
        for (let x = 0; x < s; x++) {
          const i = idx(x, y, z);
          const m = dst[i];
          if (m === 0 || m === 4) continue;
          // Surface voxel check
          if (y + 1 < s && dst[idx(x, y + 1, z)] !== 0) continue;
          activeDynamicVoxels++;

          for (let d = 0; d < 4; d++) {
            const nx = x + dirs[(d + tick) % 4][0];
            const nz = z + dirs[(d + tick) % 4][1];
            if (nx >= 0 && nx < s && nz >= 0 && nz < s) {
              if (
                dst[idx(nx, y, nz)] === 0 &&
                dst[idx(nx, y - 1, nz)] === 0 &&
                dst[idx(nx, y - 2, nz)] === 0
              ) {
                dst[idx(nx, y - 1, nz)] = m === 2 ? 5 : m;
                dst[i] = 0;
                movedVoxels++;
                break;
              }
            }
          }
        }
      }
    }
  }

  let solidCount = 0;
  for (let i = 0; i < dst.length; i++) {
    if (dst[i] !== 0) solidCount++;
  }

  const stepMs = Math.max(0.02, performance.now() - t0);
  return {
    nextVolume: {
      size: s,
      data: dst,
      solidCount,
      totalCount: volume.totalCount,
      genMs: volume.genMs,
    },
    stats: {
      tick: tick + 1,
      movedVoxels,
      activeDynamicVoxels,
      collapsedVoxels,
      stepMs,
      equilibrium: movedVoxels === 0,
    },
  };
}

/**
 * Applies a 3D spherical volumetric impulse (crater blast, sand drop, or water pour)
 */
export function applyPhysicsBrush(
  volume: VoxelVolume,
  cx: number,
  cy: number,
  cz: number,
  brush: 'crater' | 'pour_water' | 'drop_sand',
  radius = 3,
): VoxelVolume {
  const s = volume.size;
  const dst = new Uint8Array(volume.data);
  const idx = (x: number, y: number, z: number) => x + z * s + y * s * s;
  const r2 = radius * radius;

  for (let dy = -radius; dy <= radius; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= s) continue;
    for (let dz = -radius; dz <= radius; dz++) {
      const z = cz + dz;
      if (z < 0 || z >= s) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= s) continue;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
        const i = idx(x, y, z);
        if (brush === 'crater') {
          dst[i] = 0;
        } else if (brush === 'pour_water') {
          if (dst[i] === 0) dst[i] = 4;
        } else {
          if (dst[i] === 0) dst[i] = 8;
        }
      }
    }
  }

  let solidCount = 0;
  for (let i = 0; i < dst.length; i++) {
    if (dst[i] !== 0) solidCount++;
  }

  return {
    size: s,
    data: dst,
    solidCount,
    totalCount: volume.totalCount,
    genMs: volume.genMs,
  };
}
