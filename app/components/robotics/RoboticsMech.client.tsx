import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { classNames } from '~/utils/classNames';
import {
  cadPartColor,
  componentsToCadModel,
  generateOpenScadFromCad,
  normalizeCadModel,
} from './cad';
import type { CadModel, CadPart } from '~/lib/robotics/types';
import styles from './terminal.module.scss';

/**
 * 3D MODEL tab — a real three.js viewer for the finished product's geometry.
 *
 * Renders the AI-authored CadModel (enclosure/chassis + placed components +
 * printable mounting features with true holes), or, when the assistant hasn't
 * produced one yet, a model derived from the Bill of Materials so there's always
 * something to orbit. Exports STL, GLB and parametric OpenSCAD.
 */

interface Comp {
  id: string;
  name: string;
  category: string | null;
  quantity: number;
}

function slug(s: string): string {
  return s.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-+|-+$/g, '') || 'model';
}

/** Create geometry for a single part, cutting real vertical holes on boxes. */
function geometryFor(part: CadPart): THREE.BufferGeometry | null {
  if (part.shape === 'cylinder') {
    return new THREE.CylinderGeometry(part.r ?? 5, part.r ?? 5, part.h ?? 10, 48);
  }
  if (part.shape === 'sphere') {
    return new THREE.SphereGeometry(part.r ?? 5, 36, 24);
  }
  if (part.shape === 'torus') {
    // Lie flat by default (ring in XZ plane, axis = Y); `rot` applies on top.
    const geom = new THREE.TorusGeometry(
      part.r ?? 10,
      part.tube ?? Math.max(1, (part.r ?? 10) * 0.25),
      20,
      Math.max(24, Math.round((part.r ?? 10) * 2)),
      part.arc ? (part.arc * Math.PI) / 180 : Math.PI * 2,
    );
    geom.rotateX(-Math.PI / 2);
    return geom;
  }
  if (part.shape === 'tube') {
    return tubeGeometry(part);
  }

  const [w, h, d] = part.size ?? [20, 10, 20];
  const verticalHoles = (part.holes ?? []).filter((hole) => (hole.axis ?? 'y') === 'y');
  const radius = Math.max(0, Math.min(part.radius ?? 0, Math.min(w, d) / 2 - 0.1));

  // Plain box, no rounding and no holes → cheapest path.
  if (verticalHoles.length === 0 && radius <= 0.05) {
    return new THREE.BoxGeometry(w, h, d);
  }

  // Rounded-rectangle footprint (X×Z) extruded along Y, with optional through-holes
  // and a small bevel so printed-plastic edges read as rounded, not razor-sharp.
  const shape = roundedRectShape(w, d, radius);

  for (const hole of verticalHoles) {
    const hx = hole.pos[0];
    const hz = hole.pos[2];
    const path = new THREE.Path();
    if (hole.shape === 'box' && hole.size) {
      const [hw, , hd] = hole.size;
      const hr = Math.min(1, Math.min(hw, hd) / 4);
      roundedRectPath(path, hx, hz, hw, hd, hr);
    } else {
      path.absarc(hx, hz, hole.r ?? 1.5, 0, Math.PI * 2, true);
    }
    shape.holes.push(path);
  }

  const bevel = Math.min(radius > 0 ? radius * 0.5 : 0.6, h / 4, 1.2);
  const depth = Math.max(h - bevel * 2, h * 0.3);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0.05,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: Math.max(8, Math.round(radius)),
  });
  // Orient so the extrude axis points up, then centre precisely on Y via the bounds
  // (bevel makes the exact extent awkward to hand-compute).
  geom.rotateX(-Math.PI / 2);
  geom.computeBoundingBox();
  const bb = geom.boundingBox;
  if (bb) geom.translate(0, -(bb.min.y + bb.max.y) / 2, 0);
  geom.computeVertexNormals();
  return geom;
}

/** A smooth solid tube swept along the part's path (blades, loops, pipes, arms). */
function tubeGeometry(part: CadPart): THREE.BufferGeometry | null {
  const path = part.path;
  if (!path || path.length < 2) return null;
  const pts = path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const closed = !!part.closed;
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'catmullrom', 0.5);
  // Segments scale with path length for a smooth sweep; radial segments give a round tube.
  const approxLen = curve.getLength();
  const tubular = Math.min(400, Math.max(24, Math.round(approxLen / 2)));
  return new THREE.TubeGeometry(curve, tubular, Math.max(0.2, part.r ?? 3), 16, closed);
}

