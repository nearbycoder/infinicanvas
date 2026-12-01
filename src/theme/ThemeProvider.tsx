import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  defaultAppearance,
  isAppearance,
  isMode,
  palettes,
  themeTokens,
  type Appearance,
  type Mode,
  type Palette,
  type PaletteId,
  type ResolvedMode,
} from "./palettes";

type Account = string | null | undefined;
type Entry = Appearance & { revision: string; pending: boolean };
type SyncStatus = "ready" | "syncing" | "offline";
type Theme = {
  palette: Palette;
  mode: Mode;
  resolvedMode: ResolvedMode;
  syncStatus: SyncStatus;
  selectPalette: (id: PaletteId) => void;
  selectMode: (mode: Mode) => void;
};
const prefix = "infinicanvas/appearance/v1/";
const lastPaint = "infinicanvas/appearance-paint";
const keyFor = (account: Account) =>
  prefix + (account ? "user/" + account : "guest");
const same = (a: Appearance, b: Appearance) =>
  a.palette === b.palette && a.mode === b.mode;
const guestDefault: Entry = {
  ...defaultAppearance,
  revision: "",
  pending: false,
};
const newEntry = (value: Appearance, pending: boolean): Entry => ({
  palette: value.palette,
  mode: value.mode,
  revision: crypto.randomUUID(),
  pending,
});
function readEntry(key: string): Entry | null {
  try {
    const item = JSON.parse(localStorage.getItem(key) || "null");
    if (
      isAppearance(item) &&
      "revision" in item &&
      typeof item.revision === "string" &&
      "pending" in item &&
      typeof item.pending === "boolean"
    )
      return item as Entry;
  } catch {
    /* Private browsing can disable local storage. */
  }
  return null;
}

// During session discovery, retain the previous public colors for the loading
// screen. Once the session resolves, bind() reads only that account's entry.
function initialEntry(): Entry {
  try {
    const paint = JSON.parse(localStorage.getItem(lastPaint) || "null");
    const item = palettes.find(
      (p) => p.light[0] === paint?.light && p.dark[0] === paint?.dark,
    );
    if (item && isMode(paint?.mode))
      return { ...guestDefault, palette: item.id, mode: paint.mode };
  } catch {
    /* Revert to the guest or system appearance. */
  }
  return readEntry(keyFor(null)) ?? guestDefault;
}

// One queue per tab keeps a slow account read or write from undoing a later
// choice. A dirty revision survives reloads, network failures and tab handoff.
class AppearanceStore {
  private readonly memory = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private account: Account;
  private entry = initialEntry();
  private storageWritable = true;
  private readonly os = window.matchMedia("(prefers-color-scheme: dark)");
  private status: SyncStatus = "ready";
  private controller?: AbortController;
  private pull = false;
  private timer?: ReturnType<typeof setTimeout>;
  private retryDelay = 1000;
  private state = this.snapshot();

