import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { classNames } from '~/utils/classNames';
import { runCadCode, exportCadCode, type KernelBody } from './cad-engine/runner';
import styles from './terminal.module.scss';

/**
 * RoboticsCadEngine — the real CAD-kernel viewer. Runs AI-authored Replicad
 * (OpenCASCADE) code in a worker to build true BREP solids, renders the
 * tessellated result with three.js, and exports manufacturable STEP + STL from
 * the kernel (plus GLB from the mesh). This is the advanced path; the primitive
 * CadModel viewer remains the fallback when no kernel code exists.
 */

const BODY_COLORS = ['#7dd3fc', '#a5b4fc', '#6ee7b7', '#fca5a5', '#fcd34d', '#c4b5fd', '#f9a8d4', '#94a3b8'];

function slug(s: string): string {
  return s.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-+|-+$/g, '') || 'model';
}

function triggerDownload(data: BlobPart, filename: string, type: string) {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Build a three BufferGeometry from a replicad mesh (flat vertices + index). */
function facesToGeometry(faces: KernelBody['faces']): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(faces.vertices), 3));
  if (faces.normals && faces.normals.length === faces.vertices.length) {
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(faces.normals), 3));
  }
  if (faces.triangles && faces.triangles.length) g.setIndex(faces.triangles);
  if (!faces.normals || faces.normals.length !== faces.vertices.length) g.computeVertexNormals();
  return g;
}

