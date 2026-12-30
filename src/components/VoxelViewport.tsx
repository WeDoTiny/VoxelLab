import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, type ThreeEvent } from '@react-three/fiber';
import { ContactShadows, OrbitControls } from '@react-three/drei';
import type { InteractionTool, MeshResult, OctreeBox } from '../types';

type VoxelEditTool = Exclude<InteractionTool, 'orbit'>;

type VoxelViewportProps = {
  mesh: MeshResult;
  gridSize: number;
  wireframe: boolean;
  showChunkBounds: boolean;
  showOctree: boolean;
  octreeBoxes: OctreeBox[];
  tool: InteractionTool;
  onVoxelEdit: (x: number, y: number, z: number, mode: VoxelEditTool) => void;
  onFpsUpdate: (fps: number | null) => void;
  onRenderError: () => void;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
};

function FpsTracker({ onFpsUpdate }: { onFpsUpdate: (fps: number | null) => void }) {
  const frames = useRef(0);
  const lastTime = useRef(performance.now());

  useEffect(() => {
    const reset = () => { frames.current = 0; lastTime.current = performance.now(); onFpsUpdate(null); };
    document.addEventListener('visibilitychange', reset);
    return () => { document.removeEventListener('visibilitychange', reset); onFpsUpdate(null); };
  }, [onFpsUpdate]);
  useFrame(() => {
    if (document.visibilityState === 'hidden') return;
    frames.current++;
    const now = performance.now();
    const elapsed = now - lastTime.current;
    if (elapsed >= 500) {
      const fps = Math.round((frames.current * 1000) / elapsed);
      onFpsUpdate(fps);
      frames.current = 0;
      lastTime.current = now;
    }
  });

  return null;
}

