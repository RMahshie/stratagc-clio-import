export type View = "before" | "after" | "both";

function load<T>(key: string, fallback: T): T {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const settings = {
  folder: () => load<string | null>("folder", null),
  setFolder: (folder: string) => localStorage.setItem("folder", JSON.stringify(folder)),
  sidebarWidth: () => load<number>("sidebarWidth", 260),
  setSidebarWidth: (width: number) => localStorage.setItem("sidebarWidth", JSON.stringify(width)),
  view: () => load<View>("view", "after"),
  setView: (view: View) => localStorage.setItem("view", JSON.stringify(view)),
};
