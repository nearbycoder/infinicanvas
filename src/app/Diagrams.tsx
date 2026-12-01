import { useId } from "react";
import type { TemplateId } from "./model";

export function TemplateArt({ type }: { type: TemplateId }) {
  return (
    <div className={`ic-art ic-art-${type}`} aria-hidden="true">
      <svg
        viewBox="0 0 180 96"
        fill="none"
        stroke="#52615a"
        strokeWidth="1.65"
        strokeLinejoin="round"
      >
        {type === "blank" && (
          <g>
            <rect
              x="65"
              y="21"
              width="50"
              height="54"
              rx="8"
              fill="#fafbf7"
              stroke="#abb3a7"
              strokeDasharray="3 3"
            />
            <path d="M90 38v20M80 48h20" stroke="#71816e" strokeWidth="2.7" />
          </g>
        )}
        {type === "flowchart" && (
          <g>
            <path d="M90 29v13M49 61v-9h82v9" />
            <rect x="71" y="13" width="38" height="17" rx="8" fill="#d0e8b3" />
            <path d="m90 37 18 11-18 11-18-11Z" fill="#f6f6e8" />
            <rect x="29" y="61" width="39" height="18" rx="4" fill="#b8d3a6" />
            <rect x="112" y="61" width="39" height="18" rx="4" fill="#f7f9ef" />
            <path d="M81 21h17M39 70h18m66 0h17" opacity=".6" />
          </g>
        )}
        {type === "mindmap" && (
          <g>
            <path d="M63 49c-13 0-13-19-28-19m28 19c-12 0-15 18-26 18m75-18c15 0 12-21 28-21m-28 21c15 0 14 19 28 19" />
            <rect x="61" y="36" width="54" height="25" rx="8" fill="#cdbaf2" />
            <path d="M75 49h25" />
            <rect x="17" y="21" width="34" height="16" rx="8" fill="#f6f0fd" />
            <rect x="19" y="60" width="33" height="16" rx="8" fill="#ded1ef" />
            <rect x="129" y="19" width="35" height="17" rx="8" fill="#e3d7f7" />
            <rect x="129" y="60" width="35" height="16" rx="8" fill="#f7f1fc" />
          </g>
        )}
        {type === "kanban" && (
          <g>
            {[26, 73, 120].map((x, i) => (
              <g key={x}>
                <rect
                  x={x}
                  y="18"
                  width="34"
                  height="59"
                  rx="4"
                  fill={["#f9efe4", "#faf5ed", "#faf5ed"][i]}
                />
                <path d={`M${x + 1} 31h32`} />
                <rect
                  x={x + 5}
                  y="38"
                  width="24"
                  height="10"
                  rx="2"
                  fill={["#efc29b", "#f2d2a3", "#d2dfba"][i]}
                />
                {i !== 2 && (
                  <rect
                    x={x + 5}
                    y="54"
                    width="24"
                    height="10"
                    rx="2"
                    fill={i === 0 ? "#f5dab6" : "#f5e7ce"}
                  />
                )}
              </g>
            ))}
          </g>
        )}
        {type === "architecture" && (
          <g>
            <path d="M86 31v11m-45 19V46h93v15" />
            <rect x="64" y="12" width="47" height="21" rx="4" fill="#bed8e9" />
            <rect x="22" y="61" width="40" height="19" rx="3" fill="#e6f1fa" />
            <rect x="69" y="61" width="39" height="19" rx="3" fill="#cbdde9" />
            <path d="M88 46v15" />
            <path d="M119 63c0-7 32-7 32 0v12c0 7-32 7-32 0Z" fill="#c6d9eb" />
            <path d="M119 63c1 6 30 6 32 0M77 22h20" />
          </g>
        )}
      </svg>
    </div>
  );
}

