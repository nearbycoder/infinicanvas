// Each mode has its own paper, brand ink and two companion colors.
type ColorSet = readonly [
  paper: string,
  brand: string,
  secondary: string,
  highlight: string,
];

function palette<const Id extends string>(
  id: Id,
  name: string,
  light: ColorSet,
  dark: ColorSet,
) {
  return { id, name, light, dark };
}

export const palettes = [
  palette(
    "studio",
    "Studio",
    ["#f8f6f1", "#6547a9", "#edb582", "#b7acf0"],
    ["#1c1924", "#bea8ff", "#dea578", "#8f83c5"],
  ),
  palette(
    "tidepool",
    "Tidepool",
    ["#f2f7f4", "#186a67", "#a5d5c1", "#edb58e"],
    ["#102424", "#74cbbd", "#3c8881", "#e3ae82"],
  ),
  palette(
    "saffron",
    "Saffron",
    ["#fbf6e7", "#9b580a", "#f3c546", "#8dac91"],
    ["#251e12", "#efbb62", "#c58e2f", "#85a78c"],
  ),
  palette(
    "blueprint",
    "Blueprint",
    ["#f1f5fc", "#2d53a6", "#95b9e5", "#e7b86b"],
    ["#141d32", "#9bbcff", "#557fae", "#d8ae72"],
  ),
  palette(
    "sakura",
    "Sakura",
    ["#fbf4f6", "#9c456d", "#efaec4", "#a6b98b"],
    ["#291a23", "#f1a6c5", "#af6f8d", "#a5b88d"],
  ),
  palette(
    "terracotta",
    "Terracotta",
    ["#faf2e9", "#a3492e", "#e7a275", "#88abaa"],
    ["#291d19", "#efa483", "#c48c69", "#8bb2ac"],
  ),
  palette(
    "fern",
    "Fern",
    ["#f3f6ee", "#426a36", "#acc77f", "#deaa76"],
    ["#182118", "#a2ce91", "#789755", "#cda173"],
  ),
  palette(
    "ultramarine",
    "Ultramarine",
    ["#f5f5fc", "#4141b5", "#9792ee", "#ffb597"],
    ["#19192f", "#aeabff", "#7774cf", "#edaa90"],
  ),
  palette(
    "citrus",
    "Citrus",
    ["#f7f8eb", "#626918", "#c5d54c", "#efa272"],
    ["#212313", "#ceda71", "#98a63b", "#d8966d"],
  ),
  palette(
    "lagoon",
    "Lagoon",
    ["#eff7f8", "#157188", "#70c7cb", "#d8c08b"],
    ["#102328", "#80cedb", "#428e9a", "#cfb784"],
  ),
  palette(
    "oxblood",
    "Oxblood",
    ["#f9f2ed", "#872e42", "#ce8f93", "#cfb46e"],
    ["#27191d", "#ec9da6", "#af6b77", "#c9aa62"],
  ),
  palette(
    "lavender",
    "Lavender",
    ["#f7f3fa", "#79509a", "#c8afe3", "#9bb9b0"],
    ["#231c2b", "#d7b1f0", "#9d80b8", "#8eb3a6"],
  ),
  palette(
    "mesa",
    "Mesa",
    ["#fbf4e8", "#91572f", "#d89857", "#8dabbf"],
    ["#271f19", "#e8b17f", "#bc8051", "#90adbf"],
  ),
  palette(
    "glacier",
    "Glacier",
    ["#f2f7fa", "#416a85", "#aacfe5", "#b6bcaf"],
    ["#17222c", "#a6cbde", "#739bae", "#a7b6ab"],
  ),
  palette(
    "bougainvillea",
    "Bougainvillea",
    ["#fbf2f6", "#a42f78", "#e28fbb", "#f1b45a"],
    ["#2c1726", "#f29cd0", "#be649e", "#e4ae60"],
  ),
  palette(
    "espresso",
    "Espresso",
    ["#f8f3eb", "#70503c", "#bd9770", "#93a298"],
    ["#211c18", "#d9b596", "#a98362", "#9ba99b"],
  ),
  palette(
    "peacock",
    "Peacock",
    ["#eff6f5", "#276a70", "#7badac", "#ad9acb"],
    ["#132528", "#80c5c9", "#548d91", "#ab96cd"],
  ),
  palette(
    "ember",
    "Ember",
    ["#fcf3ee", "#b0402e", "#f09c74", "#a7a2c6"],
    ["#2a1b19", "#ff9e87", "#c97b60", "#aaa1c3"],
  ),
  palette(
    "indigo",
    "Indigo",
    ["#f3f4f8", "#4b537c", "#a6acce", "#d6a17f"],
    ["#1a1d2b", "#b4bde9", "#7d85aa", "#d0a07e"],
  ),
  palette(
    "graphite",
    "Graphite",
    ["#f5f5f3", "#464749", "#a5a69f", "#cecfc8"],
    ["#1c1d1e", "#cdcecf", "#888b89", "#b2b4b1"],
  ),
] as const;

export type Palette = (typeof palettes)[number];
export type PaletteId = Palette["id"];
export type Mode = "light" | "dark" | "system";
export type ResolvedMode = Exclude<Mode, "system">;
export type Appearance = { palette: PaletteId; mode: Mode };
export const defaultAppearance: Appearance = {
  palette: "studio",
  mode: "system",
};
export function isPaletteId(id: unknown): id is PaletteId {
  return palettes.some((item) => item.id === id);
}
export function isMode(value: unknown): value is Mode {
  return value === "light" || value === "dark" || value === "system";
}
export function isAppearance(value: unknown): value is Appearance {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<Appearance>;
  return isPaletteId(entry.palette) && isMode(entry.mode);
}

function channels(color: string) {
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
}
function mix(base: string, color: string, amount: number) {
  const rgb = channels(color);
  return (
    "#" +
    channels(base)
      .map((x, i) =>
        Math.round(x + (rgb[i] - x) * amount)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
function luminance(color: string) {
  const [r, g, b] = channels(color).map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
function foreground(color: string) {
  return luminance(color) > 0.179 ? "#101011" : "#ffffff";
}

export function themeTokens(palette: Palette, mode: ResolvedMode) {
  const [paper, brand, secondary, highlight] = palette[mode];
  const dark = mode === "dark";
  const surface = dark
    ? mix(paper, "#ffffff", 0.055)
    : mix(paper, "#ffffff", 0.67);
  const soft = mix(paper, brand, dark ? 0.095 : 0.065);
  const tint = mix(paper, brand, dark ? 0.19 : 0.075);
  return {
    paper,
    bg: paper,
    surface,
    soft,
    "surface-2": soft,
    tint,
    "accent-soft": tint,
    ink: mix(paper, dark ? "#ffffff" : "#0c0b0e", dark ? 0.92 : 0.91),
    muted: mix(paper, dark ? "#ffffff" : "#19151b", dark ? 0.66 : 0.7),
    line: mix(paper, dark ? "#ffffff" : brand, dark ? 0.22 : 0.24),
    primary: brand,
    accent: brand,
    green: brand,
    "on-primary": foreground(brand),
    "on-accent": foreground(brand),
    secondary,
    "on-secondary": foreground(secondary),
    highlight,
    "on-highlight": foreground(highlight),
    focus: brand,
    danger: dark ? "#ffa9a2" : "#a23435",
    "on-danger": dark ? "#281312" : "#ffffff",
    success: dark ? "#9bd8ba" : "#346c53",
    shadow: dark
      ? "0 14px 42px rgb(0 0 0 / .28)"
      : "0 14px 42px rgb(35 29 44 / .09)",
  };
}