  private snapshot(): Theme {
    const palette =
      palettes.find((p) => p.id === this.entry.palette) ?? palettes[0];
    const mode = this.entry.mode;
    return {
      palette,
      mode,
      resolvedMode:
        mode === "system" ? (this.os.matches ? "dark" : "light") : mode,
      syncStatus: this.status,
      selectPalette: (id) => this.choose({ ...this.entry, palette: id }),
      selectMode: (value) => this.choose({ ...this.entry, mode: value }),
    };
  }
  private notify() {
    this.state = this.snapshot();
    for (const listener of this.listeners) listener();
  }
  readonly getSnapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private read(key: string) {
    return (
      (this.storageWritable ? readEntry(key) : null) ??
      this.memory.get(key) ??
      null
    );
  }
  private write(entry: Entry) {
    const key = keyFor(this.account);
    this.memory.set(key, entry);
    try {
      localStorage.setItem(key, JSON.stringify(entry));
    } catch {
      this.storageWritable = false;
    }
    this.entry = entry;
  }
  readonly bind = (account: Account) => {
    if (account === this.account) return;
    this.controller?.abort();
    this.controller = undefined;
    clearTimeout(this.timer);
    this.retryDelay = 1000;
    this.account = account;
    const cached = this.read(keyFor(account));
    this.entry = cached ?? this.read(keyFor(null)) ?? guestDefault;
    this.status = "ready";
    this.pull = !!account;
    this.notify();
    void this.sync();
  };
  private choose(value: Appearance) {
    if (same(this.entry, value)) return;
    this.write(newEntry(value, !!this.account));
    this.status = this.account ? "syncing" : "ready";
    this.notify();
    clearTimeout(this.timer);
    // Coalesce rapid arrow-key navigation through the gallery.
    this.timer = setTimeout(() => void this.sync(), 150);
  }
  private readonly onStorage = (event: StorageEvent) => {
    if (event.key !== keyFor(this.account)) return;
    const updated = readEntry(keyFor(this.account));
    if (
      !updated ||
      (this.entry.revision === updated.revision &&
        this.entry.pending === updated.pending)
    )
      return;
    this.entry = updated;
    this.memory.set(keyFor(this.account), updated);
    this.status = updated.pending ? "syncing" : "ready";
    this.notify();
    // A second tab picks up a pending write if the editing tab closed early.
    if (updated.pending) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.sync(), 750);
    }
  };
  private readonly onResume = () => {
    if (document.visibilityState === "hidden" || !this.account) return;
    this.pull = true;
    this.retryDelay = 1000;
    clearTimeout(this.timer);
    void this.sync();
  };
  readonly listen = () => {
    const osChanged = () => {
      if (this.entry.mode === "system") this.notify();
    };
    this.os.addEventListener("change", osChanged);
    window.addEventListener("storage", this.onStorage);
    window.addEventListener("online", this.onResume);
    window.addEventListener("focus", this.onResume);
    document.addEventListener("visibilitychange", this.onResume);
    return () => {
      this.os.removeEventListener("change", osChanged);
      window.removeEventListener("storage", this.onStorage);
      window.removeEventListener("online", this.onResume);
      window.removeEventListener("focus", this.onResume);
      document.removeEventListener("visibilitychange", this.onResume);
      this.controller?.abort();
      clearTimeout(this.timer);
    };
  };
  private async sync() {
    const account = this.account;
    if (!account || this.controller || (!this.entry.pending && !this.pull))
      return;
    const controller = new AbortController();
    this.controller = controller;
    let failed = false;
    try {
      while (this.entry.pending || this.pull) {
        const sent = this.entry;
        const push = sent.pending;
        this.pull = false;
        const headers = new Headers({ "X-InfiniCanvas-Account": account });
        if (push) headers.set("Content-Type", "application/json");
        const response = await fetch("/api/account/appearance", {
          method: push ? "PUT" : "GET",
          headers,
          cache: "no-store",
          body: push
            ? JSON.stringify({ palette: sent.palette, mode: sent.mode })
            : undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          // A different tab may have signed in with another account. Keep the
          // preference local until the owning session returns.
          if (response.status === 401 || response.status === 409) {
            failed = true;
            this.status = "offline";
            this.notify();
            return;
          }
          throw new Error("Appearance sync unavailable");
        }
        const result = (await response.json()) as { appearance: unknown };
        if (controller.signal.aborted) return;
        const latest = this.read(keyFor(account));
        if (latest && latest.revision !== sent.revision) {
          this.entry = latest;
          // Our older PUT may have reached the server after a newer tab's
          // successful PUT. Replay the latest selection in that case.
          if (push && !latest.pending && !same(latest, sent))
            this.write({ ...latest, pending: true });
          continue;
        }
        if (push) {
          this.write({ ...sent, pending: false });
        } else if (isAppearance(result.appearance)) {
          if (!same(sent, result.appearance) || !latest)
            this.write(newEntry(result.appearance, false));
        } else if (result.appearance === null) {
          // Carry a deliberately chosen guest palette into a new account.
          if (sent.revision) this.write(newEntry(sent, true));
        } else {
          throw new Error("Invalid appearance");
        }
      }
      this.status = "ready";
      this.retryDelay = 1000;
      this.notify();
    } catch {
      if (!controller.signal.aborted) {
        failed = true;
        this.status = "offline";
        this.pull = true;
        this.notify();
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.sync(), this.retryDelay);
        this.retryDelay = Math.min(this.retryDelay * 2, 60_000);
      }
    } finally {
      if (this.controller === controller) {
        this.controller = undefined;
        if (
          !failed &&
          !controller.signal.aborted &&
          (this.entry.pending || this.pull)
        )
          void this.sync();
      }
    }
  }
}

const ThemeContext = createContext<
  (Theme & { bindAccount: (account: Account) => void }) | null
>(null);
export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("ThemeProvider is required");
  return value;
}
export function useAppearanceAccount(account: Account) {
  const { bindAccount } = useTheme();
  useLayoutEffect(() => {
    bindAccount(account);
  }, [account, bindAccount]);
}
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new AppearanceStore());
  const theme = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const value = useMemo(
    () => ({ ...theme, bindAccount: store.bind }),
    [theme, store],
  );
  useEffect(store.listen, [store]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const { palette, mode, resolvedMode } = theme;
    root.dataset.palette = palette.id;
    root.dataset.mode = resolvedMode;
    root.dataset.preference = mode;
    root.style.colorScheme = resolvedMode;
    const tokens = themeTokens(palette, resolvedMode);
    for (const [name, color] of Object.entries(tokens))
      root.style.setProperty("--ic-" + name, color);
    root.style.backgroundColor = tokens.paper;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", tokens.paper);
    try {
      localStorage.setItem(
        lastPaint,
        JSON.stringify({
          mode,
          light: palette.light[0],
          dark: palette.dark[0],
        }),
      );
    } catch {
      /* The current document still has the selected appearance. */
    }
  }, [theme.palette, theme.mode, theme.resolvedMode]);
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
