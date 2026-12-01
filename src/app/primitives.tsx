import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

const icons = {
  arrowRight: <path d="M4 12h15m-6-6 6 6-6 6" />,
  network: (
    <>
      <rect x="2" y="8" width="7" height="8" rx="2" />
      <path d="M9 12h3c3 0 1-7 4-7h5m-9 7h9m-9 0c3 0 1 7 4 7h5" />
    </>
  ),
  kanban: (
    <>
      <rect x="2" y="4" width="5" height="16" rx="1" />
      <rect x="9.5" y="4" width="5" height="12" rx="1" />
      <rect x="17" y="4" width="5" height="8" rx="1" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </>
  ),
  boards: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  shared: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M2.5 20v-2a6.5 6.5 0 0 1 13 0v2M16 5.4a3 3 0 0 1 0 5.5M18 14a5 5 0 0 1 3.5 4.8V20" />
    </>
  ),
  templates: (
    <>
      <path d="m12 2 9 5-9 5-9-5 9-5Zm-9 10 9 5 9-5m-18 5 9 5 9-5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 5 5" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  logout: (
    <>
      <path d="M10 4H5v16h5m4-13 5 5-5 5m-5-5h12" />
    </>
  ),
  menu: (
    <>
      <path d="M3 6h18M3 12h18M3 18h18" />
    </>
  ),
  dots: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="19" cy="12" r="1" fill="currentColor" />
    </>
  ),
  chevron: <path d="m8 10 4 4 4-4" />,
  back: <path d="m14.5 5-7 7 7 7" />,
  link: (
    <>
      <path d="m10 13 4-4m-7 5-1.5 1.5a3 3 0 0 0 4.2 4.2l4.1-4.1a3 3 0 0 0 0-4.2M16.9 10 18.5 8.4a3 3 0 0 0-4.2-4.2l-4.1 4.1a3 3 0 0 0 0 4.2" />
    </>
  ),
  edit: (
    <>
      <path d="m14 5 5 5M4 20l4.5-1 12-12a2 2 0 0 0-4-4l-12 12L4 20Z" />
    </>
  ),
  trash: (
    <>
      <path d="M3 7h18M8 7V4h8v3m-10.5 0 1 14h11l1-14M10 10v7m4-7v7" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="m3 3 18 18M9 5.5c1-.3 2-.5 3-.5 6.3 0 10 7 10 7a22 22 0 0 1-3.2 4M5.5 7.2A22 22 0 0 0 2 12s3.7 7 10 7c1 0 2-.2 3-.5" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2.5" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" />
    </>
  ),
  shape: (
    <>
      <rect x="8" y="2" width="8" height="7" rx="1.5" />
      <path d="M12 9v4M5 16v-3h14v3" />
      <rect x="2" y="16" width="6" height="5" rx="1" />
      <rect x="16" y="16" width="6" height="5" rx="1" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="4" width="8" height="7" rx="1.2" />
      <rect x="14" y="4" width="7" height="7" rx="1.2" />
      <rect x="3" y="14" width="8" height="6" rx="1.2" />
      <rect x="14" y="14" width="7" height="6" rx="1.2" />
    </>
  ),
  list: (
    <>
      <path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1" />
    </>
  ),
  check: <path d="m4 12 5 5 11-11" />,
  canvas: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M7 8h5m-5 3h3" />
    </>
  ),
  comment: (
    <path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-6 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
  ),
  inbox: (
    <>
      <path d="m4 5-2 11v3h20v-3L20 5H4Z" />
      <path d="M2.5 14h6l1.5 3h4l1.5-3h6" />
    </>
  ),
  open: (
    <>
      <path d="M9 5H5v14h14v-4m-7-9h7v7m0-7-9 9" />
    </>
  ),
} as const;

export function Icon({
  name,
  size = 18,
}: {
  name: keyof typeof icons;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {icons[name]}
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="ic-brand">
      <svg viewBox="0 0 40 40" width="37" height="37" aria-hidden="true">
        <rect
          x="1"
          y="1"
          width="38"
          height="38"
          rx="10"
          fill="var(--ic-accent, #5941aa)"
        />
        <g
          transform="rotate(-14 20 20)"
          fill="none"
          stroke="var(--ic-on-accent, #fff)"
          strokeWidth="3.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m20 20-4.1-4.6a5.2 5.2 0 1 0 0 9.2l8.2-9.2a5.2 5.2 0 1 1 0 9.2l-1.9-2.1" />
        </g>
      </svg>
      {!compact && <span>InfiniCanvas</span>}
    </span>
  );
}

export function Avatar({ email }: { email: string }) {
  const letters = email
    .split("@")[0]
    .split(/[._+\-]/)
    .filter(Boolean);
  const initials =
    letters.length > 1
      ? letters[0][0] + letters[1][0]
      : (letters[0] || "?").slice(0, 2);
  return (
    <span className="ic-avatar" aria-hidden="true">
      {initials.toUpperCase()}
    </span>
  );
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="ic-modal"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const bounds = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < bounds.left ||
            e.clientX > bounds.right ||
            e.clientY < bounds.top ||
            e.clientY > bounds.bottom
          )
            onClose();
        }
      }}
    >
      <div className="ic-modal-head">
        <h2 id={id}>{title}</h2>
        <button
          type="button"
          className="ic-icon-btn"
          aria-label="Close dialog"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function ErrorText({ message }: { message: string }) {
  return message ? (
    <p className="ic-error" role="alert">
      {message}
    </p>
  ) : null;
}
