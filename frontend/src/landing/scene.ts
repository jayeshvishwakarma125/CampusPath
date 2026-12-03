// Landing 3D scene in plain three.js. One draw call for all buildings, one for all roads, optional
// route ribbon and trace points. No shadow maps, bloom or particles: walls carry a baked vertical gradient
// and every building sits on a dark contact footprint.
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  LineSegments,
  Mesh,
  PerspectiveCamera,
  Plane,
  Points,
  Raycaster,
  Scene,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import type { Point } from "../api";
import type { TraceModel } from "../map/trace";
import { roadClass, type World } from "../map/world";
import { cameraPose, FOV_DEG, type View } from "./views";
import { maxCornerDistance, REVEAL_SECONDS, RISE_SECONDS } from "./reveal";
import { centroid, heightOf, type SceneFile } from "./sceneData";

export interface SceneOptions {
  scene: SceneFile;
  world: World;
  categories: Int8Array;
  origin: [number, number];
  mobile: boolean;
}

const BUILDING_VS = /* glsl */ `
  attribute float aH; attribute float aRev; attribute float aCat; attribute float aIdx; attribute float aKind; attribute float aKnown;
  uniform float uTime; uniform float uRise; uniform float uHoverCat; uniform float uHoverIdx; uniform float uFlatten;
  varying float vT; varying float vKind; varying float vKnown; varying float vHi;
  void main() {
    float r = clamp((uTime - aRev) / uRise, 0.0, 1.0);
    r = 1.0 - pow(1.0 - r, 3.0);
    bool inCat = uHoverCat > -0.5 && abs(aCat - uHoverCat) < 0.5;
    bool isHover = abs(aIdx - uHoverIdx) < 0.5;
    float lift = inCat ? 1.45 : 1.0;
    vec3 p = position;
    p.y = aKind > 1.5 ? 0.04 : position.y * aH * r * lift * uFlatten;
    vT = position.y;
    vKind = aKind;
    vKnown = aKnown;
    vHi = isHover ? 1.0 : (inCat ? 0.75 : 0.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;

const BUILDING_FS = /* glsl */ `
  uniform vec3 uKnown; uniform vec3 uUnknown; uniform vec3 uBase; uniform vec3 uContact; uniform vec3 uHi;
  varying float vT; varying float vKind; varying float vKnown; varying float vHi;
  void main() {
    vec3 tone = vKnown > 0.5 ? uKnown : uUnknown;
    vec3 c;
    if (vKind > 1.5) c = uContact;
    else if (vKind > 0.5) c = tone * 1.08;
    else c = mix(uBase, tone, 0.25 + 0.75 * vT);
    c = mix(c, uHi, vHi * (vKind > 1.5 ? 0.0 : 0.65));
    gl_FragColor = vec4(c, 1.0);
  }`;

const ROAD_VS = /* glsl */ `
  attribute float aRev; attribute float aAlpha;
  varying float vRev; varying float vAlpha;
  void main() { vRev = aRev; vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const ROAD_FS = /* glsl */ `
  uniform float uTime; uniform vec3 uColor; uniform float uDim;
  varying float vRev; varying float vAlpha;
  void main() { if (vRev > uTime) discard; gl_FragColor = vec4(uColor, vAlpha * uDim); }`;

const RIBBON_VS = /* glsl */ `
  attribute vec2 aNormal; attribute float aSide; attribute float aDist;
  uniform float uHalf; varying float vDist;
  void main() {
    vec3 p = position + vec3(aNormal.x, 0.0, aNormal.y) * aSide * uHalf;
    vDist = aDist;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;

const RIBBON_FS = /* glsl */ `
  uniform float uDraw; uniform vec3 uColor; uniform float uAlpha; varying float vDist;
  void main() { if (vDist > uDraw) discard; gl_FragColor = vec4(uColor, uAlpha); }`;

const POINTS_VS = /* glsl */ `
  attribute float aDone; attribute float aPush;
  uniform float uPos; uniform float uSize;
  varying float vState;
  void main() {
    vState = aDone < uPos ? 1.0 : (aPush < uPos ? 0.5 : 0.0);
    gl_PointSize = vState > 0.75 ? uSize : (vState > 0.25 ? uSize * 1.4 : 0.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const POINTS_FS = /* glsl */ `
  uniform vec3 uColor; varying float vState;
  void main() {
    if (vState < 0.25) discard;
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    if (vState < 0.75 && d < 0.55) discard; // frontier: ring
    gl_FragColor = vec4(uColor, vState > 0.75 ? 0.85 : 1.0);
  }`;

const hexColor = (h: string) => new Color(h);

export class CampusScene {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(FOV_DEG, 1, 5, 40000);
  private scene = new Scene();
  private buildingMat: ShaderMaterial;
  private roadMat: ShaderMaterial;
  private buildings: Mesh;
  private roads: LineSegments;
  private ribbon: Mesh | null = null;
  private ribbonMat: ShaderMaterial | null = null;
  private ribbonLength = 0;
  private tracePoints: Points[] = [];
  private raycaster = new Raycaster();
  private ground = new Plane(new Vector3(0, 1, 0), 0);
  private v3 = new Vector3();
  private v2 = new Vector2();
  readonly centroids: [number, number][];
  readonly heights: Float32Array;
  readonly revealOrigin: [number, number];
  private width = 1;
  private height = 1;
  private view: View | null = null;
  disposed = false;

  constructor(private canvas: HTMLCanvasElement, opts: SceneOptions) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setClearColor(0x171a24, 1);
    this.revealOrigin = opts.origin;
    const maxD = maxCornerDistance(opts.scene.bounds, opts.origin);
    const tOf = (x: number, z: number) => Math.min(1, Math.hypot(x - opts.origin[0], z - opts.origin[1]) / maxD) * REVEAL_SECONDS;

    // ---- buildings: one merged, non-indexed geometry
    const pos: number[] = [], aH: number[] = [], aRev: number[] = [], aCat: number[] = [], aIdx: number[] = [], aKind: number[] = [], aKnown: number[] = [];
    this.centroids = [];
    this.heights = new Float32Array(opts.scene.buildings.length);
    opts.scene.buildings.forEach((b, k) => {
      const h = heightOf(b);
      this.heights[k] = h;
      const c = centroid(b);
      this.centroids.push(c);
      const rev = tOf(c[0], c[1]);
      const push = (x: number, y: number, z: number, kind: number) => {
        pos.push(x, y, z);
        aH.push(h); aRev.push(rev); aCat.push(opts.categories[k] ?? -1); aIdx.push(k); aKind.push(kind); aKnown.push(b.heightKnown ? 1 : 0);
      };
      const rings = b.rings.map((r) => {
        const pts: Vector2[] = [];
        for (let i = 0; i + 1 < r.length; i += 2) pts.push(new Vector2(r[i], r[i + 1]));
        return pts;
      });
      if (!rings[0] || rings[0].length < 3) return;
      let faces: number[][] = [];
      try {
        faces = ShapeUtils.triangulateShape(rings[0], rings.slice(1));
      } catch {
        faces = [];
      }
      const all = rings.flat();
      for (const f of faces) {
        for (const vi of f) push(all[vi].x, 1, all[vi].y, 1); // roof (unit height, scaled in shader)
        for (const vi of f) push(all[vi].x, 0, all[vi].y, 2); // contact footprint
      }
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const p = ring[i], q = ring[(i + 1) % ring.length];
          push(p.x, 0, p.y, 0); push(q.x, 0, q.y, 0); push(q.x, 1, q.y, 0);
          push(p.x, 0, p.y, 0); push(q.x, 1, q.y, 0); push(p.x, 1, p.y, 0);
        }
      }
    });
    const bg = new BufferGeometry();
    bg.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    bg.setAttribute("aH", new BufferAttribute(new Float32Array(aH), 1));
    bg.setAttribute("aRev", new BufferAttribute(new Float32Array(aRev), 1));
    bg.setAttribute("aCat", new BufferAttribute(new Float32Array(aCat), 1));
    bg.setAttribute("aIdx", new BufferAttribute(new Float32Array(aIdx), 1));
    bg.setAttribute("aKind", new BufferAttribute(new Float32Array(aKind), 1));
    bg.setAttribute("aKnown", new BufferAttribute(new Float32Array(aKnown), 1));
    this.buildingMat = new ShaderMaterial({
      vertexShader: BUILDING_VS,
      fragmentShader: BUILDING_FS,
      side: DoubleSide,
      uniforms: {
        uTime: { value: 0 }, uRise: { value: RISE_SECONDS }, uHoverCat: { value: -1 }, uHoverIdx: { value: -1 }, uFlatten: { value: 1 },
        uKnown: { value: hexColor("#8d8b87") }, uUnknown: { value: hexColor("#444958") }, uBase: { value: hexColor("#1d202b") },
        uContact: { value: hexColor("#0e1016") }, uHi: { value: hexColor("#c5f36b") },
      },
    });
    this.buildings = new Mesh(bg, this.buildingMat);
    this.buildings.frustumCulled = false;
    this.scene.add(this.buildings);

    // ---- roads: one LineSegments, tiered alpha, revealed outward per vertex
    const w = opts.world;
    const n = w.edgeIds.length;
    const rp = new Float32Array(n * 6), rr = new Float32Array(n * 2), ra = new Float32Array(n * 2);
    const ALPHA = { major: 0.5, minor: 0.26, foot: 0.17 };
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const x1 = w.edgeXY[o], z1 = w.edgeXY[o + 1], x2 = w.edgeXY[o + 2], z2 = w.edgeXY[o + 3];
      rp.set([x1, 0.15, z1, x2, 0.15, z2], i * 6);
      rr[2 * i] = tOf(x1, z1);
      rr[2 * i + 1] = tOf(x2, z2);
      const a = w.edgeDefaultBlocked[i] ? 0.08 : ALPHA[roadClass(w.edgeType[i])];
      ra[2 * i] = a;
      ra[2 * i + 1] = a;
    }
    const rg = new BufferGeometry();
    rg.setAttribute("position", new BufferAttribute(rp, 3));
    rg.setAttribute("aRev", new BufferAttribute(rr, 1));
    rg.setAttribute("aAlpha", new BufferAttribute(ra, 1));
    this.roadMat = new ShaderMaterial({
      vertexShader: ROAD_VS,
      fragmentShader: ROAD_FS,
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uColor: { value: hexColor("#f3f0e8") }, uDim: { value: 1 } },
    });
    this.roads = new LineSegments(rg, this.roadMat);
    this.roads.frustumCulled = false;
    this.roads.renderOrder = 1;
    this.scene.add(this.roads);
  }

  resize(width: number, height: number, dpr: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    if (this.view) this.setView(this.view);
  }

  setDpr(dpr: number) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
  }

  get size() {
    return { width: this.width, height: this.height };
  }

  setView(v: View) {
    this.view = v;
    const p = cameraPose(v, FOV_DEG);
    this.camera.position.set(...p.position);
    this.camera.rotation.set(p.pitch, p.yaw, 0, "YXZ");
    this.camera.near = Math.max(5, p.distance * 0.05);
    this.camera.far = p.distance * 6 + 5000;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    if (this.ribbonMat) this.ribbonMat.uniforms.uHalf.value = (1.6 * v.span) / this.height;
  }

  /** Seconds since the reveal started; anything ≥ REVEAL_TOTAL shows the finished scene. */
  setRevealTime(t: number) {
    this.buildingMat.uniforms.uTime.value = t;
    this.roadMat.uniforms.uTime.value = t;
  }

  setHoverCategory(cat: number, color: string | null) {
    this.buildingMat.uniforms.uHoverCat.value = cat;
    if (color) (this.buildingMat.uniforms.uHi.value as Color).set(color);
  }

  setHoverBuilding(idx: number) {
    this.buildingMat.uniforms.uHoverIdx.value = idx;
    if (idx >= 0 && this.buildingMat.uniforms.uHoverCat.value < 0) (this.buildingMat.uniforms.uHi.value as Color).set("#c5f36b");
  }

  /** 1 = full heights, 0 = flat footprints (descent transition). */
  setFlatten(f: number) {
    this.buildingMat.uniforms.uFlatten.value = Math.max(0.001, f);
  }

  setRoadDim(d: number) {
    this.roadMat.uniforms.uDim.value = d;
  }

  /** Route ribbon from API geometry (drawn as given), lime. */
  setRoute(geometry: Point[] | null) {
    if (this.ribbon) {
      this.scene.remove(this.ribbon);
      this.ribbon.geometry.dispose();
      this.ribbonMat?.dispose();
      this.ribbon = null;
      this.ribbonMat = null;
    }
    if (!geometry || geometry.length < 2) return;
    const pos: number[] = [], nor: number[] = [], side: number[] = [], dist: number[] = [];
    let acc = 0;
    for (let i = 1; i < geometry.length; i++) {
      const [ax, az] = geometry[i - 1], [bx, bz] = geometry[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-6) continue;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      const quad: [number, number, number, number][] = [
        [ax, az, -1, acc], [bx, bz, -1, acc + len], [bx, bz, 1, acc + len],
        [ax, az, -1, acc], [bx, bz, 1, acc + len], [ax, az, 1, acc],
      ];
      for (const [x, z, s, d] of quad) {
        pos.push(x, 0.6, z);
        nor.push(nx, nz);
        side.push(s);
        dist.push(d);
      }
      acc += len;
    }
    this.ribbonLength = acc;
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("aNormal", new BufferAttribute(new Float32Array(nor), 2));
    g.setAttribute("aSide", new BufferAttribute(new Float32Array(side), 1));
    g.setAttribute("aDist", new BufferAttribute(new Float32Array(dist), 1));
    this.ribbonMat = new ShaderMaterial({
      vertexShader: RIBBON_VS,
      fragmentShader: RIBBON_FS,
      transparent: true,
      depthTest: false,
      side: DoubleSide,
      uniforms: { uHalf: { value: 2 }, uDraw: { value: 0 }, uColor: { value: hexColor("#c5f36b") }, uAlpha: { value: 1 } },
    });
    this.ribbon = new Mesh(g, this.ribbonMat);
    this.ribbon.frustumCulled = false;
    this.ribbon.renderOrder = 3;
    this.scene.add(this.ribbon);
    if (this.view) this.setView(this.view);
  }

  /** Fraction (0..1) of the route stroke drawn, linear along its length. */
  setRouteDraw(f: number) {
    if (this.ribbonMat) this.ribbonMat.uniforms.uDraw.value = this.ribbonLength * Math.max(0, Math.min(1, f)) + (f >= 1 ? 1 : 0);
  }

  /** Real trace events as points: settled filled, frontier as rings. */
  setTraces(traces: { model: TraceModel; color: string }[]) {
    for (const p of this.tracePoints) {
      this.scene.remove(p);
      p.geometry.dispose();
      (p.material as ShaderMaterial).dispose();
    }
    this.tracePoints = [];
    for (const { model, color } of traces) {
      const n = model.nodeCount;
      const pos = new Float32Array(n * 3), done = new Float32Array(n), push = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        pos.set([model.nodeX[i], 0.8, model.nodeZ[i]], i * 3);
        done[i] = model.doneAt[i] >= 0x7fffffff ? 1e9 : model.doneAt[i];
        push[i] = model.pushAt[i] >= 0x7fffffff ? 1e9 : model.pushAt[i];
      }
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(pos, 3));
      g.setAttribute("aDone", new BufferAttribute(done, 1));
      g.setAttribute("aPush", new BufferAttribute(push, 1));
      const m = new ShaderMaterial({
        vertexShader: POINTS_VS,
        fragmentShader: POINTS_FS,
        transparent: true,
        depthTest: false,
        uniforms: { uPos: { value: 0 }, uSize: { value: 4 * this.renderer.getPixelRatio() }, uColor: { value: hexColor(color) } },
      });
      const pts = new Points(g, m);
      pts.frustumCulled = false;
      pts.renderOrder = 2;
      this.scene.add(pts);
      this.tracePoints.push(pts);
    }
  }

  setTracePos(positions: number[]) {
    this.tracePoints.forEach((p, i) => ((p.material as ShaderMaterial).uniforms.uPos.value = positions[i] ?? 0));
  }

  /** Ground pick: unproject to y = 0 and return world [x, z] (no mesh raycast). */
  groundAt(clientX: number, clientY: number): Point | null {
    const r = this.canvas.getBoundingClientRect();
    this.v2.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.v2, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.ground, this.v3);
    return hit ? [hit.x, hit.z] : null;
  }

  /** CSS-pixel position of a world point (y = height in scene metres); null when behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    this.v3.set(x, y, z).project(this.camera);
    if (this.v3.z > 1 || this.v3.z < -1) return null;
    return { x: ((this.v3.x + 1) / 2) * this.width, y: ((1 - this.v3.y) / 2) * this.height };
  }

  render() {
    if (!this.disposed) this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.setRoute(null);
    this.setTraces([]);
    this.buildings.geometry.dispose();
    this.buildingMat.dispose();
    this.roads.geometry.dispose();
    this.roadMat.dispose();
    this.scene.clear();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** True when a WebGL context can be created (checked on a throwaway canvas). */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") || c.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}
