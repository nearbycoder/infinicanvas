import {
  CaptureUpdateAction,
  newElementWith,
  reconcileElements,
} from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  Collaborator,
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
  SocketId,
} from "@excalidraw/excalidraw/types";
import {
  compareDraft,
  compareRevision,
  draftKey,
  readDrafts,
  writeDrafts,
  type Draft,
} from "./drafts";
import { buildTemplate } from "./templates";
import { hydrateElements } from "./hydrate";
import { openViewport, writeViewport } from "./viewport";

type Element = OrderedExcalidrawElement;
function trackElement(element: Element) {
  const { version, versionNonce, updated } = element;
  return { element, version, versionNonce, updated };
}
type TrackedElement = ReturnType<typeof trackElement>;
type Scene = { elements: Element[]; files: BinaryFiles };
type Presence = Parameters<NonNullable<ExcalidrawProps["onPointerUpdate"]>>[0];
type ServerMessage =
  | ({ type: "snapshot"; snapshotId?: string; more?: boolean } & Scene)
  | ({ type: "update" } & Scene)
  | { type: "ack"; requestId: string }
  | { type: "error"; requestId?: string; message: string }
  | { type: "leave"; peerId: SocketId }
  | {
      type: "presence";
      peerId: SocketId;
      user: { id: string; email: string };
      pointer: Presence["pointer"];
      button: Presence["button"];
      selectedElementIds: AppState["selectedElementIds"];
    };

export interface BoardCanvasProps {
  boardId: string;
  boardTitle?: string;
  readOnly: boolean;
  user: { id: string; email: string };
  template?: string;
  onStatus?: (status: string) => void;
}

export class RoomSession {
  private socket?: WebSocket;
  private readonly abort = new AbortController();
  private retryTimer?: ReturnType<typeof setTimeout>;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private snapshotDeadline?: ReturnType<typeof setTimeout>;
  private download?: { id: string; elements: Element[] };
  private cameraTimer?: ReturnType<typeof setTimeout>;
  private attempts = 0;
  private hydrated = false;
  private needsRecovery = false;
  private online = false;
  private stopped = false;
  private draftFailure = false;
  private readonly scope: string;
  // Excalidraw mutates element objects during a gesture. Keep the revision
  // separately so pointer moves on the same object are detected.
  private seen = new Map<string, TrackedElement>();
  private files = new Set<string>();
  private pending = new Map<string, Draft>();
  private toPersist = new Map<string, Draft>();
  private rejected = new Map<string, string>();
  private inFlight?: { requestId: string; items: Draft[] };
  private collaborators = new Map<SocketId, Collaborator>();
  private lastPointer = 0;
  private status = "";

  constructor(
    private api: ExcalidrawImperativeAPI,
    private props: BoardCanvasProps,
    private report: (
      status: string,
      editable: boolean,
      accessLost?: boolean,
    ) => void,
  ) {
    this.scope = `${props.user.id}/${props.boardId}`;
  }

  async start() {
    this.showStatus();
    if (!this.props.readOnly) {
      try {
        for (const item of await readDrafts(this.scope))
          this.pending.set(draftKey(item), item);
      } catch {
        this.draftFailure = true;
      }
    }
    if (this.stopped) return;
    window.addEventListener("online", this.reconnect);
    window.addEventListener("pagehide", this.flush);
    window.addEventListener("pagehide", this.saveCamera);
    void this.connect();
  }

  stop() {
    this.flush();
    this.stopped = true;
    this.abort.abort();
    clearTimeout(this.retryTimer);
    clearTimeout(this.snapshotDeadline);
    this.saveCamera();
    clearTimeout(this.deadline);
    clearTimeout(this.flushTimer);
    this.socket?.close();
    window.removeEventListener("online", this.reconnect);
    window.removeEventListener("pagehide", this.flush);
    window.removeEventListener("pagehide", this.saveCamera);
  }

  private reconnect = () => {
    if (!this.retryTimer || this.stopped) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    void this.connect();
  };

  private retry() {
    if (this.stopped || this.retryTimer) return;
    this.online = false;
    this.download = undefined;
    clearTimeout(this.snapshotDeadline);
    clearTimeout(this.deadline);
    this.inFlight = undefined;
    if (this.collaborators.size) {
      this.collaborators.clear();
      this.api.updateScene({ collaborators: new Map() });
    }
    this.attempts++;
    this.showStatus();
    const delay =
      Math.min(15000, 500 * 2 ** Math.min(5, this.attempts - 1)) +
      Math.random() * 200;
    this.retryTimer = setTimeout(this.reconnect, delay);
  }

  private accessLost() {
    this.persist();
    this.stopped = true;
    this.status = "Access changed";
    this.report(this.status, false, true);
    clearTimeout(this.deadline);
    clearTimeout(this.flushTimer);
    this.socket?.close();
  }