function InstancedVoxelMesh({
  mesh,
  wireframe,
  scale,
  gridSize,
  tool,
  onVoxelEdit,
}: {
  mesh: MeshResult;
  wireframe: boolean;
  scale: number;
  gridSize: number;
  tool: InteractionTool;
  onVoxelEdit: (x: number, y: number, z: number, mode: VoxelEditTool) => void;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = mesh.instanceCount;

  useEffect(() => {
    const inst = ref.current;
    if (!inst || !mesh.instancePositions || !mesh.instanceColors) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      dummy.position.set(
        mesh.instancePositions[i * 3],
        mesh.instancePositions[i * 3 + 1],
        mesh.instancePositions[i * 3 + 2],
      );
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      color.setRGB(
        mesh.instanceColors[i * 3],
        mesh.instanceColors[i * 3 + 1],
        mesh.instanceColors[i * 3 + 2],
      );
      inst.setColorAt(i, color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  }, [mesh, count]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (tool === 'orbit' || e.instanceId === undefined || !mesh.instancePositions) return;
    e.stopPropagation();
    const idx = e.instanceId * 3;
    const half = gridSize / 2;
    const bx = Math.round(mesh.instancePositions[idx] + half - 0.5);
    const by = Math.round(mesh.instancePositions[idx + 1] - 0.5);
    const bz = Math.round(mesh.instancePositions[idx + 2] + half - 0.5);

    if (tool === 'carve' || tool === 'crater') {
      onVoxelEdit(bx, by, bz, tool);
    } else if (e.face) {
      const n = e.face.normal;
      onVoxelEdit(
        bx + Math.round(n.x),
        by + Math.round(n.y),
        bz + Math.round(n.z),
        tool,
      );
    }
  };

  if (count === 0) return null;

  return (
    <instancedMesh
      key={`inst-${count}`}
      ref={ref}
      args={[undefined, undefined, count]}
      scale={[scale, scale, scale]}
      castShadow
      receiveShadow
      onClick={handleClick}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        roughness={0.55}
        metalness={0.08}
        wireframe={wireframe}
      />
    </instancedMesh>
  );
}

function IndexedVoxelMesh({
  mesh,
  wireframe,
  scale,
  gridSize,
  tool,
  onVoxelEdit,
}: {
  mesh: MeshResult;
  wireframe: boolean;
  scale: number;
  gridSize: number;
  tool: InteractionTool;
  onVoxelEdit: (x: number, y: number, z: number, mode: VoxelEditTool) => void;
}) {
  const geometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
    geom.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geom.computeBoundingSphere();
    return geom;
  }, [mesh]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (tool === 'orbit' || !e.face) return;
    e.stopPropagation();
    const half = gridSize / 2;
    const localPoint = e.point.clone().divideScalar(scale);
    const n = e.face.normal;
    const eps = tool === 'carve' || tool === 'crater' ? -0.15 : 0.15;

    const vx = Math.floor(localPoint.x + half + n.x * eps);
    const vy = Math.floor(localPoint.y + n.y * eps);
    const vz = Math.floor(localPoint.z + half + n.z * eps);
    onVoxelEdit(vx, vy, vz, tool);
  };

  if (mesh.triangles === 0) return null;

  return (
    <mesh
      geometry={geometry}
      scale={[scale, scale, scale]}
      castShadow
      receiveShadow
      onClick={handleClick}
    >
      <meshStandardMaterial
        vertexColors
        roughness={0.58}
        metalness={0.08}
        wireframe={wireframe}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

type Vec3 = [number, number, number];
type Edge3 = [Vec3, Vec3];

function ChunkBoundsOverlay({
  gridSize,
  scale,
}: {
  gridSize: number;
  scale: number;
}) {
  const geometry = useMemo(() => {
    const step = Math.min(8, gridSize);
    const half = gridSize / 2;
    const verts: number[] = [];

    const addBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
      const edges: Edge3[] = [
        [[x0, y0, z0], [x1, y0, z0]],
        [[x1, y0, z0], [x1, y0, z1]],
        [[x1, y0, z1], [x0, y0, z1]],
        [[x0, y0, z1], [x0, y0, z0]],
        [[x0, y1, z0], [x1, y1, z0]],
        [[x1, y1, z0], [x1, y1, z1]],
        [[x1, y1, z1], [x0, y1, z1]],
        [[x0, y1, z1], [x0, y1, z0]],
        [[x0, y0, z0], [x0, y1, z0]],
        [[x1, y0, z0], [x1, y1, z0]],
        [[x1, y0, z1], [x1, y1, z1]],
        [[x0, y0, z1], [x0, y1, z1]],
      ];
      for (const [a, b] of edges) {
        verts.push(a[0] - half, a[1], a[2] - half, b[0] - half, b[1], b[2] - half);
      }
    };

    for (let y = 0; y < gridSize; y += step) {
      for (let z = 0; z < gridSize; z += step) {
        for (let x = 0; x < gridSize; x += step) {
          addBox(
            x,
            y,
            z,
            Math.min(gridSize, x + step),
            Math.min(gridSize, y + step),
            Math.min(gridSize, z + step),
          );
        }
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    return geom;
  }, [gridSize]);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  return (
    <lineSegments geometry={geometry} scale={[scale, scale, scale]}>
      <lineBasicMaterial color="#38bdf8" transparent opacity={0.28} />
    </lineSegments>
  );
}

function OctreeOverlay({
  boxes,
  gridSize,
  scale,
}: {
  boxes: OctreeBox[];
  gridSize: number;
  scale: number;
}) {
  const geometry = useMemo(() => {
    const half = gridSize / 2;
    const verts: number[] = [];

    for (const box of boxes) {
      const x0 = box.x;
      const y0 = box.y;
      const z0 = box.z;
      const x1 = Math.min(gridSize, box.x + box.size);
      const y1 = Math.min(gridSize, box.y + box.size);
      const z1 = Math.min(gridSize, box.z + box.size);

      const edges: Edge3[] = [
        [[x0, y0, z0], [x1, y0, z0]],
        [[x1, y0, z0], [x1, y0, z1]],
        [[x1, y0, z1], [x0, y0, z1]],
        [[x0, y0, z1], [x0, y0, z0]],
        [[x0, y1, z0], [x1, y1, z0]],
        [[x1, y1, z0], [x1, y1, z1]],
        [[x1, y1, z1], [x0, y1, z1]],
        [[x0, y1, z1], [x0, y1, z0]],
        [[x0, y0, z0], [x0, y1, z0]],
        [[x1, y0, z0], [x1, y1, z0]],
        [[x1, y0, z1], [x1, y1, z1]],
        [[x0, y0, z1], [x0, y1, z1]],
      ];
      for (const [a, b] of edges) {
        verts.push(a[0] - half, a[1], a[2] - half, b[0] - half, b[1], b[2] - half);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    return geom;
  }, [boxes, gridSize]);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  if (boxes.length === 0) return null;

  return (
    <lineSegments geometry={geometry} scale={[scale, scale, scale]}>
      <lineBasicMaterial color="#f59e0b" transparent opacity={0.45} />
    </lineSegments>
  );
}

const RenderUnavailable = () => <div role="status" className="grid h-full place-items-center p-8 text-center text-slate-300"><div><strong>3D-Renderer nicht verfügbar</strong><p>WebGL 2 erforderlich. Speicher, Kompression und Forschung bleiben im Labor nutzbar.</p></div></div>;

class RenderErrorBoundary extends React.Component<{children: React.ReactNode; onError: () => void}, {failed: boolean}> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? <RenderUnavailable /> : this.props.children; }
}

export const VoxelViewport: React.FC<VoxelViewportProps> = ({
  mesh,
  gridSize,
  wireframe,
  showChunkBounds,
  showOctree,
  octreeBoxes,
  tool,
  onVoxelEdit,
  onFpsUpdate,
  onRenderError,
  canvasRef,
}) => {
  const [contextLost, setContextLost] = React.useState<boolean | null>(null);
  const reportFailure = React.useCallback(() => { onFpsUpdate(null); onRenderError(); }, [onFpsUpdate, onRenderError]);
  useEffect(() => {
    const probe = document.createElement('canvas');
    let gl: WebGL2RenderingContext | null = null;
    try { gl = probe.getContext('webgl2'); } catch { /* unavailable */ }
    if (!gl) { setContextLost(true); reportFailure(); }
    else { gl.getExtension('WEBGL_lose_context')?.loseContext(); setContextLost(false); }
  }, [reportFailure]);
  const worldUnitSize = 9.0;
  const scale = worldUnitSize / Math.max(1, gridSize);

  return (
    <div className="relative w-full h-full bg-[#060911] select-none">
      {contextLost === null ? <div role="status" className="grid h-full place-items-center">WebGL wird geprüft…</div> : contextLost ? <RenderUnavailable /> : <RenderErrorBoundary onError={reportFailure}><Canvas
        ref={canvasRef}
        onCreated={({ gl }) => { gl.domElement.addEventListener('webglcontextlost', () => { setContextLost(true); reportFailure(); }, { once: true }); }}
        shadows
        dpr={[1, 2]}
        camera={{ position: [12.5, 10.5, 13.5], fov: 40, near: 0.1, far: 150 }}
        gl={{ preserveDrawingBuffer: true, antialias: true }}
      >
        <color attach="background" args={['#060911']} />
        <fog attach="fog" args={['#060911', 26, 65]} />

        <ambientLight intensity={0.55} />
        <hemisphereLight args={['#93c5fd', '#1e293b', 0.65]} />
        <directionalLight
          position={[14, 22, 12]}
          intensity={1.75}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-camera-near={1}
          shadow-camera-far={55}
          shadow-camera-left={-12}
          shadow-camera-right={12}
          shadow-camera-top={12}
          shadow-camera-bottom={-12}
        />
        <pointLight position={[-12, 8, -10]} intensity={0.7} color="#38bdf8" />

        <group position={[0, -worldUnitSize * 0.42, 0]}>
          {mesh.instanceCount > 0 ? (
            <InstancedVoxelMesh
              mesh={mesh}
              wireframe={wireframe}
              scale={scale}
              gridSize={gridSize}
              tool={tool}
              onVoxelEdit={onVoxelEdit}
            />
          ) : (
            <IndexedVoxelMesh
              mesh={mesh}
              wireframe={wireframe}
              scale={scale}
              gridSize={gridSize}
              tool={tool}
              onVoxelEdit={onVoxelEdit}
            />
          )}

          {showChunkBounds && (
            <ChunkBoundsOverlay gridSize={gridSize} scale={scale} />
          )}
          {showOctree && (
            <OctreeOverlay
              boxes={octreeBoxes}
              gridSize={gridSize}
              scale={scale}
            />
          )}

          <gridHelper
            args={[18, 18, '#1e293b', '#0f172a']}
            position={[0, -0.02, 0]}
          />
          <ContactShadows
            position={[0, -0.03, 0]}
            opacity={0.45}
            scale={18}
            blur={2.2}
            far={10}
          />
        </group>

        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.06}
          minDistance={5}
          maxDistance={36}
          target={[0, 0.4, 0]}
        />
        <FpsTracker onFpsUpdate={onFpsUpdate} />
      </Canvas></RenderErrorBoundary>}
    </div>
  );
};
