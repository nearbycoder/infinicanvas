import { useEffect, useMemo, useRef, useState } from "react";
import {
  Excalidraw,
  FONT_FAMILY,
  MainMenu,
  useHandleLibrary,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { personalLibrary } from "./library";
import { RoomSession, type BoardCanvasProps } from "./room";
import Navigator from "./Navigator";
import { useTheme } from "../theme/ThemeProvider";
import "./editor.css";

function Canvas(props: BoardCanvasProps) {
  const { resolvedMode } = useTheme();
  const { boardId, user, readOnly, template, onStatus } = props;
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [editable, setEditable] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const session = useRef<RoomSession | null>(null);
  const report = useRef(onStatus);
  report.current = onStatus;
  const library = useMemo(() => personalLibrary(user.id), [user.id]);
  useHandleLibrary({ excalidrawAPI: api, adapter: library });

  useEffect(() => {
    if (!api) return;
    const connection = new RoomSession(
      api,
      { boardId, user, readOnly, template },
      (status, canEdit, lost) => {
        setEditable(canEdit);
        setAccessLost(Boolean(lost));
        report.current?.(status);
      },
    );
    session.current = connection;
    // Wait for Excalidraw to finish its own scene initialization before the
    // room hydrates it. A fast snapshot must not be overwritten by startup.
    let unsubscribe: (() => void) | undefined;
    if (api.getAppState().isLoading) {
      unsubscribe = api.onChange(() => {
        unsubscribe?.();
        void connection.start();
      });
    } else {
      void connection.start();
    }
    return () => {
      unsubscribe?.();
      connection.stop();
      session.current = null;
    };
  }, [api, boardId, user.id, user.email, readOnly, template]);

  const changed = useMemo<NonNullable<ExcalidrawProps["onChange"]>>(
    () => (elements, _state, files) =>
      session.current?.changed(elements, files),
    [],
  );
  const pointer = useMemo<NonNullable<ExcalidrawProps["onPointerUpdate"]>>(
    () => (payload) => session.current?.pointer(payload),
    [],
  );
  return (
    <div className="board-drawing-surface">
      <Excalidraw
        name={props.boardTitle}
        theme={resolvedMode}
        excalidrawAPI={setApi}
        viewModeEnabled={!editable}
        onChange={changed}
        onPointerUpdate={pointer}
        onScrollChange={() => session.current?.cameraChanged()}
        isCollaborating
        aiEnabled={false}
        initialData={{
          appState: {
            currentItemFontFamily: FONT_FAMILY.Helvetica,
            currentItemRoughness: 0,
            currentItemStrokeColor: "#30344a",
          },
        }}
        UIOptions={{
          canvasActions: {
            changeViewBackgroundColor: false,
            loadScene: editable,
            clearCanvas: editable,
            toggleTheme: false,
          },
        }}
      >
        <MainMenu>
          {editable && <MainMenu.DefaultItems.LoadScene />}
          <MainMenu.DefaultItems.SaveToActiveFile />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.Separator />
          {editable && (
            <MainMenu.Item
              onSelect={() =>
                api?.updateScene({
                  appState: { openDialog: { name: "ttd", tab: "mermaid" } },
                })
              }
            >
              Insert Mermaid diagram
            </MainMenu.Item>
          )}
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.CommandPalette />
          <MainMenu.DefaultItems.Help />
          {editable && <MainMenu.DefaultItems.ClearCanvas />}
        </MainMenu>
      </Excalidraw>
      {api && !accessLost && <Navigator api={api} />}
      {accessLost && (
        <div className="board-access-message" role="alert">
          <div>
            <strong>Your access to this board changed.</strong>
            <p>Reload to check your current permissions.</p>
            <button type="button" onClick={() => window.location.reload()}>
              Reload board
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function BoardCanvas(props: BoardCanvasProps) {
  return (
    <Canvas
      key={`${props.boardId}/${props.user.id}/${props.readOnly}`}
      {...props}
    />
  );
}
