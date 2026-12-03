// 3D → 2D handoff (safeguard S3). Pure functions: the equivalent 2D MapView camera for the landing's final
// top-down view, and a measured alignment error between the three.js projection and the MapView transform.
// The formula scale = height / (2·distance·tan(fov/2)) is NOT assumed exact: alignmentError measures it.
import { PerspectiveCamera, Vector3 } from "three";
import { cameraPose, FOV_DEG, type View } from "../landing/views.ts";

export interface MapCamera { cx: number; cz: number; scale: number }
export interface Viewport { width: number; height: number }

/** 2D MapView camera (centre + CSS px per metre) that shows the same ground plane as a top-down view. */
export function mapCameraFor(view: View, vp: Viewport, fovDeg = FOV_DEG): MapCamera {
  const d = cameraPose(view, fovDeg).distance;
  return { cx: view.target[0], cz: view.target[1], scale: vp.height / (2 * d * Math.tan((fovDeg * Math.PI) / 360)) };
}

/** MapView's world → screen transform (same as MapView.toScreen, without insets). */
export function mapToScreen(cam: MapCamera, vp: Viewport, x: number, z: number): [number, number] {
  return [(x - cam.cx) * cam.scale + vp.width / 2, (z - cam.cz) * cam.scale + vp.height / 2];
}

/** A three.js camera placed exactly as the landing scene places it for `view`. */
export function threeCameraFor(view: View, vp: Viewport, fovDeg = FOV_DEG): PerspectiveCamera {
  const p = cameraPose(view, fovDeg);
  const cam = new PerspectiveCamera(fovDeg, vp.width / vp.height, Math.max(5, p.distance * 0.05), p.distance * 6 + 5000);
  cam.position.set(...p.position);
  cam.rotation.set(p.pitch, p.yaw, 0, "YXZ");
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

export interface Alignment { max: number; mean: number; count: number }

/**
 * Projects real ground points (y = 0) through `camera` and through the MapView transform for `mapCam`, and returns
 * the CSS-pixel distance between the two placements (points outside the viewport are skipped).
 */
export function alignmentError(points: [number, number][], camera: PerspectiveCamera, mapCam: MapCamera, vp: Viewport): Alignment {
  const v = new Vector3();
  let max = 0, sum = 0, count = 0;
  for (const [x, z] of points) {
    v.set(x, 0, z).project(camera);
    if (v.z < -1 || v.z > 1) continue;
    const sx = ((v.x + 1) / 2) * vp.width, sy = ((1 - v.y) / 2) * vp.height;
    if (sx < 0 || sy < 0 || sx > vp.width || sy > vp.height) continue;
    const [mx, my] = mapToScreen(mapCam, vp, x, z);
    const e = Math.hypot(sx - mx, sy - my);
    if (e > max) max = e;
    sum += e;
    count++;
  }
  return { max, mean: count ? sum / count : 0, count };
}

export const HANDOFF_MAX_ERROR_PX = 2;

export type HandoffMode = "geometric" | "crossfade";

/** Geometric handoff only when WebGL ran and the measured error is within budget; otherwise crossfade. */
export function chooseHandoff(webgl: boolean, measured: Alignment | null, reduced: boolean): HandoffMode {
  if (!webgl || reduced || !measured || measured.count === 0) return "crossfade";
  return measured.max <= HANDOFF_MAX_ERROR_PX ? "geometric" : "crossfade";
}
