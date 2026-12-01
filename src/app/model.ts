export type Role = "owner" | "editor" | "viewer";
export type User = { id: string; email: string };
export type Member = { email: string; role: Role };
export type Board = {
  id: string;
  title: string;
  template: string | null;
  role: Role;
  createdAt: string;
  updatedAt: string;
  ownerEmail: string;
};

export const templates = [
  {
    id: "blank",
    title: "Blank canvas",
    noun: "board",
    description: "Start with an open canvas.",
  },
  {
    id: "flowchart",
    title: "Flowchart",
    noun: "flowchart",
    description: "Map a process or decision.",
  },
  {
    id: "mindmap",
    title: "Mind map",
    noun: "mind map",
    description: "Explore connected ideas.",
  },
  {
    id: "kanban",
    title: "Kanban",
    noun: "kanban board",
    description: "Organize work in stages.",
  },
  {
    id: "architecture",
    title: "Architecture",
    noun: "architecture diagram",
    description: "Connect systems and services.",
  },
] as const;

export type TemplateId = (typeof templates)[number]["id"];

export function templateFor(id: string | null) {
  return templates.find((template) => template.id === id) ?? templates[0];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  method = "GET",
  payload?: unknown,
): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    credentials: "same-origin",
    headers:
      payload === undefined
        ? undefined
        : { "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    if (response.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new Event("infinicanvas:session-expired"));
    }
    throw new ApiError(
      response.status,
      data.error || "The request failed. Please try again.",
    );
  }
  return response.json() as Promise<T>;
}

export function errorMessage(error: unknown) {
  if (error instanceof TypeError)
    return "Couldn’t connect. Check your internet connection and try again.";
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

export function boardPath(id: string) {
  return "/boards/" + encodeURIComponent(id);
}

export function navigate(path: string) {
  if (path !== window.location.pathname + window.location.search) {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
}
