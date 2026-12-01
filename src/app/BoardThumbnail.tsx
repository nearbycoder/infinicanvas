import { useState } from "react";
import { TemplateArt } from "./Diagrams";
import { boardPath, templateFor } from "./model";
import type { Board } from "./model";

export default function BoardThumbnail({ board }: { board: Board }) {
  const source =
    boardPath(board.id) + "/thumbnail?v=" + encodeURIComponent(board.updatedAt);
  const [loaded, setLoaded] = useState("");
  return (
    <div className="ic-board-preview" aria-hidden="true">
      <TemplateArt type={templateFor(board.template).id} />
      <img
        key={source}
        src={"/api" + source}
        alt=""
        loading="lazy"
        decoding="async"
        className={loaded === source ? "is-ready" : ""}
        onLoad={() => setLoaded(source)}
        onError={() => setLoaded("")}
      />
    </div>
  );
}