/** A rounded-rectangle THREE.Shape centred at origin in the X/Z plane. */
function roundedRectShape(w: number, d: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  if (r <= 0.05) {
    shape.moveTo(-w / 2, -d / 2);
    shape.lineTo(w / 2, -d / 2);
    shape.lineTo(w / 2, d / 2);
    shape.lineTo(-w / 2, d / 2);
    shape.closePath();
    return shape;
  }
  const x = -w / 2;
  const y = -d / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + d - r);
  shape.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  shape.lineTo(x + r, y + d);
  shape.quadraticCurveTo(x, y + d, x, y + d - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

/** Trace a (optionally rounded) rectangle hole path centred at (cx, cz). */
function roundedRectPath(path: THREE.Path, cx: number, cz: number, w: number, d: number, r: number): void {
  const x = cx - w / 2;
  const y = cz - d / 2;
  if (r <= 0.05) {
    path.moveTo(x, y);
    path.lineTo(x + w, y);
    path.lineTo(x + w, y + d);
    path.lineTo(x, y + d);
    path.closePath();
    return;
  }
  path.moveTo(x + r, y);
  path.lineTo(x + w - r, y);
  path.quadraticCurveTo(x + w, y, x + w, y + r);
  path.lineTo(x + w, y + d - r);
  path.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  path.lineTo(x + r, y + d);
  path.quadraticCurveTo(x, y + d, x, y + d - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
}

/** Average part position — the centre explode pushes away from. */
function modelCenter(model: CadModel): THREE.Vector3 {
  const c = new THREE.Vector3();
  if (model.parts.length === 0) return c;
  for (const p of model.parts) c.add(new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]));
  return c.multiplyScalar(1 / model.parts.length);
}

/** Build a three.js group for one CAD model. Reused for the live view and exports. */
function buildAssembly(
  model: CadModel,
  opts: { explode: number; wireframe: boolean; hidden: Set<string>; center: THREE.Vector3 },
): THREE.Group {
  const group = new THREE.Group();

  for (const part of model.parts) {
    if (opts.hidden.has(part.id)) continue;
    const geom = geometryFor(part);
    if (!geom) continue;

    const material = materialFor(part, opts.wireframe);
    const mesh = new THREE.Mesh(geom, material);
    mesh.castShadow = !part.transparent;
    mesh.receiveShadow = !part.transparent;
    const [x, y, z] = part.pos;
    mesh.position.set(x, y, z);
    if (part.rot) {
      mesh.rotation.set(
        THREE.MathUtils.degToRad(part.rot[0]),
        THREE.MathUtils.degToRad(part.rot[1]),
        THREE.MathUtils.degToRad(part.rot[2]),
      );
    }

    // Exploded view: push each part away from the assembly centre.
    if (opts.explode > 0) {
      const dir = new THREE.Vector3(x, y, z).sub(opts.center);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      mesh.position.add(dir.multiplyScalar(opts.explode));
    }

    // Soft edge lines only on the transparent shell, so internals stay readable
    // without cluttering every solid component with wireframe overlays.
    if (!opts.wireframe && part.transparent) {
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom, 30),
        new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.35 }),
      );
      mesh.add(edges);
    }

    mesh.userData.partId = part.id;
    group.add(mesh);
  }

  return group;
}

/** Build a PBR material tuned to the part's finish, so it reads like a real product. */
function materialFor(part: CadPart, wireframe: boolean): THREE.MeshStandardMaterial {
  const color = new THREE.Color(cadPartColor(part));
  const finish = part.finish ?? (part.role === 'enclosure' || part.role === 'plate' ? 'plastic' : 'matte');

  let metalness = 0.1;
  let roughness = 0.6;
  let clearcoat = 0;
  switch (finish) {
    case 'metal':
      metalness = 0.9;
      roughness = 0.28;
      break;
    case 'glass':
      metalness = 0;
      roughness = 0.08;
      clearcoat = 1;
      break;
    case 'pcb':
      metalness = 0.25;
      roughness = 0.5;
      break;
    case 'plastic':
      metalness = 0.04;
      roughness = 0.42;
      clearcoat = 0.4;
      break;
    case 'rubber':
      metalness = 0;
      roughness = 0.95;
      break;
    default:
      metalness = 0.08;
      roughness = 0.6;
  }

  const common = {
    color,
    metalness,
    roughness,
    transparent: !!part.transparent,
    opacity: part.transparent ? 0.16 : 1,
    depthWrite: !part.transparent,
    side: part.transparent ? THREE.DoubleSide : THREE.FrontSide,
    wireframe,
  };

  // Use the physical material for clearcoat sheen on printed plastic / glass screens.
  if (clearcoat > 0 && !wireframe) {
    return new THREE.MeshPhysicalMaterial({ ...common, clearcoat, clearcoatRoughness: 0.3 });
  }
  return new THREE.MeshStandardMaterial(common);
}

