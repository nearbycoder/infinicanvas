import { useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Icon, Modal } from "../app/primitives";
import { palettes, type Mode } from "./palettes";
import { useTheme } from "./ThemeProvider";
import "./appearance.css";

function PaletteIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.4" y="3" width="6.5" height="17.8" rx="2" />
      <path d="m10.1 7.8 3.2-3.2a1.7 1.7 0 0 1 2.4 0l2.3 2.3a1.7 1.7 0 0 1 0 2.4L9.1 18.5M15.2 12.3h3.7a1.7 1.7 0 0 1 1.7 1.7v4.7a1.7 1.7 0 0 1-1.7 1.7H7.2M5.6 7.3h2M5.6 10.4h2" />
      <circle cx="6.7" cy="17.3" r=".9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function ModeIcon({ mode }: { mode: Mode }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {mode === "system" ? (
        <>
          <rect x="2" y="3.5" width="16" height="10.5" rx="1.8" />
          <path d="M7.1 16.5h5.8M10 14v2.5" />
        </>
      ) : mode === "light" ? (
        <>
          <circle cx="10" cy="10" r="3.25" />
          <path d="M10 1.5v2M10 16.5v2M1.5 10h2m13 0h2M4 4l1.4 1.4M14.6 14.6 16 16m0-12-1.4 1.4m-9.2 9.2L4 16" />
        </>
      ) : (
        <path d="M16.8 11.6a7.2 7.2 0 0 1-8.6-8.5 7.4 7.4 0 1 0 8.6 8.5Z" />
      )}
    </svg>
  );
}

export function AppearanceButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { mode, resolvedMode, palette, selectPalette, selectMode, syncStatus } =
    useTheme();
  const id = useId();
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={"ic-appearance-trigger" + (compact ? " is-compact" : "")}
        aria-label="Appearance"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Appearance"
        onClick={() => setOpen(true)}
      >
        <PaletteIcon />
        {!compact && <span>Appearance</span>}
      </button>
      {open &&
        createPortal(
          <Modal title="Appearance" onClose={close}>
            <div className="ic-appearance-sheet">
              <fieldset
                className="ic-mode-field"
                role="radiogroup"
                aria-labelledby={id + "-mode"}
              >
                <legend id={id + "-mode"}>Mode</legend>
                <div className="ic-mode-options">
                  {(["system", "light", "dark"] as const).map((option) => (
                    <label key={option} className="ic-mode-option">
                      <input
                        type="radio"
                        name={id + "-mode"}
                        value={option}
                        checked={mode === option}
                        onChange={() => selectMode(option)}
                      />
                      <span>
                        <ModeIcon mode={option} />
                        {option[0].toUpperCase() + option.slice(1)}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset
                className="ic-palette-field"
                role="radiogroup"
                aria-labelledby={id + "-palette"}
              >
                <legend id={id + "-palette"}>Palette</legend>
                <div className="ic-palette-grid">
                  {palettes.map((item, index) => {
                    const [paper, brand, secondary, highlight] =
                      item[resolvedMode];
                    const style = {
                      "--sw-paper": paper,
                      "--sw-brand": brand,
                      "--sw-secondary": secondary,
                      "--sw-highlight": highlight,
                    } as CSSProperties;
                    return (
                      <label
                        className="ic-palette-option"
                        key={item.id}
                        style={style}
                      >
                        <input
                          type="radio"
                          name={id + "-palette"}
                          value={item.id}
                          checked={palette.id === item.id}
                          onChange={() => selectPalette(item.id)}
                        />
                        <span className="ic-swatch-card">
                          <span
                            className={"ic-swatch-art study-" + (index % 5)}
                            aria-hidden="true"
                          >
                            <i />
                            <i />
                            <i />
                          </span>
                          <span className="ic-swatch-name">{item.name}</span>
                          {palette.id === item.id && (
                            <span
                              className="ic-swatch-check"
                              aria-hidden="true"
                            >
                              <Icon name="check" size={12} />
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <div className="ic-appearance-footer">
                {syncStatus === "offline" && (
                  <span role="status">
                    Account sync pending. Your choice is saved on this device.
                  </span>
                )}
                <button
                  type="button"
                  className="ic-btn ic-primary"
                  onClick={close}
                >
                  Done
                </button>
              </div>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}

export default AppearanceButton;