export default function RoboticsCadEngine({
  code,
  projectTitle,
  generating,
  fromImage,
  onRegenerate,
  onRepair,
  onExhausted,
}: {
  code: string;
  projectTitle: string;
  generating?: boolean;
  fromImage?: boolean;
  onRegenerate?: () => void;
  onRepair?: (error: string, code: string) => void;
  /** Fired when the code fails and no repair attempts remain — parent can fall back. */
  onExhausted?: () => void;
}) {
  const [bodies, setBodies] = useState<KernelBody[] | null>(null);
  const [status, setStatus] = useState<'idle' | 'running' | 'ready' | 'error'>('running');
  const [error, setError] = useState<string | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [showCode, setShowCode] = useState(false);
  const [exporting, setExporting] = useState<null | 'step' | 'stl' | 'glb'>(null);
  // Auto-repair: feed a failing run's error back to the AI (bounded attempts).
  const repairAttempts = useRef(0);
  const repairedFor = useRef<string>('');

  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const groupRef = useRef<THREE.Group | null>(null);
  const autoRotateRef = useRef(autoRotate);
  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  // Run the kernel code whenever it changes.
  useEffect(() => {
    let cancelled = false;
    if (!code || !code.trim()) {
      setStatus('idle');
      setBodies(null);
      return;
    }
    setStatus('running');
    setError(null);
    runCadCode(code)
      .then((result) => {
        if (cancelled) return;
        setBodies(result);
        setStatus('ready');
        repairAttempts.current = 0;
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus('error');
        // Self-heal: send the kernel error back to the AI to fix its own code, up to
        // 2 times per distinct code version, so a bad API call doesn't dead-end.
        if (onRepair && !generating && repairedFor.current !== code && repairAttempts.current < 2) {
          repairedFor.current = code;
          repairAttempts.current += 1;
          onRepair(msg, code);
        } else if (!generating && (repairAttempts.current >= 2 || !onRepair)) {
          // Repairs exhausted (or none available): let the parent fall back to the
          // guaranteed primitive model so the user never dead-ends on an error.
          onExhausted?.();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, onRepair, generating]);

  const frameCamera = useCallback(() => {
    const group = groupRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!group || !camera || !controls) return;
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 1);
    const dist = r / Math.sin((camera.fov * Math.PI) / 180 / 2);
    const dir = new THREE.Vector3(0.8, 0.6, 1).normalize();
    camera.position.copy(sphere.center.clone().add(dir.multiplyScalar(dist * 1.2)));
    camera.near = r / 100;
    camera.far = dist * 8;
    camera.updateProjectionMatrix();
    controls.target.copy(sphere.center);
    controls.update();
  }, []);

  // One-time scene setup.
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b1220');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100000);
    camera.position.set(120, 100, 160);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotateSpeed = 1.1;
    controls.maxPolarAngle = Math.PI / 2 + 0.25;
    controlsRef.current = controls;

    scene.add(new THREE.HemisphereLight(0xdfeaff, 0x20283a, 0.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(120, 220, 140);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.6;
    Object.assign(key.shadow.camera, { near: 1, far: 2000, left: -400, right: 400, top: 400, bottom: -400 });
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x99bbff, 0.5);
    fill.position.set(-160, 80, -120);
    scene.add(fill);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.ShadowMaterial({ opacity: 0.28 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.2;
    ground.receiveShadow = true;
    ground.name = 'ground';
    scene.add(ground);

    const grid = new THREE.GridHelper(2000, 50, 0x2a3650, 0x18212f);
    (grid.material as THREE.Material).opacity = 0.22;
    (grid.material as THREE.Material).transparent = true;
    grid.name = 'grid';
    scene.add(grid);

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      controls.autoRotate = autoRotateRef.current;
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    const resize = () => {
      const w = mount.clientWidth || 1;
      const h = mount.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // (Re)build the three group from the kernel bodies.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (groupRef.current) {
      scene.remove(groupRef.current);
      groupRef.current.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
          o.geometry?.dispose();
          (o.material as THREE.Material)?.dispose?.();
        }
      });
      groupRef.current = null;
    }
    if (!bodies || bodies.length === 0) return;

    // OpenCASCADE is Z-up; rotate so Z maps to three's Y (up) for a natural stance.
    const group = new THREE.Group();
    group.rotation.x = -Math.PI / 2;

    bodies.forEach((body, i) => {
      const geom = facesToGeometry(body.faces);
      const color = new THREE.Color(body.color || BODY_COLORS[i % BODY_COLORS.length]);
      const mat = new THREE.MeshStandardMaterial({
        color,
        metalness: 0.2,
        roughness: 0.5,
        wireframe,
        flatShading: false,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);

      if (!wireframe && body.edges?.lines?.length) {
        const eg = new THREE.BufferGeometry();
        eg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(body.edges.lines), 3));
        const lines = new THREE.LineSegments(
          eg,
          new THREE.LineBasicMaterial({ color: color.clone().multiplyScalar(0.4), transparent: true, opacity: 0.6 }),
        );
        group.add(lines);
      }
    });

    scene.add(group);
    groupRef.current = group;

    // Drop ground + grid to the model base.
    const box = new THREE.Box3().setFromObject(group);
    if (!box.isEmpty()) {
      const floor = box.min.y - 0.1;
      const g = scene.getObjectByName('ground');
      if (g) g.position.y = floor;
      const grid = scene.getObjectByName('grid');
      if (grid) grid.position.y = floor + 0.02;
    }
    frameCamera();
  }, [bodies, wireframe, frameCamera]);

  const bodyCount = bodies?.length ?? 0;
  const triCount = useMemo(
    () => (bodies ?? []).reduce((n, b) => n + (b.faces.triangles?.length ?? 0) / 3, 0),
    [bodies],
  );

  const doExport = useCallback(
    async (format: 'step' | 'stl' | 'glb') => {
      if (exporting) return;
      setExporting(format);
      try {
        if (format === 'glb') {
          const group = groupRef.current;
          if (group) {
            await new Promise<void>((resolve) => {
              new GLTFExporter().parse(
                group,
                (res) => {
                  if (res instanceof ArrayBuffer) triggerDownload(res, `${slug(projectTitle)}.glb`, 'model/gltf-binary');
                  resolve();
                },
                () => resolve(),
                { binary: true },
              );
            });
          }
        } else {
          const { data, mime } = await exportCadCode(code, format);
          triggerDownload(data, `${slug(projectTitle)}.${format}`, mime || 'application/octet-stream');
        }
      } catch {
        /* surfaced via the error state on the next run; ignore here */
      } finally {
        setExporting(null);
      }
    },
    [code, exporting, projectTitle],
  );

  return (
    <div className="flex h-full min-h-0">
      <div className="flex-1 min-w-0 flex flex-col">
        <div
          className="flex items-center gap-2 px-4 h-11 flex-shrink-0 border-b"
          style={{ borderColor: 'var(--rt-border)', background: 'var(--rt-bg-1)' }}
        >
          <span className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-2)' }}>
            3D Model
          </span>
          <span
            className="text-[10px] px-1.5 py-0.5 rounded inline-flex items-center gap-1"
            style={{ background: 'var(--rt-accent-2)', color: '#150a2e' }}
            title="Built by the OpenCASCADE CAD kernel"
          >
            <div className="i-ph:cube-transparent-bold w-3 h-3" />
            CAD kernel
          </span>
          {fromImage && (
            <span
              className="text-[10px] px-1.5 py-0.5 rounded inline-flex items-center gap-1"
              style={{ background: 'var(--rt-bg-2)', color: 'var(--rt-text-2)', border: '1px solid var(--rt-border)' }}
              title="The model was generated from your concept image — the kernel reproduces the same object you saw on the Info page."
            >
              <div className="i-ph:image-bold w-3 h-3" />
              From your image
            </span>
          )}
          {status === 'ready' && (
            <span className="text-[11px]" style={{ color: 'var(--rt-text-3)' }}>
              {bodyCount} {bodyCount === 1 ? 'body' : 'bodies'} · {Math.round(triCount).toLocaleString()} triangles
            </span>
          )}
          <div className="flex-1" />
          {onRegenerate && (
            <button className={styles.btnGhost} onClick={onRegenerate} disabled={generating} title="Regenerate the CAD model">
              <div className={classNames(generating ? 'i-ph:circle-notch-bold animate-spin' : 'i-ph:sparkle-bold', 'w-4 h-4')} />
              <span className="hidden lg:inline">Regenerate</span>
            </button>
          )}
          <button className={styles.btnGhost} onClick={() => setShowCode((v) => !v)} title="View the CAD source code">
            <div className="i-ph:code-bold w-4 h-4" />
          </button>
          <button className={styles.btnGhost} onClick={() => setAutoRotate((v) => !v)} title="Toggle auto-rotate">
            <div className={classNames(autoRotate ? 'i-ph:pause-bold' : 'i-ph:play-bold', 'w-4 h-4')} />
          </button>
          <button className={styles.btnGhost} onClick={() => setWireframe((v) => !v)} title="Toggle wireframe">
            <div className="i-ph:polygon-bold w-4 h-4" />
          </button>
          <button className={styles.btnGhost} onClick={frameCamera} title="Reset view">
            <div className="i-ph:corners-out-bold w-4 h-4" />
          </button>
        </div>

        <div className="relative flex-1 min-h-0 overflow-hidden" style={{ background: '#0b1220' }}>
          <div ref={mountRef} className="absolute inset-0" />

          {(status === 'running' || generating) && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center text-center z-10"
              style={{ background: 'rgba(11,18,32,0.6)', backdropFilter: 'blur(2px)' }}
            >
              <div className="i-ph:cube-transparent-bold w-10 h-10 mb-3" style={{ color: 'var(--rt-accent)' }} />
              <div className={classNames(styles.label, 'text-sm mb-1')} style={{ color: 'var(--rt-text)' }}>
                {generating ? 'Designing the CAD model…' : 'Running the CAD kernel…'}
              </div>
              <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--rt-text-3)' }}>
                <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" />
                {generating ? 'Writing OpenCASCADE geometry.' : 'Computing real BREP solids.'}
              </div>
            </div>
          )}

          {status === 'error' && !generating && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center z-10 p-8" style={{ background: 'rgba(11,18,32,0.72)' }}>
              <div className="i-ph:warning-octagon-bold w-10 h-10 mb-3" style={{ color: '#f87171' }} />
              <div className={classNames(styles.label, 'text-sm mb-2')} style={{ color: 'var(--rt-text)' }}>
                The CAD model couldn't be built
              </div>
              <p className="text-xs max-w-md mb-3" style={{ color: 'var(--rt-text-3)' }}>
                {error}
              </p>
              {onRegenerate && (
                <button className={styles.btnPrimary} onClick={onRegenerate} disabled={generating}>
                  <div className="i-ph:sparkle-bold w-4 h-4" />
                  Try again
                </button>
              )}
            </div>
          )}

          {showCode && (
            <div
              className="absolute top-2 left-2 bottom-2 w-[42%] max-w-xl rounded-lg overflow-auto z-20 p-3"
              style={{ background: 'rgba(5,8,14,0.92)', border: '1px solid var(--rt-border)' }}
            >
              <div className="flex items-center justify-between mb-2">
                <span className={classNames(styles.label, 'text-[11px]')} style={{ color: 'var(--rt-text-3)' }}>
                  model.js (Replicad / OpenCASCADE)
                </span>
                <button className={styles.btnGhost} onClick={() => setShowCode(false)} title="Close">
                  <div className="i-ph:x-bold w-3.5 h-3.5" />
                </button>
              </div>
              <pre className="text-[11px] leading-relaxed whitespace-pre-wrap" style={{ color: '#cbd5e1', fontFamily: "'JetBrains Mono', monospace" }}>
                {code}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Export rail */}
      <aside
        className="w-60 flex-shrink-0 overflow-y-auto p-4 border-l"
        style={{ borderColor: 'var(--rt-border)', background: 'var(--rt-bg-1)' }}
      >
        <span className={classNames(styles.label, 'text-xs block mb-2')} style={{ color: 'var(--rt-text-2)' }}>
          Export
        </span>
        <div className="grid grid-cols-3 gap-1.5 mb-2">
          <button className={styles.btnSecondary} onClick={() => doExport('step')} disabled={status !== 'ready' || !!exporting} title="STEP — manufacturable BREP (Fusion, FreeCAD, SolidWorks)">
            {exporting === 'step' ? <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" /> : 'STEP'}
          </button>
          <button className={styles.btnSecondary} onClick={() => doExport('stl')} disabled={status !== 'ready' || !!exporting} title="STL — for 3D printing / slicing">
            {exporting === 'stl' ? <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" /> : 'STL'}
          </button>
          <button className={styles.btnSecondary} onClick={() => doExport('glb')} disabled={status !== 'ready' || !!exporting} title="GLB — share / preview">
            {exporting === 'glb' ? <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" /> : 'GLB'}
          </button>
        </div>
        <p className="text-[11px] mb-4" style={{ color: 'var(--rt-text-3)' }}>
          <strong style={{ color: 'var(--rt-text-2)' }}>STEP</strong> is a real, editable CAD solid — the same
          format professional CAD tools and machine shops use.
        </p>

        <span className={classNames(styles.label, 'text-xs block mb-2')} style={{ color: 'var(--rt-text-2)' }}>
          Bodies
        </span>
        <div className="space-y-0.5">
          {(bodies ?? []).map((b, i) => (
            <div
              key={i}
              className="flex items-center gap-1.5 px-1 py-0.5 text-xs"
              style={{ color: 'var(--rt-text-2)' }}
            >
              <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ background: b.color || BODY_COLORS[i % BODY_COLORS.length] }} />
              <span className="truncate">{b.name || `Body ${i + 1}`}</span>
            </div>
          ))}
          {status === 'ready' && bodyCount === 0 && (
            <p className="text-[11px]" style={{ color: 'var(--rt-text-3)' }}>No bodies.</p>
          )}
        </div>
      </aside>
    </div>
  );
}