function disposeGroup(group: THREE.Object3D) {
  group.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
      o.geometry?.dispose();
      const m = o.material as THREE.Material | THREE.Material[];
      Array.isArray(m) ? m.forEach((mm) => mm.dispose()) : m?.dispose();
    }
  });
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

export default function RoboticsMech({
  components,
  projectTitle,
  cad,
  generating,
  onRegenerate,
}: {
  components: Comp[];
  projectTitle: string;
  cad?: CadModel | null;
  generating?: boolean;
  onRegenerate?: () => void;
}) {
  const [seed, setSeed] = useState(0);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [explode, setExplode] = useState(0);
  const [wireframe, setWireframe] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);

  // The model to render: AI-authored CAD if present, else derived from the BOM.
  const normalizedCad = useMemo(() => (cad ? normalizeCadModel(cad) : null), [cad]);
  const model = useMemo<CadModel>(
    () => normalizedCad ?? componentsToCadModel(components, seed),
    [normalizedCad, components, seed],
  );
  const isAuthored = !!normalizedCad;

  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const assemblyRef = useRef<THREE.Group | null>(null);
  const autoRotateRef = useRef(autoRotate);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  // Fit the camera + orbit target to the current assembly bounds.
  const frameCamera = useCallback(() => {
    const group = assemblyRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!group || !camera || !controls) return;
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const target = sphere.center;
    const r = Math.max(sphere.radius, 10);
    const dist = r / Math.sin((camera.fov * Math.PI) / 180 / 2);
    const dir = new THREE.Vector3(0.8, 0.7, 1).normalize();
    camera.position.copy(target.clone().add(dir.multiplyScalar(dist * 1.15)));
    camera.near = r / 100;
    camera.far = dist * 6;
    camera.updateProjectionMatrix();
    controls.target.copy(target);
    controls.update();
  }, []);

  // One-time scene setup.
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b1220');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 8000);
    camera.position.set(140, 120, 180);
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

    // Image-based lighting from a procedural room → realistic soft reflections on the
    // plastic/metal/glass materials without shipping an HDR file.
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
    // Key light casts the contact shadow; a soft fill reduces hard black sides.
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(120, 220, 140);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.6;
    const cam = key.shadow.camera;
    cam.near = 1;
    cam.far = 1600;
    cam.left = -300;
    cam.right = 300;
    cam.top = 300;
    cam.bottom = -300;
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x99bbff, 0.5);
    fill.position.set(-160, 80, -120);
    scene.add(fill);

    // Ground: a shadow-catching plane just below the model + a faint grid for scale.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000),
      new THREE.ShadowMaterial({ opacity: 0.28 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.2;
    ground.receiveShadow = true;
    ground.name = 'ground';
    scene.add(ground);

    const grid = new THREE.GridHelper(1200, 48, 0x2a3650, 0x18212f);
    (grid.material as THREE.Material).opacity = 0.25;
    (grid.material as THREE.Material).transparent = true;
    grid.position.y = -0.18;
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
      if (assemblyRef.current) disposeGroup(assemblyRef.current);
      scene.traverse((o) => {
        if (o instanceof THREE.GridHelper || o instanceof THREE.Mesh) {
          (o as THREE.Mesh).geometry?.dispose();
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          Array.isArray(m) ? m.forEach((mm) => mm.dispose()) : m?.dispose();
        }
      });
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // (Re)build the assembly whenever the model / view options change.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (assemblyRef.current) {
      scene.remove(assemblyRef.current);
      disposeGroup(assemblyRef.current);
    }

    const group = buildAssembly(model, { explode, wireframe, hidden, center: modelCenter(model) });
    scene.add(group);
    assemblyRef.current = group;

    // Drop the shadow ground + grid to the model's base so the contact shadow lands right.
    const box = new THREE.Box3().setFromObject(group);
    if (!box.isEmpty()) {
      const floorY = box.min.y - 0.1;
      const ground = scene.getObjectByName('ground');
      if (ground) ground.position.y = floorY;
      const grid = scene.children.find((c) => c instanceof THREE.GridHelper);
      if (grid) grid.position.y = floorY + 0.02;
    }

    frameCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, explode, wireframe, hidden]);

  const toggle = useCallback(
    (id: string) =>
      setHidden((s) => {
        const n = new Set(s);
        n.has(id) ? n.delete(id) : n.add(id);
        return n;
      }),
    [],
  );

  const exportStl = useCallback(() => {
    const group = buildAssembly(model, { explode: 0, wireframe: false, hidden: new Set(), center: modelCenter(model) });
    const data = new STLExporter().parse(group, { binary: true }) as unknown as DataView;
    triggerDownload(data.buffer as ArrayBuffer, `${slug(projectTitle)}.stl`, 'model/stl');
    disposeGroup(group);
  }, [model, projectTitle]);

  const exportGlb = useCallback(() => {
    const group = buildAssembly(model, { explode: 0, wireframe: false, hidden: new Set(), center: modelCenter(model) });
    new GLTFExporter().parse(
      group,
      (result) => {
        if (result instanceof ArrayBuffer) triggerDownload(result, `${slug(projectTitle)}.glb`, 'model/gltf-binary');
        disposeGroup(group);
      },
      () => disposeGroup(group),
      { binary: true },
    );
  }, [model, projectTitle]);

  const exportScad = useCallback(() => {
    const scad = generateOpenScadFromCad(model, projectTitle);
    triggerDownload(scad, `${slug(projectTitle)}.scad`, 'text/plain');
  }, [model, projectTitle]);

  const bounds = useMemo(() => {
    let w = model.envelope?.w ?? 0;
    let h = model.envelope?.h ?? 0;
    let d = model.envelope?.d ?? 0;
    if (!w || !h || !d) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const p of model.parts) {
        const s =
          p.shape === 'box' ? p.size ?? [10, 10, 10] : [(p.r ?? 5) * 2, p.h ?? (p.r ?? 5) * 2, (p.r ?? 5) * 2];
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], p.pos[i] - s[i] / 2);
          max[i] = Math.max(max[i], p.pos[i] + s[i] / 2);
        }
      }
      w = Math.ceil(max[0] - min[0]);
      h = Math.ceil(max[1] - min[1]);
      d = Math.ceil(max[2] - min[2]);
    }
    return { w: Math.max(0, w), h: Math.max(0, h), d: Math.max(0, d) };
  }, [model]);

  const printableCount = model.parts.filter(
    (p) => p.role === 'plate' || p.role === 'bracket' || p.role === 'enclosure' || p.role === 'structural',
  ).length;

  return (
    <div className="flex h-full min-h-0">
      {/* Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div
          className="flex items-center gap-2 px-4 h-11 flex-shrink-0 border-b"
          style={{ borderColor: 'var(--rt-border)', background: 'var(--rt-bg-1)' }}
        >
          <span className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-2)' }}>
            3D Model
          </span>
          <span className="text-[11px]" style={{ color: 'var(--rt-text-3)' }}>
            {bounds.w} × {bounds.h} × {bounds.d} mm
          </span>
          <span
            className="text-[10px] px-1.5 py-0.5 rounded"
            style={{
              background: isAuthored ? 'var(--rt-accent-2)' : 'var(--rt-bg-2)',
              color: isAuthored ? '#150a2e' : 'var(--rt-text-3)',
              border: isAuthored ? 'none' : '1px solid var(--rt-border)',
            }}
            title={isAuthored ? 'Modelled by the assistant' : 'Derived from the parts list — ask the assistant to design an enclosure'}
          >
            {isAuthored ? 'AI model' : 'Auto from parts'}
          </span>
          <div className="flex-1" />
          {onRegenerate && (
            <button
              className={styles.btnGhost}
              onClick={onRegenerate}
              disabled={generating}
              title={isAuthored ? 'Regenerate a detailed model that matches the product image' : 'Design a detailed enclosure model'}
            >
              <div className={classNames(generating ? 'i-ph:circle-notch-bold animate-spin' : 'i-ph:sparkle-bold', 'w-4 h-4')} />
              <span className="hidden lg:inline">{isAuthored ? 'Regenerate' : 'Design model'}</span>
            </button>
          )}
          <button className={styles.btnGhost} onClick={() => setAutoRotate((v) => !v)} title="Toggle auto-rotate">
            <div className={classNames(autoRotate ? 'i-ph:pause-bold' : 'i-ph:play-bold', 'w-4 h-4')} />
          </button>
          <button className={styles.btnGhost} onClick={() => setWireframe((v) => !v)} title="Toggle wireframe">
            <div className="i-ph:polygon-bold w-4 h-4" />
          </button>
          {!isAuthored && (
            <button className={styles.btnGhost} onClick={() => setSeed((s) => s + 1)} title="Re-pack layout">
              <div className="i-ph:arrows-clockwise-bold w-4 h-4" />
            </button>
          )}
          <button className={styles.btnGhost} onClick={frameCamera} title="Reset view">
            <div className="i-ph:corners-out-bold w-4 h-4" />
          </button>
        </div>

        <div className="relative flex-1 min-h-0 overflow-hidden" style={{ background: '#0a0e14' }}>
          <div ref={mountRef} className="absolute inset-0" />

          {generating && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center text-center z-10"
              style={{ background: 'rgba(11,18,32,0.55)', backdropFilter: 'blur(2px)' }}
            >
              <div className="i-ph:cube-bold w-10 h-10 mb-3" style={{ color: 'var(--rt-accent)' }} />
              <div className={classNames(styles.label, 'text-sm mb-1')} style={{ color: 'var(--rt-text)' }}>
                Designing the 3D model…
              </div>
              <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--rt-text-3)' }}>
                <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" />
                Modelling the enclosure to match your product.
              </div>
            </div>
          )}

          {/* Explode control */}
          <div
            className="absolute bottom-3 left-3 right-3 flex items-center gap-3 px-3 py-2 rounded-lg"
            style={{ background: 'rgba(10,14,20,0.7)', border: '1px solid var(--rt-border)', backdropFilter: 'blur(6px)' }}
          >
            <div className="i-ph:arrows-out-bold w-4 h-4" style={{ color: 'var(--rt-text-3)' }} />
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.01}
              value={explode}
              onChange={(e) => setExplode(Number(e.target.value))}
              className="flex-1"
              style={{ accentColor: 'var(--rt-accent)' }}
              aria-label="Explode view"
            />
            <span className="text-[11px] w-16 text-right" style={{ color: 'var(--rt-text-3)' }}>
              {explode === 0 ? 'Assembled' : 'Exploded'}
            </span>
          </div>
        </div>
      </div>

      {/* Parts tree + exports */}
      <aside
        className="w-64 flex-shrink-0 overflow-y-auto p-4 border-l"
        style={{ borderColor: 'var(--rt-border)', background: 'var(--rt-bg-1)' }}
      >
        <span className={classNames(styles.label, 'text-xs block mb-2')} style={{ color: 'var(--rt-text-2)' }}>
          Export
        </span>
        <div className="grid grid-cols-3 gap-1.5 mb-4">
          <button className={styles.btnSecondary} onClick={exportStl} title="Download STL (3D print)">
            STL
          </button>
          <button className={styles.btnSecondary} onClick={exportGlb} title="Download GLB (share / view)">
            GLB
          </button>
          <button className={styles.btnSecondary} onClick={exportScad} title="Download parametric OpenSCAD">
            SCAD
          </button>
        </div>

        <div className="flex items-center justify-between mb-2">
          <span className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-2)' }}>
            Bodies
          </span>
          <span className="text-[11px]" style={{ color: 'var(--rt-text-3)' }}>
            {printableCount} printable
          </span>
        </div>

        <div className="space-y-0.5">
          {model.parts.map((p) => {
            const off = hidden.has(p.id);
            const color = cadPartColor(p);
            return (
              <button
                key={p.id}
                onClick={() => toggle(p.id)}
                className="flex items-center gap-1.5 w-full text-left px-1 py-0.5 rounded hover:bg-white/5"
                style={{ color: off ? 'var(--rt-text-3)' : 'var(--rt-text-2)' }}
                title={p.role ? `${p.label} · ${p.role}` : p.label}
              >
                <div className={classNames(off ? 'i-ph:eye-slash' : 'i-ph:eye', 'w-3.5 h-3.5 flex-shrink-0')} />
                <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ background: color }} />
                <span className="text-xs truncate">{p.label}</span>
              </button>
            );
          })}
        </div>

        {model.notes && (
          <p
            className="mt-4 pt-3 text-[11px] leading-relaxed"
            style={{ color: 'var(--rt-text-3)', borderTop: '1px solid var(--rt-border)' }}
          >
            {model.notes}
          </p>
        )}

        <div className="mt-4 pt-3 flex flex-wrap gap-x-3 gap-y-1.5" style={{ borderTop: '1px solid var(--rt-border)' }}>
          {legendFor(model).map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1 text-[11px]" style={{ color: l.color }}>
              <span className="w-2 h-2 rounded-sm" style={{ background: l.color }} />
              <span className={styles.label}>{l.label}</span>
            </span>
          ))}
        </div>
      </aside>
    </div>
  );
}

/** Build a small category legend from the parts actually present. */
function legendFor(model: CadModel): Array<{ label: string; color: string }> {
  const seen = new Map<string, string>();
  for (const p of model.parts) {
    const key = (p.category ?? p.role ?? 'part').toUpperCase();
    if (!seen.has(key)) seen.set(key, cadPartColor(p));
  }
  return [...seen.entries()].slice(0, 8).map(([label, color]) => ({ label, color }));
}
