// Landing 3D scene in plain three.js (R3). Real footprints lit by one sun direction (walls shaded by their
// orientation, roofs lit, a plan-view drop shadow and a dark contact footprint), real ground areas (green, water,
// other), roads as ribbons at their tier's real width in metres, distance fog for depth, the engine's route as a
// cased lime ribbon and the engine's Dijkstra / A* traces along real edges. No shadow maps, bloom or particles.
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  PerspectiveCamera,
  Plane,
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
import { GREEN, type World } from "../map/world";
import { ROAD_WIDTH } from "../map/roads";
import { buildTraceRamp } from "../lab/labLogic";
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

const FOG = /* glsl */ `
  uniform vec3 uFog; uniform float uFogNear; uniform float uFogFar; varying float vDepth;
  vec3 fogged(vec3 c) { return mix(c, uFog, smoothstep(uFogNear, uFogFar, vDepth) * 0.85); }`;

const BUILDING_VS = /* glsl */ `
  attribute float aH; attribute float aRev; attribute float aCat; attribute float aIdx; attribute float aKind; attribute float aKnown; attribute vec2 aN;
  uniform float uTime; uniform float uRise; uniform float uHoverCat; uniform float uHoverIdx; uniform float uFlatten; uniform vec2 uShadow;
  varying float vT; varying float vKind; varying float vKnown; varying float vHi; varying float vLight; varying float vCat; varying float vDepth;
  void main() {
    float r = clamp((uTime - aRev) / uRise, 0.0, 1.0);
    r = 1.0 - pow(1.0 - r, 3.0);
    bool inCat = uHoverCat > -0.5 && abs(aCat - uHoverCat) < 0.5;
    bool isHover = abs(aIdx - uHoverIdx) < 0.5;
    float lift = inCat ? 1.45 : 1.0;
    float h = aH * r * lift * uFlatten;
    vec3 p = position;
    if (aKind > 2.5) p = vec3(position.x + uShadow.x * h, 0.03, position.z + uShadow.y * h); // drop shadow
    else if (aKind > 1.5) p.y = 0.04;                                                          // contact footprint
    else p.y = position.y * h;
    vT = position.y;
    vKind = aKind;
    vKnown = aKnown;
    vCat = aCat;
    vHi = isHover ? 1.0 : (inCat ? 0.75 : 0.0);
    // walls: Lambert on the wall's outward normal against the sun (north-west, 48° up); roofs fully lit
    vec2 sun = normalize(vec2(-0.62, -0.78));
    vLight = aKind > 0.5 ? 1.0 : 0.42 + 0.5 * max(0.0, dot(aN, sun)) + 0.08 * (1.0 - abs(dot(aN, sun)));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;

const BUILDING_FS = /* glsl */ `
  uniform vec3 uKnown; uniform vec3 uUnknown; uniform vec3 uBase; uniform vec3 uContact; uniform vec3 uShadowC; uniform vec3 uHi;
  uniform vec3 uCats[8];
  varying float vT; varying float vKind; varying float vKnown; varying float vHi; varying float vLight; varying float vCat;
  ${FOG}
  void main() {
    vec3 tone = vKnown > 0.5 ? uKnown : uUnknown;
    vec3 c;
    if (vKind > 2.5) c = uShadowC;
    else if (vKind > 1.5) c = uContact;
    else if (vKind > 0.5) {
      // roof: the building's own category (via its location) tints the roof; uncategorised stay neutral
      vec3 cat = tone;
      for (int i = 0; i < 8; i++) if (abs(vCat - float(i)) < 0.5) cat = uCats[i];
      c = mix(tone, cat, vCat > -0.5 ? 0.2 : 0.0) * 1.1;
    } else {
      // walls: ground-level occlusion darkens the foot of the wall, sun shading by orientation
      c = mix(uBase, tone, 0.35 + 0.65 * vT) * vLight;
    }
    c = mix(c, uHi, vHi * (vKind > 1.5 ? 0.0 : 0.65));
    gl_FragColor = vec4(fogged(c), 1.0);
  }`;

const FLAT_VS = /* glsl */ `
  attribute vec3 aColor; varying vec3 vColor; varying float vDepth;
  void main() { vColor = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDepth = -mv.z; gl_Position = projectionMatrix * mv; }`;
const FLAT_FS = /* glsl */ `
  varying vec3 vColor; ${FOG}
  void main() { gl_FragColor = vec4(fogged(vColor), 1.0); }`;

/** Ribbon quads along straight edges: width in metres (≥ a minimum in screen px), revealed per vertex. */
const ROAD_VS = /* glsl */ `
  attribute vec2 aNormal; attribute float aSide; attribute float aW; attribute float aMinPx; attribute float aRev; attribute vec3 aColor;
  uniform float uMpp; varying float vRev; varying vec3 vColor; varying float vDepth;
  void main() {
    float half_ = max(aW, aMinPx * uMpp) * 0.5;
    vec3 p = position + vec3(aNormal.x, 0.0, aNormal.y) * aSide * half_;
    vRev = aRev; vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(p, 1.0); vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const ROAD_FS = /* glsl */ `
  uniform float uTime; varying float vRev; varying vec3 vColor; ${FOG}
  void main() { if (vRev > uTime) discard; gl_FragColor = vec4(fogged(vColor), 1.0); }`;

/** Trace edges: same ribbons; an edge appears once its examine event (aAt) has been applied. */
const TRACE_VS = /* glsl */ `
  attribute vec2 aNormal; attribute float aSide; attribute float aW; attribute float aMinPx; attribute float aAt; attribute vec3 aColor;
  uniform float uMpp; uniform float uPos; uniform float uNorm; uniform float uRamp; uniform vec3 uStops[6];
  varying float vShow; varying vec3 vColor;
  void main() {
    float half_ = max(aW, aMinPx * uMpp) * 0.5;
    vec3 p = position + vec3(aNormal.x, 0.0, aNormal.y) * aSide * half_;
    vShow = aAt < uPos ? 1.0 : 0.0;
    // ramp (as in the Algorithm Lab): settle rank of the expanding node ÷ nodes settled so far; aColor.r = rank
    float f = clamp(aColor.r / max(1.0, uNorm), 0.0, 1.0) * 5.0;
    int i = int(min(4.0, floor(f)));
    vec3 a = uStops[0], b = uStops[1];
    for (int k = 0; k < 5; k++) if (k == i) { a = uStops[k]; b = uStops[k + 1]; }
    vColor = uRamp > 0.5 ? mix(a, b, f - float(i)) : aColor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const TRACE_FS = /* glsl */ `
  uniform float uAlpha; uniform float uFade; varying float vShow; varying vec3 vColor;
  void main() { if (vShow < 0.5 || uFade < 0.01) discard; gl_FragColor = vec4(vColor, uAlpha * uFade); }`;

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

const hexColor = (h: string) => new Color(h);

const SCENE = {
  clear: "#171A24", fog: "#171A24", ground: "#1B1F2A", other: "#20242F", green: "#25432F", water: "#1F3B60",
  known: "#BDB7A9", unknown: "#6E7487", base: "#252935", contact: "#0D0F15", shadow: "#12151D",
  road: { 1: "#B4AF9F", 2: "#767C8D", 3: "#4F5568" } as Record<1 | 2 | 3, string>, closed: "#33384A",
};
/** Category tints for roofs (same order as sceneData.CATEGORY_ORDER), the design palette's category hues. */
const ROOF_CATS = ["#5B72F2", "#C9A7F2", "#E58A3C", "#2BB3A3", "#4CBF6B", "#C9CDD8", "#D9B23A", "#E25C6B"];
const MIN_PX: Record<1 | 2 | 3, number> = { 1: 2.4, 2: 1.4, 3: 0.9 };

/** Ribbon vertices for straight segments (two triangles each). */
function ribbon(segs: { x1: number; z1: number; x2: number; z2: number; y: number; w: number; minPx: number; color: Color; extra?: number }[], extraName: string) {
  const n = segs.length * 6;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 2), side = new Float32Array(n), w = new Float32Array(n), mp = new Float32Array(n), col = new Float32Array(n * 3), ex = new Float32Array(n);
  let k = 0;
  for (const g of segs) {
    const len = Math.hypot(g.x2 - g.x1, g.z2 - g.z1) || 1;
    const nx = -(g.z2 - g.z1) / len, nz = (g.x2 - g.x1) / len;
    for (const [x, z, sd] of [[g.x1, g.z1, -1], [g.x2, g.z2, -1], [g.x2, g.z2, 1], [g.x1, g.z1, -1], [g.x2, g.z2, 1], [g.x1, g.z1, 1]] as const) {
      pos.set([x, g.y, z], k * 3);
      nor.set([nx, nz], k * 2);
      side[k] = sd; w[k] = g.w; mp[k] = g.minPx; ex[k] = g.extra ?? 0;
      col.set([g.color.r, g.color.g, g.color.b], k * 3);
      k++;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("aNormal", new BufferAttribute(nor, 2));
  geo.setAttribute("aSide", new BufferAttribute(side, 1));
  geo.setAttribute("aW", new BufferAttribute(w, 1));
  geo.setAttribute("aMinPx", new BufferAttribute(mp, 1));
  geo.setAttribute("aColor", new BufferAttribute(col, 3));
  geo.setAttribute(extraName, new BufferAttribute(ex, 1));
  return geo;
}
const fogUniforms = () => ({ uFog: { value: hexColor(SCENE.fog) }, uFogNear: { value: 1e5 }, uFogFar: { value: 2e5 } });

export class CampusScene {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(FOV_DEG, 1, 5, 40000);
  private scene = new Scene();
  private buildingMat: ShaderMaterial;
  private roadMat: ShaderMaterial;
  private flatMat: ShaderMaterial;
  private buildings: Mesh;
  private roads: Mesh;
  private ground: Mesh;
  private ribbon: Mesh | null = null;
  private ribbonMat: ShaderMaterial | null = null;
  private casing: Mesh | null = null;
  private casingMat: ShaderMaterial | null = null;
  private ribbonLength = 0;
  private routePts: { p: Point; d: number }[] = [];
  private traceMeshes: Mesh[] = [];
  private world: World;
  private raycaster = new Raycaster();
  private groundPlane = new Plane(new Vector3(0, 1, 0), 0);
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
    this.world = opts.world;
    const maxD = maxCornerDistance(opts.scene.bounds, opts.origin);
    const tOf = (x: number, z: number) => Math.min(1, Math.hypot(x - opts.origin[0], z - opts.origin[1]) / maxD) * REVEAL_SECONDS;

    // ---- buildings: one merged, non-indexed geometry
    const pos: number[] = [], aH: number[] = [], aRev: number[] = [], aCat: number[] = [], aIdx: number[] = [], aKind: number[] = [], aKnown: number[] = [], aN: number[] = [];
    this.centroids = [];
    this.heights = new Float32Array(opts.scene.buildings.length);
    opts.scene.buildings.forEach((b, k) => {
      const h = heightOf(b);
      this.heights[k] = h;
      const c = centroid(b);
      this.centroids.push(c);
      const rev = tOf(c[0], c[1]);
      const push = (x: number, y: number, z: number, kind: number, nx = 0, nz = 0) => {
        pos.push(x, y, z);
        aH.push(h); aRev.push(rev); aCat.push(opts.categories[k] ?? -1); aIdx.push(k); aKind.push(kind); aKnown.push(b.heightKnown ? 1 : 0); aN.push(nx, nz);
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
        for (const vi of f) push(all[vi].x, 0, all[vi].y, 3); // plan-view drop shadow (offset by height in the shader)
      }
      rings.forEach((ring, ri) => {
        // outward wall normals: orientation from the ring's signed area (holes face the other way)
        let area = 0;
        for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; area += p.x * q.y - q.x * p.y; }
        const sgn = (area > 0 ? 1 : -1) * (ri === 0 ? 1 : -1);
        for (let i = 0; i < ring.length; i++) {
          const p = ring[i], q = ring[(i + 1) % ring.length];
          const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
          const nx = (sgn * (q.y - p.y)) / len, nz = (-sgn * (q.x - p.x)) / len;
          push(p.x, 0, p.y, 0, nx, nz); push(q.x, 0, q.y, 0, nx, nz); push(q.x, 1, q.y, 0, nx, nz);
          push(p.x, 0, p.y, 0, nx, nz); push(q.x, 1, q.y, 0, nx, nz); push(p.x, 1, p.y, 0, nx, nz);
        }
      });
    });
    const bg = new BufferGeometry();
    bg.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    bg.setAttribute("aH", new BufferAttribute(new Float32Array(aH), 1));
    bg.setAttribute("aRev", new BufferAttribute(new Float32Array(aRev), 1));
    bg.setAttribute("aCat", new BufferAttribute(new Float32Array(aCat), 1));
    bg.setAttribute("aIdx", new BufferAttribute(new Float32Array(aIdx), 1));
    bg.setAttribute("aKind", new BufferAttribute(new Float32Array(aKind), 1));
    bg.setAttribute("aKnown", new BufferAttribute(new Float32Array(aKnown), 1));
    bg.setAttribute("aN", new BufferAttribute(new Float32Array(aN), 2));
    this.buildingMat = new ShaderMaterial({
      vertexShader: BUILDING_VS,
      fragmentShader: BUILDING_FS,
      side: DoubleSide,
      uniforms: {
        uTime: { value: 0 }, uRise: { value: RISE_SECONDS }, uHoverCat: { value: -1 }, uHoverIdx: { value: -1 }, uFlatten: { value: 1 },
        // sun from the north-west at ~48°: shadows fall south-east, 0.9 × height
        uShadow: { value: new Vector2(0.56, 0.7) },
        uKnown: { value: hexColor(SCENE.known) }, uUnknown: { value: hexColor(SCENE.unknown) }, uBase: { value: hexColor(SCENE.base) },
        uContact: { value: hexColor(SCENE.contact) }, uShadowC: { value: hexColor(SCENE.shadow) }, uHi: { value: hexColor("#c5f36b") },
        uCats: { value: ROOF_CATS.map(hexColor) },
        ...fogUniforms(),
      },
    });
    this.buildings = new Mesh(bg, this.buildingMat);
    this.buildings.frustumCulled = false;
    this.scene.add(this.buildings);

    // ---- ground + real areas (green, water, other): one flat mesh, drawn under everything
    {
      const [bx0, bz0, bx1, bz1] = opts.scene.bounds;
      const m = 4000;
      const gp: number[] = [], gc: number[] = [];
      const tri = (pts: [number, number][], y: number, c: Color) => {
        for (const [x, z] of pts) { gp.push(x, y, z); gc.push(c.r, c.g, c.b); }
      };
      const groundC = hexColor(SCENE.ground);
      tri([[bx0 - m, bz0 - m], [bx1 + m, bz0 - m], [bx1 + m, bz1 + m], [bx0 - m, bz0 - m], [bx1 + m, bz1 + m], [bx0 - m, bz1 + m]], -0.05, groundC);
      for (const area of opts.world.geo.areas) {
        const c = hexColor(area.type === "water" ? SCENE.water : GREEN(area.type) ? SCENE.green : SCENE.other);
        const y = area.type === "water" ? 0.02 : GREEN(area.type) ? 0.015 : 0.0;
        const rings = area.rings.map((r) => { const v: Vector2[] = []; for (let i = 0; i + 1 < r.length; i += 2) v.push(new Vector2(r[i], r[i + 1])); return v; });
        if (!rings[0] || rings[0].length < 3) continue;
        let faces: number[][] = [];
        try { faces = ShapeUtils.triangulateShape(rings[0], rings.slice(1)); } catch { faces = []; }
        const all = rings.flat();
        for (const f of faces) tri(f.map((vi) => [all[vi].x, all[vi].y] as [number, number]), y, c);
      }
      const gg = new BufferGeometry();
      gg.setAttribute("position", new BufferAttribute(new Float32Array(gp), 3));
      gg.setAttribute("aColor", new BufferAttribute(new Float32Array(gc), 3));
      this.flatMat = new ShaderMaterial({ vertexShader: FLAT_VS, fragmentShader: FLAT_FS, depthWrite: false, uniforms: fogUniforms() });
      this.ground = new Mesh(gg, this.flatMat);
      this.ground.frustumCulled = false;
      this.ground.renderOrder = -2;
      this.scene.add(this.ground);
    }

    // ---- roads: ribbons at the tier's real width (R1 table, metres) with a minimum screen width, revealed outward
    const w = opts.world;
    const segs: Parameters<typeof ribbon>[0] = [];
    for (let i = 0; i < w.edgeIds.length; i++) {
      const o = i * 4, t = w.edgeTier[i];
      const tier = (typeof t === "number" ? t : 3) as 1 | 2 | 3;
      const closed = !!w.edgeDefaultBlocked[i];
      segs.push({
        x1: w.edgeXY[o], z1: w.edgeXY[o + 1], x2: w.edgeXY[o + 2], z2: w.edgeXY[o + 3], y: closed ? 0.06 : 0.08 + 0.02 * (3 - tier),
        w: ROAD_WIDTH[tier].m, minPx: closed ? 0.7 : MIN_PX[tier], color: hexColor(closed ? SCENE.closed : SCENE.road[tier]),
        extra: Math.max(tOf(w.edgeXY[o], w.edgeXY[o + 1]), tOf(w.edgeXY[o + 2], w.edgeXY[o + 3])),
      });
    }
    this.roadMat = new ShaderMaterial({
      vertexShader: ROAD_VS,
      fragmentShader: ROAD_FS,
      side: DoubleSide,
      uniforms: { uTime: { value: 0 }, uMpp: { value: 1 }, ...fogUniforms() },
    });
    this.roads = new Mesh(ribbon(segs, "aRev"), this.roadMat);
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
    const mpp = v.span / this.height;
    if (this.ribbonMat) this.ribbonMat.uniforms.uHalf.value = 2.2 * mpp;
    if (this.casingMat) this.casingMat.uniforms.uHalf.value = 3.6 * mpp;
    this.roadMat.uniforms.uMpp.value = mpp;
    for (const m of this.traceMeshes) (m.material as ShaderMaterial).uniforms.uMpp.value = mpp;
    // fog: starts just beyond the target, so the far campus recedes (depth) while the subject stays crisp
    for (const mat of [this.buildingMat, this.roadMat, this.flatMat]) {
      mat.uniforms.uFogNear.value = p.distance * (0.95 + 0.25 * (v.elevation / 90));
      mat.uniforms.uFogFar.value = p.distance * (2.4 + 1.5 * (v.elevation / 90));
    }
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

  /** Kept for API compatibility: R3 never dims the base geography. */
  setRoadDim(_d: number) {}

  /** Route ribbon from API geometry (drawn as given), lime. */
  setRoute(geometry: Point[] | null) {
    if (this.ribbon) {
      this.scene.remove(this.ribbon);
      this.ribbon.geometry.dispose();
      this.ribbonMat?.dispose();
      this.ribbon = null;
      this.ribbonMat = null;
    }
    if (this.casing) {
      this.scene.remove(this.casing);
      this.casingMat?.dispose();
      this.casing = null;
      this.casingMat = null;
    }
    this.routePts = [];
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
      this.routePts.push({ p: [ax, az], d: acc });
      acc += len;
    }
    this.routePts.push({ p: geometry[geometry.length - 1], d: acc });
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
    // casing (paper, the dark theme's route casing) under the lime core, like the 2D map
    this.casingMat = new ShaderMaterial({
      vertexShader: RIBBON_VS, fragmentShader: RIBBON_FS, transparent: true, depthTest: false, side: DoubleSide,
      uniforms: { uHalf: { value: 3 }, uDraw: { value: 0 }, uColor: { value: hexColor("#171A24") }, uAlpha: { value: 0.9 } },
    });
    this.casing = new Mesh(g, this.casingMat);
    this.casing.frustumCulled = false;
    this.casing.renderOrder = 3;
    this.scene.add(this.casing);
    this.ribbon = new Mesh(g, this.ribbonMat);
    this.ribbon.frustumCulled = false;
    this.ribbon.renderOrder = 4;
    this.scene.add(this.ribbon);
    if (this.view) this.setView(this.view);
  }

  /** Fraction (0..1) of the route stroke drawn, linear along its length. */
  setRouteDraw(f: number) {
    const d = this.ribbonLength * Math.max(0, Math.min(1, f)) + (f >= 1 ? 1 : 0);
    if (this.ribbonMat) this.ribbonMat.uniforms.uDraw.value = d;
    if (this.casingMat) this.casingMat.uniforms.uDraw.value = d;
  }

  get routeLength() { return this.ribbonLength; }

  /** Point on the route at distance d (metres along its real geometry), clamped. */
  routePointAt(d: number): Point | null {
    const r = this.routePts;
    if (r.length < 2) return null;
    const x = Math.max(0, Math.min(this.ribbonLength, d));
    let i = 1;
    while (i < r.length - 1 && r[i].d < x) i++;
    const a = r[i - 1], b = r[i];
    const t = b.d > a.d ? (x - a.d) / (b.d - a.d) : 0;
    return [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t];
  }

  /**
   * The engine's traces along real edges: each examined edge (examine event, edge from /api/map) appears when its
   * event is applied, at the road's tier width × 1.15. "ramp": the Algorithm Lab's six-stop OKLCH ramp by the
   * settle order of the expanding node; otherwise a flat colour (drawn narrower, on top).
   */
  setTraces(traces: { model: TraceModel; color: string | "ramp"; widthScale?: number }[]) {
    for (const m of this.traceMeshes) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
    this.traceMeshes = [];
    const w = this.world;
    const ramp = buildTraceRamp("dark", SCENE.ground);
    traces.forEach(({ model, color, widthScale = 1 }, ti) => {
      const flat = color === "ramp" ? null : hexColor(color);
      const segs: Parameters<typeof ribbon>[0] = [];
      for (let i = 0; i < model.examEdge.length; i++) {
        const e = model.examEdge[i], o = e * 4, t = w.edgeTier[e];
        const tier = (typeof t === "number" ? t : 3) as 1 | 2 | 3;
        const from = model.examFrom[i];
        const rank = from >= 0 && model.settleRank[from] >= 0 ? model.settleRank[from] : 0;
        segs.push({
          x1: w.edgeXY[o], z1: w.edgeXY[o + 1], x2: w.edgeXY[o + 2], z2: w.edgeXY[o + 3], y: 0.3 + ti * 0.1,
          w: ROAD_WIDTH[tier].m * 1.15 * widthScale, minPx: 2.2 * widthScale, color: flat ?? new Color(rank, 0, 0), extra: model.examAt[i],
        });
      }
      const mat = new ShaderMaterial({
        vertexShader: TRACE_VS, fragmentShader: TRACE_FS, transparent: true, depthTest: false, side: DoubleSide,
        uniforms: {
          uMpp: { value: this.roadMat.uniforms.uMpp.value }, uPos: { value: 0 }, uAlpha: { value: flat ? 0.9 : 1 }, uFade: { value: 1 },
          uNorm: { value: 1 }, uRamp: { value: flat ? 0 : 1 }, uStops: { value: ramp.stops.map(hexColor) },
        },
      });
      const mesh = new Mesh(ribbon(segs, "aAt"), mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2 + ti * 0.1;
      this.scene.add(mesh);
      this.traceMeshes.push(mesh);
    });
  }

  /** 0..1 opacity of the algorithm traces (polish: they fade out as the Close chapter arrives). */
  setTraceOpacity(o: number) {
    for (const m of this.traceMeshes) (m.material as ShaderMaterial).uniforms.uFade.value = Math.max(0, Math.min(1, o));
  }

  /** 0..1 opacity of the lime route and its casing (polish: it fades with the descent into the 2D map). */
  setRouteOpacity(o: number) {
    const k = Math.max(0, Math.min(1, o));
    if (this.ribbonMat) this.ribbonMat.uniforms.uAlpha.value = k;
    if (this.casingMat) this.casingMat.uniforms.uAlpha.value = 0.9 * k;
  }

  /** Positions (events applied) per trace and, for ramp traces, the number of nodes settled so far. */
  setTracePos(positions: number[], settled: number[] = []) {
    this.traceMeshes.forEach((m, i) => {
      const u = (m.material as ShaderMaterial).uniforms;
      u.uPos.value = positions[i] ?? 0;
      u.uNorm.value = Math.max(1, (settled[i] ?? 1) - 1);
    });
  }

  /** Ground pick: unproject to y = 0 and return world [x, z] (no mesh raycast). */
  groundAt(clientX: number, clientY: number): Point | null {
    const r = this.canvas.getBoundingClientRect();
    this.v2.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.v2, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.v3);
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
    this.ground.geometry.dispose();
    this.flatMat.dispose();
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
