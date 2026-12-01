import { CaptureUpdateAction, getCommonBounds } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  AppState,
} from "@excalidraw/excalidraw/types";

export type Camera = { x: number; y: number; zoom: number };
type API = ExcalidrawImperativeAPI;
export function readCamera(api: API): Camera {
  const { width, height, scrollX, scrollY, zoom } = api.getAppState();
  return {
    x: width / (2 * zoom.value) - scrollX,
    y: height / (2 * zoom.value) - scrollY,
    zoom: zoom.value,
  };
}
export function showCamera(api: API, camera: Camera) {
  const { width, height } = api.getAppState();
  if (
    ![camera.x, camera.y, camera.zoom].every(Number.isFinite) ||
    camera.zoom <= 0 ||
    !width ||
    !height
  )
    return;
  const zoom = Math.min(30, camera.zoom) as AppState["zoom"]["value"];
  api.updateScene({
    appState: {
      scrollX: width / (2 * zoom) - camera.x,
      scrollY: height / (2 * zoom) - camera.y,
      zoom: { value: zoom },
    },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}
export function drawingCamera(api: API): Camera | undefined {
  const elements = api.getSceneElements();
  if (!elements.length) return;
  const [x1, y1, x2, y2] = getCommonBounds(elements);
  const { width, height } = api.getAppState();
  return {
    x: x1 / 2 + x2 / 2,
    y: y1 / 2 + y2 / 2,
    zoom: Math.min(
      1,
      (width * 0.82) / Math.max(1, x2 - x1),
      (height * 0.82) / Math.max(1, y2 - y1),
    ),
  };
}
export function writeViewport(api: API, scope: string) {
  try {
    localStorage.setItem(
      "infinicanvas/camera/" + scope,
      JSON.stringify(readCamera(api)),
    );
  } catch {
    /* private windows can disable local storage */
  }
}
export function openViewport(api: API, scope: string) {
  try {
    const stored = JSON.parse(
      localStorage.getItem("infinicanvas/camera/" + scope) || "null",
    ) as Camera | null;
    if (
      stored &&
      [stored.x, stored.y, stored.zoom].every(Number.isFinite) &&
      stored.zoom > 0 &&
      stored.zoom <= 30
    ) {
      showCamera(api, stored);
      return;
    }
  } catch {
    /* Open a useful part of the drawing when preferences are unavailable. */
  }
  const fit = drawingCamera(api);
  if (!fit) return;
  if (fit.zoom >= 0.1) return showCamera(api, fit);
  // In a geographically sparse board, fitting to the native 10% minimum can
  // land on a blank midpoint. First-time visitors start at a real object.
  const first =
    api.getSceneElements().find((element) => !element.locked) ??
    api.getSceneElements()[0];
  showCamera(api, {
    x: first.x + first.width / 2,
    y: first.y + first.height / 2,
    zoom: 1,
  });
}