export function DemoDiagram({
  mode,
}: {
  mode: "flowchart" | "mindmap" | "kanban";
}) {
  const arrow = useId().replaceAll(":", "");
  const connectors = {
    markerEnd: `url(#${arrow})`,
    fill: "none",
    stroke: "#68776d",
    strokeWidth: 1.7,
  } as const;
  return (
    <svg
      className="ic-demo-diagram"
      viewBox="0 0 572 315"
      role="img"
      aria-label={
        mode === "flowchart"
          ? "A launch plan flows from an idea to design, review and launch."
          : mode === "mindmap"
            ? "A product discovery mind map connects research, ideas, users and experiments."
            : "A kanban board tracks work from to do through in progress to done."
      }
    >
      <defs>
        <marker
          id={arrow}
          viewBox="0 0 12 12"
          refX="10"
          refY="6"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path
            d="m3 2.5 6 3.5-6 3.5"
            fill="none"
            stroke="#68776d"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </marker>
      </defs>
      {mode === "flowchart" && (
        <>
          <g {...connectors}>
            <path d="M139 73h47" />
            <path d="M299 73h58" />
            <path d="M417 115v37q0 8-8 8H303" />
            <path
              d="M468 74h22q8 0 8 8v112q0 8-8 8h-24"
              strokeDasharray="4 4"
            />
          </g>
          <g className="ic-demo-label">
            <rect
              x="29"
              y="50"
              width="109"
              height="46"
              rx="23"
              fill="#ddedbe"
              stroke="#627753"
              strokeWidth="1.6"
            />
            <text x="83" y="78">
              Idea
            </text>
            <rect
              x="188"
              y="47"
              width="111"
              height="52"
              rx="7"
              fill="#fdfdf7"
              stroke="#6b786a"
              strokeWidth="1.6"
            />
            <text x="244" y="78">
              Design
            </text>
            <path
              d="m417 31 57 42-57 43-58-43Z"
              fill="#edddfa"
              stroke="#86679a"
              strokeWidth="1.6"
            />
            <text x="417" y="78">
              Ready?
            </text>
            <rect
              x="176"
              y="137"
              width="126"
              height="46"
              rx="23"
              fill="#bee3c6"
              stroke="#5d7e62"
              strokeWidth="1.6"
            />
            <text x="239" y="165">
              Launch
            </text>
          </g>
          <text className="ic-demo-note" x="425" y="138">
            Yes
          </text>
          <text className="ic-demo-note" x="504" y="138">
            No
          </text>
          <g transform="rotate(-6 105 202)">
            <path
              d="M51 153h104v86l-13 13H51Z"
              fill="#f1d994"
              opacity=".25"
              transform="translate(3 5)"
            />
            <path
              d="M51 153h104v86l-13 13H51Z"
              fill="#fff0a8"
              stroke="#d0b66a"
            />
            <path d="M142 252v-13h13" fill="#ead684" stroke="#d0b66a" />
            <text x="65" y="182" className="ic-sticky-text">
              Keep the
            </text>
            <text x="65" y="205" className="ic-sticky-text">
              first launch
            </text>
            <text x="65" y="228" className="ic-sticky-text">
              simple.
            </text>
          </g>
          <g transform="rotate(3 410 205)">
            <rect
              x="347"
              y="180"
              width="119"
              height="46"
              rx="7"
              fill="#fdf9ed"
              stroke="#9a8f70"
              strokeWidth="1.6"
            />
            <text className="ic-demo-label" x="406" y="208">
              Iterate
            </text>
          </g>
          <g transform="translate(302 187)">
            <path
              d="m0 0 4 18 4.5-6 7-2.5Z"
              fill="#6a57a1"
              stroke="#fff"
              strokeWidth="1.4"
            />
            <rect x="14" y="14" width="44" height="22" rx="6" fill="#7560a8" />
            <text x="36" y="29" className="ic-cursor-name">
              Alex
            </text>
          </g>
          <g transform="translate(154 91)">
            <path
              d="m0 0 4.5 17 4-5 8-3Z"
              fill="#4e7747"
              stroke="white"
              strokeWidth="1.5"
            />
            <rect x="13" y="13" width="43" height="22" rx="6" fill="#547b4c" />
            <text x="35" y="28" className="ic-cursor-name">
              Sam
            </text>
          </g>
        </>
      )}
      {mode === "mindmap" && (
        <>
          <g stroke="#85729b" fill="none" strokeWidth="2">
            <path d="M201 142C135 142 186 65 121 65m80 77c-62 0-22 71-79 71m245-71c66 0 25-77 89-77m-89 77c62 0 37 71 93 71" />
          </g>
          <g className="ic-demo-label">
            {[
              [41, 46, 117, "#dfedce", "Research"],
              [36, 191, 124, "#f9e8b7", "People"],
              [410, 45, 123, "#d4e9eb", "Ideas"],
              [416, 191, 132, "#f5dfcc", "Experiments"],
              [195, 111, 177, "#dfcdef", "Product discovery"],
            ].map(([x, y, w, fill, label], i) => (
              <g key={i}>
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={i === 4 ? 62 : 42}
                  rx={i === 4 ? 12 : 21}
                  fill={String(fill)}
                  stroke="#897c8c"
                  strokeWidth="1.5"
                />
                <text
                  x={Number(x) + Number(w) / 2}
                  y={Number(y) + (i === 4 ? 37 : 26)}
                >
                  {label}
                </text>
              </g>
            ))}
          </g>
        </>
      )}
      {mode === "kanban" && (
        <>
          {[
            {
              x: 33,
              title: "To do",
              fill: "#dcd0ef",
              cards: ["Write launch brief", "Design feedback"],
            },
            {
              x: 207,
              title: "In progress",
              fill: "#f4dfad",
              cards: ["Prototype flow"],
            },
            {
              x: 381,
              title: "Done",
              fill: "#cde1bd",
              cards: ["User interviews", "Kickoff meeting"],
            },
          ].map(({ x, title, fill, cards }) => (
            <g key={title}>
              <rect
                x={x}
                y="31"
                width="154"
                height="204"
                rx="8"
                fill="#fffdf5"
                stroke="#b2baac"
                strokeWidth="1.5"
              />
              <path d={`M${x + 1} 70h152`} stroke="#b2baac" />
              <circle
                cx={x + 14}
                cy="51"
                r="4.5"
                fill={fill}
                stroke="#8f948b"
              />
              <text className="ic-kanban-title" x={x + 27} y="56">
                {title}
              </text>
              {cards.map((card, i) => (
                <g key={card}>
                  <rect
                    x={x + 10}
                    y={82 + i * 61}
                    width="134"
                    height="48"
                    rx="5"
                    fill={fill}
                    stroke="#9fa697"
                  />
                  <text className="ic-kanban-card" x={x + 18} y={110 + i * 61}>
                    {card}
                  </text>
                </g>
              ))}
            </g>
          ))}
        </>
      )}
    </svg>
  );
}