  private async connect() {
    try {
      const result = await fetch(
        `/api/boards/${encodeURIComponent(this.props.boardId)}/socket-ticket`,
        {
          method: "POST",
          credentials: "same-origin",
          signal: this.abort.signal,
        },
      );
      if (this.stopped) return;
      if ([401, 403, 404].includes(result.status)) return this.accessLost();
      if (!result.ok) throw new Error("Connection unavailable");
      const { url } = (await result.json()) as { url: string };
      if (this.stopped) return;
      const target = new URL(url);
      target.searchParams.set("sync", "2");
      const socket = new WebSocket(target);
      this.socket = socket;
      this.snapshotDeadline = setTimeout(() => socket.close(), 20000);
      socket.onmessage = (event) => {
        if (this.stopped || socket !== this.socket) return;
        let message: ServerMessage | undefined;
        try {
          message = JSON.parse(event.data) as ServerMessage;
          if (message.type === "snapshot") this.needsRecovery = false;
          if (!this.needsRecovery) this.receive(message);
        } catch {
          if (message?.type === "snapshot") {
            // A permanent bad snapshot cannot be fixed by reconnecting. Keep
            // the socket available for a replacement snapshot from History.
            clearTimeout(this.deadline);
            this.online = true;
            this.needsRecovery = true;
            this.showStatus();
            this.api.setToast({
              message:
                "This drawing could not be loaded. Open History to restore a saved version.",
              duration: 9000,
            });
          } else {
            this.api.setToast({
              message: "The board could not load an update. Reconnecting…",
            });
            socket.close();
          }
        }
      };
      socket.onclose = (event) => {
        if (this.stopped || socket !== this.socket) return;
        if ([4401, 4403, 4404, 4410].includes(event.code)) this.accessLost();
        else this.retry();
      };
    } catch {
      this.retry();
    }
  }

  private showStatus() {
    if (this.stopped) return;
    let status = this.props.readOnly ? "Connected" : "Saved";
    if (this.rejected.size) status = "Unsynced edits";
    else if (this.online && this.pending.size) status = "Saving…";
    else if (!this.online)
      status = this.attempts
        ? this.pending.size
          ? "Offline · edits pending"
          : "Reconnecting…"
        : "Connecting…";
    if (this.pending.size && this.draftFailure && !this.online)
      status = "Offline · keep this tab open";
    if (this.download) status = "Loading drawing…";
    if (this.needsRecovery && this.online)
      status = "Connected · drawing needs recovery";
    if (this.status !== status) {
      this.status = status;
      this.report(
        status,
        this.hydrated && !this.props.readOnly && !this.needsRecovery,
      );
    }
  }

  private capture(element: Element) {
    this.seen.set(element.id, trackElement(element));
  }

  private addFiles(files: BinaryFiles) {
    const additions = Object.values(files).filter(
      (file) => !this.files.has(file.id),
    );
    if (additions.length) {
      for (const file of additions) this.files.add(file.id);
      this.api.addFiles(additions);
    }
  }

