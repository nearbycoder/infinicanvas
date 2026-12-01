import { useId, type ReactNode } from "react";
import type { TemplateId } from "./model";

const surface = "var(--ic-surface)";
const accent = "var(--ic-accent)";
const ink = "var(--ic-ink)";
const line = "var(--sample-stroke)";
const soft = "var(--sample-accent)";
const companion = "var(--sample-companion)";
const note = "var(--sample-note)";

export function TemplateArt({ type }: { type: TemplateId }) {
  return (
    <div
      className={`ic-art ic-art-${type} ic-template-print`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 180 96"
        fill="none"
        stroke="var(--print-ink)"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {type === "blank" && (
          <g transform="rotate(-8 90 47)">
            <rect
              x="71"
              y="18"
              width="46"
              height="57"
              rx="3"
              fill="var(--print-tone)"
            />
            <rect x="61" y="24" width="46" height="55" rx="3" fill={surface} />
            <path d="M77 51h14m-7-7v14" />
          </g>
        )}
        {type === "flowchart" && (
          <g>
            <path d="M43 43h17q5 0 5-5V25q0-4 5-4h17m30 0h13q5 0 5 5v29m-27 15h-9q-5 0-5-5V50" />
            <rect
              x="17"
              y="32"
              width="35"
              height="23"
              rx="11.5"
              fill="var(--print-tone)"
            />
            <rect x="84" y="11" width="34" height="21" rx="4" fill={surface} />
            <path d="m95 33 16 12-16 12-16-12Z" fill="var(--print-tone)" />
            <rect
              x="113"
              y="55"
              width="43"
              height="26"
              rx="5"
              fill="var(--print-tone)"
            />
            <path d="m127 68 4 4 8-9" />
          </g>
        )}
        {type === "mindmap" && (
          <g>
            <path d="M65 47c-15 0-11-24-26-24m26 24c-10 0-12 22-29 22m78-22c15 0 9-26 26-26m-26 26h27m-27 0c16 0 10 23 28 23" />
            <rect
              x="61"
              y="34"
              width="58"
              height="27"
              rx="13"
              fill="var(--print-tone)"
            />
            <path d="M77 47h26" />
            <rect x="19" y="16" width="29" height="14" rx="7" fill={surface} />
            <rect
              x="17"
              y="61"
              width="32"
              height="16"
              rx="8"
              fill="var(--print-tone)"
            />
            <rect x="137" y="13" width="26" height="15" rx="7" fill={surface} />
            <rect
              x="140"
              y="40"
              width="23"
              height="14"
              rx="6"
              fill="var(--print-tone)"
            />
            <rect x="137" y="62" width="30" height="16" rx="8" fill={surface} />
          </g>
        )}
        {type === "kanban" && (
          <g transform="rotate(-3 90 48)">
            {[26, 72, 118].map((x, i) => (
              <g key={x}>
                <rect
                  x={x}
                  y="13"
                  width="37"
                  height="69"
                  rx="4"
                  fill={surface}
                />
                <path d={`M${x + 1} 27h35`} />
                <path d={`M${x + 7} 20h11`} />
                <rect
                  x={x + 5}
                  y="33"
                  width="27"
                  height={i === 1 ? 23 : 15}
                  rx="2"
                  fill="var(--print-tone)"
                />
                {i !== 1 && (
                  <rect
                    x={x + 5}
                    y="54"
                    width="27"
                    height="17"
                    rx="2"
                    fill={i === 2 ? "var(--print-tone)" : surface}
                  />
                )}
              </g>
            ))}
          </g>
        )}
        {type === "architecture" && (
          <g>
            <path d="M90 33v14m-50 11v-6q0-5 5-5h90q5 0 5 5v6m-50-11v11" />
            <rect
              x="62"
              y="12"
              width="56"
              height="24"
              rx="4"
              fill="var(--print-tone)"
            />
            <circle
              cx="71"
              cy="24"
              r="2"
              fill="var(--print-ink)"
              stroke="none"
            />
            <path d="M79 24h25" />
            <rect x="22" y="58" width="36" height="24" rx="3" fill={surface} />
            <path d="m30 70 4-4m-4 4 4 4m8-8 4 4-4 4" />
            <rect
              x="72"
              y="58"
              width="36"
              height="24"
              rx="3"
              fill="var(--print-tone)"
            />
            <path d="M80 67h20m-20 6h11" />
            <path d="M123 62c0-8 33-8 33 0v14c0 8-33 8-33 0Z" fill={surface} />
            <path d="M123 62c0 8 33 8 33 0" />
          </g>
        )}
      </svg>
    </div>
  );
}

function Node({
  x,
  y,
  w,
  label,
  fill = surface,
  round = false,
  emblem,
}: {
  x: number;
  y: number;
  w: number;
  label: string;
  fill?: string;
  round?: boolean;
  emblem?: ReactNode;
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        width={w}
        height="53"
        rx={round ? 26.5 : 8}
        fill={fill}
        stroke={line}
        strokeWidth="1.8"
      />
      {emblem && (
        <g
          transform="translate(18 17)"
          fill="none"
          stroke={ink}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {emblem}
        </g>
      )}
      <text className="sample-node-label" x={w / 2 + (emblem ? 11 : 0)} y="33">
        {label}
      </text>
    </g>
  );
}

function Cursor({ x, y, name }: { x: number; y: number; name: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path
        d="m0 0 5.2 23 4.3-8.7 8.8-2.1Z"
        fill={accent}
        stroke={surface}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <rect x="14" y="17" width="51" height="25" rx="8" fill={accent} />
      <text x="39.5" y="34" className="sample-cursor">
        {name}
      </text>
    </g>
  );
}

function Selection({
  x,
  y,
  w,
  h,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
}) {
  return (
    <g transform={`translate(${x} ${y})`} stroke={accent} strokeWidth="1.35">
      <rect width={w} height={h} fill="none" />
      {[
        [0, 0],
        [w, 0],
        [0, h],
        [w, h],
      ].map(([cx, cy]) => (
        <rect
          key={cx + "-" + cy}
          x={cx - 3}
          y={cy - 3}
          width="6"
          height="6"
          rx="0.7"
          fill={surface}
        />
      ))}
    </g>
  );
}

function Sticky({
  x,
  y,
  rotate,
  lines,
}: {
  x: number;
  y: number;
  rotate: number;
  lines: string[];
}) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate} 64 49)`}>
      <path d="M3 4h127v82l-15 18H3Z" fill="var(--ic-ink)" opacity=".1" />
      <path
        d="M0 0h127v82l-15 18H0Z"
        fill={note}
        stroke="var(--sample-note-edge)"
        strokeWidth="1.3"
      />
      <path
        d="M112 100V82h15"
        fill="var(--sample-fold)"
        stroke="var(--sample-note-edge)"
        strokeWidth="1.3"
      />
      {lines.map((text, i) => (
        <text className="sample-hand" x="13" y={28 + i * 23} key={text}>
          {text}
        </text>
      ))}
    </g>
  );
}

function Flow({ arrow }: { arrow: string }) {
  return (
    <>
      <g className="sample-wires" markerEnd={arrow}>
        <path d="M161 121h51q10 0 10 10v33q0 9 9 9h24" />
        <path d="M412 173h44q9 0 9 9v25" />
        <path d="M467 285v37q0 9-9 9h-66" />
        <path
          d="M528 245h32q9 0 9-9v-75q0-9-9-9h-65q-9 0-9-9v-10"
          strokeDasharray="5 6"
        />
        <path d="M443 105h-93q-9 0-9 9v30" strokeDasharray="5 6" />
      </g>
      <Node x={31} y={95} w={130} label="Find an idea" fill={companion} round />
      <Node
        x={256}
        y={147}
        w={157}
        label="Prototype"
        fill={soft}
        emblem={
          <>
            <path d="m1 13 12-12 4 4L5 17l-5 1Z" />
            <path d="m10 4 4 4" />
          </>
        }
      />
      <Selection x={252} y={143} w={165} h={61} />
      <path
        d="m467 205 63 40-63 41-63-41Z"
        fill={surface}
        stroke={line}
        strokeWidth="1.8"
      />
      <text x="467" y="251" className="sample-node-label">
        Ready?
      </text>
      <Node x={440} y={78} w={92} label="Refine" fill={surface} />
      <Node
        x={250}
        y={305}
        w={140}
        label="Launch"
        fill={companion}
        round
        emblem={<path d="m1 10 5 5L17 3" />}
      />
      <text x="481" y="313" className="sample-annotation">
        yes
      </text>
      <text x="579" y="195" className="sample-annotation">
        no
      </text>
      <Sticky
        x={64}
        y={216}
        rotate={-8}
        lines={["Start small.", "Test with", "real people."]}
      />
      <g className="sample-loose-wire">
        <path d="M169 208q9-32 36-31m-8-5 10 5-7 7" />
      </g>
      <Cursor x={396} y={194} name="Mira" />
    </>
  );
}

function MindMap() {
  return (
    <>
      <g className="sample-wires">
        <path d="M231 181c-76 0-34-79-95-79m95 79c-72 0-32 66-93 66M403 181c77 0 36-78 102-78m-102 78c83 0 36 69 100 69" />
      </g>
      <Node x={29} y={76} w={122} label="People" fill={companion} round />
      <Node x={33} y={223} w={121} label="Research" round />
      <Node x={224} y={155} w={185} label="Product discovery" fill={soft} />
      <Selection x={220} y={151} w={193} h={61} />
      <Node x={469} y={77} w={123} label="Signals" round />
      <Node
        x={468}
        y={224}
        w={137}
        label="Experiments"
        fill={companion}
        round
      />
      <g className="sample-loose-wire">
        <path d="M119 285q4 23 60 31m-8-8 10 9-12 5" />
      </g>
      <text x="193" y="324" className="sample-annotation large">
        What have we learned?
      </text>
      <Cursor x={395} y={195} name="Mira" />
    </>
  );
}

function Kanban() {
  const columns = [
    { name: "To do", fill: soft, cards: ["Launch brief", "Design review"] },
    { name: "In progress", fill: note, cards: ["Test prototype"] },
    {
      name: "Done",
      fill: companion,
      cards: ["Talk to users", "Kickoff notes"],
    },
  ];
  return (
    <>
      {columns.map(({ name, fill, cards }, i) => {
        const x = 28 + i * 197;
        return (
          <g key={name} transform={`translate(${x} 73)`}>
            <rect
              width="178"
              height="236"
              rx="11"
              fill={surface}
              stroke={line}
              strokeWidth="1.5"
            />
            <circle cx="18" cy="27" r="5" fill={fill} stroke={line} />
            <text x="31" y="33" className="sample-lane-title">
              {name}
            </text>
            <path d="M1 51h176" stroke={line} opacity=".45" />
            {cards.map((card, j) => (
              <g transform={`translate(10 ${66 + j * 76})`} key={card}>
                <rect
                  width="158"
                  height="61"
                  rx="6"
                  fill={fill}
                  stroke={line}
                  strokeWidth="1.35"
                />
                <text x="10" y="26" className="sample-task">
                  {card}
                </text>
                <path
                  d="M11 42h34m6 0h10"
                  stroke={line}
                  strokeWidth="2"
                  opacity=".5"
                  strokeLinecap="round"
                />
              </g>
            ))}
          </g>
        );
      })}
      <Selection x={232} y={136} w={164} h={67} />
      <Cursor x={375} y={193} name="Mira" />
    </>
  );
}

type DemoKind = "flowchart" | "mindmap" | "kanban";

function PocketDiagram({ mode, arrow }: { mode: DemoKind; arrow: string }) {
  if (mode === "flowchart")
    return (
      <>
        <g className="sample-wires" markerEnd={arrow}>
          <path d="M139 45h62" />
          <path d="M267 72v29" />
          <path d="M267 169v26q0 8-8 8h-66" />
          <path d="M316 135h32q8 0 8-8V74q0-8-8-8h-7" strokeDasharray="5 5" />
        </g>
        <Node
          x={15}
          y={19}
          w={122}
          label="Find an idea"
          round
          fill={companion}
        />
        <Node x={204} y={19} w={132} label="Prototype" fill={soft} />
        <Selection x={200} y={15} w={140} h={61} />
        <path
          d="m267 103 51 32-51 33-51-33Z"
          fill={surface}
          stroke={line}
          strokeWidth="1.8"
        />
        <text x="267" y="140" className="sample-node-label">
          Ready?
        </text>
        <Node x={72} y={177} w={118} label="Launch" round fill={companion} />
        <text className="sample-annotation" x="276" y="197">
          yes
        </text>
        <text className="sample-annotation" x="328" y="115">
          no
        </text>
        <g transform="rotate(-5 84 125)">
          <rect
            x="28"
            y="99"
            width="110"
            height="52"
            fill={note}
            stroke="var(--sample-note-edge)"
          />
          <text className="sample-hand" x="39" y="132">
            Test early.
          </text>
        </g>
        <path
          className="sample-loose-wire"
          d="M144 115q16-32 38-43m-9-1 12-2-4 11"
        />
      </>
    );
  if (mode === "mindmap")
    return (
      <>
        <g className="sample-wires">
          <path d="M128 116c-42 0-4-65-52-65m177 65c42 0 4-65 51-65m-176 68c-42 0-4 65-52 65m177-65c42 0 4 65 51 65" />
        </g>
        <Node x={12} y={15} w={114} label="People" fill={companion} round />
        <Node x={256} y={15} w={111} label="Signals" round />
        <Node x={97} y={92} w={185} label="Product discovery" fill={soft} />
        <Selection x={93} y={88} w={193} h={61} />
        <Node x={12} y={174} w={115} label="Research" round />
        <Node
          x={230}
          y={174}
          w={140}
          label="Experiments"
          fill={companion}
          round
        />
      </>
    );
  return (
    <>
      {[
        {
          name: "To do",
          fill: soft,
          cards: [
            ["Launch", "brief"],
            ["Design", "review"],
          ],
        },
        { name: "In progress", fill: note, cards: [["Test", "prototype"]] },
        {
          name: "Done",
          fill: companion,
          cards: [["Talk to users"], ["Kickoff", "notes"]],
        },
      ].map(({ name, fill, cards }, i) => (
        <g key={name} transform={`translate(${8 + i * 123} 18)`}>
          <rect
            width="115"
            height="210"
            rx="8"
            fill={surface}
            stroke={line}
            strokeWidth="1.4"
          />
          <text x="9" y="27" className="sample-task">
            {name}
          </text>
          <path d="M0 39h115" stroke={line} opacity=".45" />
          {cards.map((lines, j) => (
            <g key={lines[0]} transform={`translate(7 ${52 + j * 67})`}>
              <rect width="101" height="56" rx="5" fill={fill} stroke={line} />
              {lines.map((text, k) => (
                <text key={text} x="8" y={23 + k * 18} className="sample-task">
                  {text}
                </text>
              ))}
            </g>
          ))}
        </g>
      ))}
    </>
  );
}

export function DemoDiagram({ mode }: { mode: DemoKind }) {
  return (
    <>
      <DemoStage mode={mode} compact={false} />
      <DemoStage mode={mode} compact />
    </>
  );
}

function DemoStage({ mode, compact }: { mode: DemoKind; compact: boolean }) {
  const marker = useId().replaceAll(":", "");
  const descriptions = {
    flowchart:
      "An idea leads to a prototype, a readiness decision, and either a launch or another round of refinement.",
    mindmap:
      "A product discovery map connects people, research, signals, and experiments.",
    kanban: "Launch tasks organized into To do, In progress, and Done.",
  };
  return (
    <svg
      className={
        "ic-sample-svg " + (compact ? "sample-compact" : "sample-wide")
      }
      viewBox={compact ? "0 0 380 246" : "0 43 640 337"}
      role="img"
      aria-label={descriptions[mode]}
    >
      <defs>
        <marker
          id={marker}
          viewBox="0 0 12 12"
          refX="9"
          refY="6"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path
            d="m2 1.5 7 4.5-7 4.5"
            fill="none"
            stroke={line}
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </marker>
      </defs>
      {compact ? (
        <PocketDiagram mode={mode} arrow={`url(#${marker})`} />
      ) : mode === "flowchart" ? (
        <Flow arrow={`url(#${marker})`} />
      ) : mode === "mindmap" ? (
        <MindMap />
      ) : (
        <Kanban />
      )}
    </svg>
  );
}