  private apply(elements: Element[], files: BinaryFiles) {
    if (this.hydrated)
      this.changed(
        this.api.getSceneElementsIncludingDeleted(),
        this.api.getFiles(),
      );
    this.addFiles(files);
    // Echoes of our own packets need no redraw and must not interrupt drawing.
    const incoming = new Map<string, TrackedElement>();
    for (const element of elements) {
      const current = incoming.get(element.id) ?? this.seen.get(element.id);
      if (!current || compareRevision(element, current) > 0)
        incoming.set(element.id, trackElement(element));
    }
    if (!incoming.size) return;
    const changed = Array.from(incoming.values(), ({ element }) => element);
    const state = this.api.getAppState();
    const merged = reconcileElements(
      this.api.getSceneElementsIncludingDeleted(),
      changed as unknown as Parameters<typeof reconcileElements>[1],
      {
        ...state,
        newElement: null,
        resizingElement: null,
        editingTextElement: null,
      },
    );
    // Native reconciliation repairs colliding layer indices and, in doing so,
    // increments the element revision. Keep the repaired ordering while
    // preserving the revision accepted by the room for the next remote edit.
    const ordered = merged.map((element) => {
      const source = incoming.get(element.id) ?? this.seen.get(element.id);
      if (source && compareRevision(element, source) !== 0) {
        const { version, versionNonce, updated } = source;
        element = { ...element, version, versionNonce, updated };
      }
      this.capture(element);
      return element;
    });
    this.api.updateScene({
      elements: ordered,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }

  private receive(message: ServerMessage) {
    if (message.type === "ack") {
      if (this.inFlight?.requestId !== message.requestId) return;
      this.ack(this.inFlight.items);
      this.inFlight = undefined;
      clearTimeout(this.deadline);
      this.flush();
      return;
    }
    if (message.type === "error") {
      if (
        this.inFlight &&
        (!message.requestId || message.requestId === this.inFlight.requestId)
      ) {
        for (const item of this.inFlight.items)
          this.rejected.set(draftKey(item), message.message);
        this.inFlight = undefined;
        clearTimeout(this.deadline);
      }
      this.api.setToast({ message: message.message, duration: 7000 });
      this.flush();
      return;
    }
    if (message.type === "presence" || message.type === "leave") {
      if (message.type === "leave") this.collaborators.delete(message.peerId);
      else
        this.collaborators.set(message.peerId, {
          id: message.user.id,
          socketId: message.peerId,
          username: message.user.email,
          pointer: message.pointer,
          button: message.button,
          selectedElementIds: message.selectedElementIds,
        });
      this.api.updateScene({ collaborators: new Map(this.collaborators) });
      return;
    }
    if (message.type === "snapshot" && message.snapshotId) {
      clearTimeout(this.snapshotDeadline);
      if (this.download?.id !== message.snapshotId) {
        this.download = { id: message.snapshotId, elements: [] };
      }
      // Excalidraw keeps all scene elements on the device. Accumulate their
      // native objects once, then reconcile at the end (a sort per page would
      // be quadratic). Images enter the editor's content-addressed cache as
      // each bounded page arrives.
      for (const element of message.elements)
        this.download.elements.push(element);
      this.addFiles(message.files);
      for (const file of Object.values(message.files)) {
        if (this.pending.has(`file/${file.id}`))
          this.ack([{ kind: "file", data: file }]);
      }
      if (message.more) {
        this.showStatus();
        this.socket?.send(
          JSON.stringify({
            type: "snapshot-next",
            snapshotId: message.snapshotId,
          }),
        );
        this.snapshotDeadline = setTimeout(() => this.socket?.close(), 20000);
        return;
      }
      message = {
        type: "snapshot",
        elements: this.download.elements,
        files: {},
      };
      this.download = undefined;
    }
    const { files } = message;
    const { elements, skipped } = hydrateElements(message.elements);
    if (skipped)
      this.api.setToast({
        message: `${skipped} damaged ${skipped === 1 ? "shape was" : "shapes were"} skipped. You can recover an earlier drawing from History.`,
        duration: 7000,
      });
    const initial = message.type === "snapshot" && !this.hydrated;
    if (message.type === "snapshot") {
      clearTimeout(this.snapshotDeadline);
      this.attempts = 0;
      this.online = true;
    }
    const confirmed: Draft[] = [];
    for (const element of elements) {
      const draft = this.pending.get(`element/${element.id}`);
      if (
        draft?.kind === "element" &&
        compareRevision(element, draft.data) >= 0
      )
        confirmed.push({ kind: "element", data: element });
    }
    for (const file of Object.values(files))
      if (this.pending.has(`file/${file.id}`))
        confirmed.push({ kind: "file", data: file });
    this.ack(confirmed);
    this.apply(elements, files);
    if (initial) {
      if (
        !message.elements.length &&
        !this.seen.size &&
        !this.pending.size &&
        !this.props.readOnly
      ) {
        for (const element of buildTemplate(this.props.template))
          this.queue({ kind: "element", data: element });
      }
      const local: Scene = { elements: [], files: {} };
      for (const draft of this.pending.values()) {
        if (draft.kind === "element") local.elements.push(draft.data);
        else local.files[draft.data.id] = draft.data;
      }
      this.apply(local.elements, local.files);
      this.hydrated = true;
      openViewport(this.api, this.scope);
    }
    this.flush();
  }

  cameraChanged() {
    if (this.hydrated && !this.stopped) {
      clearTimeout(this.cameraTimer);
      this.cameraTimer = setTimeout(this.saveCamera, 200);
    }
  }

  private saveCamera = () => {
    clearTimeout(this.cameraTimer);
    if (this.hydrated) writeViewport(this.api, this.scope);
  };

  private ack(items: Draft[]) {
    for (const item of items) {
      const key = draftKey(item);
      const draft = this.pending.get(key);
      if (!draft || compareDraft(item, draft) < 0) continue;
      this.pending.delete(key);
      this.rejected.delete(key);
      this.toPersist.delete(key);
    }
    if (items.length)
      void writeDrafts(this.scope, items, true).catch(() => {
        this.draftFailure = true;
      });
  }

  private queue(item: Draft) {
    const key = draftKey(item);
    this.pending.set(key, item);
    this.toPersist.set(key, item);
  }

  changed(elements: readonly Element[], files: BinaryFiles) {
    if (
      this.stopped ||
      this.needsRecovery ||
      !this.hydrated ||
      this.props.readOnly
    )
      return;
    const changed: Draft[] = [];
    const present = new Set<string>();
    const replacements = new Map<string, Element>();
    for (let element of elements) {
      present.add(element.id);
      const previous = this.seen.get(element.id);
      if (previous && compareRevision(element, previous) === 0) continue;
      if (previous && compareRevision(element, previous) < 0) {
        // File import may replace a shape with an older version of the same ID.
        element = newElementWith(
          { ...element, version: previous.version },
          {},
          true,
        );
        replacements.set(element.id, element);
      }
      this.capture(element);
      changed.push({ kind: "element", data: { ...element } });
    }
    if (replacements.size)
      this.api.updateScene({
        elements: elements.map((other) => replacements.get(other.id) ?? other),
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    // A native scene import replaces its elements. Publish deletions for any
    // removed shapes so they disappear from already-connected editors too.
    for (const [id, { element }] of this.seen) {
      if (present.has(id) || element.isDeleted) continue;
      const deleted = newElementWith(element, { isDeleted: true });
      this.capture(deleted);
      changed.push({ kind: "element", data: deleted });
    }
    const attached = new Set(
      elements.flatMap((element) =>
        element.type === "image" && !element.isDeleted ? [element.fileId] : [],
      ),
    );
    for (const file of Object.values(files)) {
      if (this.files.has(file.id) || !attached.has(file.id)) continue;
      this.files.add(file.id);
      changed.push({ kind: "file", data: file });
    }
    if (!changed.length) return;
    const removedImages = changed.flatMap((item) =>
      item.kind === "element" &&
      item.data.type === "image" &&
      item.data.isDeleted &&
      item.data.fileId
        ? [item.data.fileId]
        : [],
    );
    if (removedImages.length) {
      const liveFiles = new Set(
        elements.flatMap((el) =>
          el.type === "image" && !el.isDeleted && el.fileId ? [el.fileId] : [],
        ),
      );
      const unused = removedImages.flatMap((id) => {
        const draft = this.pending.get(`file/${id}`);
        return draft && !liveFiles.has(id) ? [draft] : [];
      });
      this.ack(unused);
      // Native undo may subsequently reintroduce the reference.
      for (const item of unused) this.files.delete(item.data.id);
    }
    this.rejected.clear();
    for (const item of changed) this.queue(item);
    this.showStatus();
    this.flushTimer ??= setTimeout(this.flush, 80);
  }

  pointer({ pointer, button }: Presence) {
    if (
      !this.online ||
      this.socket?.readyState !== WebSocket.OPEN ||
      performance.now() - this.lastPointer < 60
    )
      return;
    this.lastPointer = performance.now();
    this.socket.send(
      JSON.stringify({
        type: "presence",
        pointer,
        button,
        selectedElementIds: this.api.getAppState().selectedElementIds,
      }),
    );
  }

  private persist() {
    const items = Array.from(this.toPersist.values());
    this.toPersist.clear();
    if (items.length)
      void writeDrafts(this.scope, items).catch(() => {
        this.draftFailure = true;
        this.showStatus();
      });
  }

  private flush = () => {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.persist();
    this.showStatus();
    if (
      this.stopped ||
      !this.online ||
      this.inFlight ||
      this.socket?.readyState !== WebSocket.OPEN
    )
      return;
    const packet: Scene = { elements: [], files: {} };
    const items: Draft[] = [];
    let bytes = 0;
    let fileCount = 0;
    for (const [key, item] of this.pending) {
      if (this.rejected.has(key)) continue;
      const size = new Blob([JSON.stringify(item.data)]).size;
      const tooLarge =
        item.kind === "element"
          ? size > 512 * 1024
          : item.data.dataURL.length >
            Math.ceil((2 * 1024 * 1024) / 3) * 4 + 100;
      if (tooLarge) {
        const message =
          item.kind === "element"
            ? "A shape exceeds the 512 KiB sync limit. Split it into smaller shapes."
            : "An image exceeds 2 MiB. Replace it with a smaller image.";
        this.rejected.set(key, message);
        this.api.setToast({ message, duration: 7000 });
        continue;
      }
      if (
        items.length &&
        (bytes + size > 3.8 * 1024 * 1024 ||
          items.length >= 160 ||
          (item.kind === "file" && fileCount >= 100))
      )
        break;
      bytes += size;
      items.push(item);
      if (item.kind === "file") {
        packet.files[item.data.id] = item.data;
        fileCount++;
      } else packet.elements.push(item.data);
    }
    this.showStatus();
    if (!items.length) return;
    const requestId = crypto.randomUUID();
    this.inFlight = { requestId, items };
    this.socket.send(JSON.stringify({ type: "update", requestId, ...packet }));
    this.deadline = setTimeout(() => this.socket?.close(), 20000);
  };
}
