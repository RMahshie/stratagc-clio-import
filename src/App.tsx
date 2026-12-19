import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, message, open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  AFTER_COLUMNS,
  AFTER_SOURCE,
  BEFORE_COLUMNS,
  NUMERIC_AFTER,
  NUMERIC_BEFORE,
  NO_COMMENT,
  convert,
  type ConvertedSheet,
  type RateRow,
} from "./convert";
import { toCsv } from "./csv";
import { parseRates, ratesToCsv } from "./rates";
import { settings, type View } from "./settings";
import RatesEditor from "./RatesEditor";
import logo from "./assets/logo.png";
import "./App.css";

export type FileInfo = { name: string; path: string; modifiedMs: number };

type Timesheet = FileInfo & { period: string | null; exported: boolean };

type Folders = { everhour: string | null; clio: string | null; rates: string | null };

type LoadedFile = { path: string; modifiedMs: number; text: string };

const SUBFOLDERS: { key: keyof Folders; keyword: string; label: string }[] = [
  { key: "everhour", keyword: "everhour", label: "Everhour Exports" },
  { key: "clio", keyword: "clio", label: "Clio Exports" },
  { key: "rates", keyword: "rate", label: "Matters and Rates" },
];

const VIEWS: { id: View; label: string }[] = [
  { id: "before", label: "Before" },
  { id: "after", label: "After" },
  { id: "both", label: "Both" },
];

const TEXT_COLUMNS = new Set(["Project", "Comments", "matter", "note"]);

const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 480;

const cls = (...names: (string | false)[]) => names.filter(Boolean).join(" ");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function App() {
  const [root, setRoot] = useState(settings.folder);
  const [folders, setFolders] = useState<Folders | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [sheets, setSheets] = useState<Timesheet[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [rateFiles, setRateFiles] = useState<FileInfo[]>([]);
  const [pinnedRatesPath, setPinnedRatesPath] = useState<string | null>(null);
  const [rates, setRates] = useState<RateRow[]>([]);
  const [ratesError, setRatesError] = useState<string | null>(null);
  const [pendingWrite, setPendingWrite] = useState<{ path: string; rates: RateRow[] } | null>(null);
  const lastWritten = useRef<string | null>(null);
  const [view, setView] = useState(settings.view);
  const [screen, setScreen] = useState<"sheet" | "rates">("sheet");
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(settings.sidebarWidth);
  const [update, setUpdate] = useState<Update | null>(null);
  const [updatePercent, setUpdatePercent] = useState<number | null>(null);

  useEffect(() => settings.setSidebarWidth(sidebarWidth), [sidebarWidth]);

  useEffect(() => {
    // Offline, or no release published yet: the update button stays hidden.
    check().then(setUpdate).catch(() => {});
  }, []);

  async function installUpdate() {
    if (!update) return;
    let total = 0;
    let received = 0;
    setUpdatePercent(0);
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event === "Progress" && total > 0) {
          received += event.data.chunkLength;
          setUpdatePercent(Math.round((received / total) * 100));
        }
      });
      await relaunch();
    } catch (e) {
      setUpdatePercent(null);
      await message(errorText(e), { title: "Couldn't update", kind: "error" });
    }
  }

  function startResize(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setSidebarWidth(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, ev.clientX)));
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
  }

  const refresh = useCallback(async () => {
    if (!root) return;
    try {
      const subfolders = await invoke<FileInfo[]>("list_subfolders", { folder: root });
      const found = Object.fromEntries(
        SUBFOLDERS.map(({ key, keyword }) => [
          key,
          subfolders.find((f) => f.name.toLowerCase().includes(keyword))?.path ?? null,
        ]),
      ) as Folders;
      setFolders(found);
      setListError(null);
      if (!found.everhour || !found.clio || !found.rates) {
        setSheets([]);
        setRateFiles([]);
        return;
      }
      const [list, rateList] = await Promise.all([
        invoke<Timesheet[]>("list_timesheets", { folder: found.everhour, exportFolder: found.clio }),
        invoke<FileInfo[]>("list_csv_files", { folder: found.rates }),
      ]);
      setSheets(list);
      setRateFiles(rateList);
      setSelectedPath((current) =>
        current && list.some((s) => s.path === current) ? current : (list[0]?.path ?? null),
      );
    } catch (e) {
      setFolders(null);
      setSheets([]);
      setRateFiles([]);
      setListError(errorText(e));
    }
  }, [root]);

  useEffect(() => {
    refresh();
    const unlisten = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (focused) refresh();
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [refresh]);

  const selected = sheets.find((s) => s.path === selectedPath) ?? null;
  const ratesFile = rateFiles.find((f) => f.path === pinnedRatesPath) ?? rateFiles[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setFile(null);
      return;
    }
    const { path, modifiedMs } = selected;
    let cancelled = false;
    invoke<string>("read_text", { path })
      .then((text) => {
        if (cancelled) return;
        setFile({ path, modifiedMs, text });
        setReadError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        setFile(null);
        setReadError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.path, selected?.modifiedMs]);

  useEffect(() => {
    if (pendingWrite) return;
    if (!ratesFile) {
      setRates([]);
      setRatesError(null);
      return;
    }
    let cancelled = false;
    invoke<string>("read_text", { path: ratesFile.path })
      .then((text) => {
        if (cancelled || text === lastWritten.current) return;
        setRates(parseRates(text));
        setRatesError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        setRates([]);
        setRatesError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [ratesFile?.path, ratesFile?.modifiedMs, pendingWrite === null]);

  useEffect(() => {
    if (!pendingWrite) return;
    const timer = setTimeout(() => {
      const contents = ratesToCsv(pendingWrite.rates);
      invoke("write_text", { path: pendingWrite.path, contents })
        .then(() => {
          lastWritten.current = contents;
          setPendingWrite(null);
          setRatesError(null);
          refresh();
        })
        .catch((e) => setRatesError(errorText(e)));
    }, 600);
    return () => clearTimeout(timer);
  }, [pendingWrite]);

  const result = useMemo((): { sheet: ConvertedSheet } | { error: string } | null => {
    if (!file || file.path !== selected?.path) return null;
    try {
      return { sheet: convert(file.text, rates) };
    } catch (e) {
      return { error: errorText(e) };
    }
  }, [file, rates, selected?.path]);

  async function chooseFolder() {
    const picked = await open({
      directory: true,
      defaultPath: root ?? undefined,
      title: "Choose the StrataGC folder",
    });
    if (typeof picked !== "string") return;
    settings.setFolder(picked);
    setRoot(picked);
    setSelectedPath(null);
    setPinnedRatesPath(null);
    setSavedPath(null);
  }

  function updateRates(next: RateRow[]) {
    setRates(next);
    const path = ratesFile?.path ?? (folders?.rates ? `${folders.rates}/Rates.csv` : null);
    if (path) setPendingWrite({ path, rates: next });
  }

  function chooseView(next: View) {
    setView(next);
    settings.setView(next);
  }

  async function save() {
    if (!selected || !folders?.clio || !result || !("sheet" in result)) return;
    const { sheet } = result;
    const missingComments = sheet.entries.filter((e) => e.problems.includes(NO_COMMENT)).length;
    if (missingComments > 0) {
      await message(
        `${plural(missingComments, "row")} ${missingComments === 1 ? "has" : "have"} no comment. Add ${missingComments === 1 ? "it" : "them"} in Everhour and download the CSV again.`,
        { kind: "error" },
      );
      return;
    }
    if (
      sheet.problemCount > 0 &&
      !(await ask(
        `${plural(sheet.problemCount, "row")} ${sheet.problemCount === 1 ? "has a problem" : "have problems"}. Save anyway?`,
        { kind: "warning", okLabel: "Save anyway", cancelLabel: "Cancel" },
      ))
    ) {
      return;
    }
    if (
      selected.exported &&
      !(await ask(
        "Importing this into Clio again would duplicate its entries.",
        { kind: "warning", okLabel: "Save again", cancelLabel: "Cancel" },
      ))
    ) {
      return;
    }
    try {
      const contents = toCsv([AFTER_COLUMNS, ...sheet.entries.map((e) => e.after)]);
      setSavedPath(
        await invoke<string>("save_export", { source: selected.path, exportFolder: folders.clio, contents }),
      );
      refresh();
    } catch (e) {
      await message(errorText(e), { title: "Couldn't save", kind: "error" });
    }
  }

  function renderMain() {
    if (!root) {
      return (
        <div className="empty">
          <button className="primary" onClick={chooseFolder}>
            Choose StrataGC folder…
          </button>
        </div>
      );
    }
    if (listError) return <div className="error">{listError}</div>;
    if (!folders) return null;
    const missing = SUBFOLDERS.filter(({ key }) => !folders[key]).map(({ label }) => label);
    if (missing.length > 0) {
      return (
        <div className="error">
          Couldn't find {missing.join(", ")} in {root.split("/").pop()}.
        </div>
      );
    }
    if (screen === "rates") {
      return (
        <RatesEditor
          rates={rates}
          files={rateFiles}
          currentPath={ratesFile?.path ?? null}
          error={ratesError}
          onChange={updateRates}
          onPickFile={setPinnedRatesPath}
          onDone={() => setScreen("sheet")}
        />
      );
    }
    if (!selected) return null;

    const sheet = result && "sheet" in result ? result.sheet : null;
    const error = readError ?? ratesError ?? (result && "error" in result ? result.error : null);
    return (
      <>
        <header className="toolbar">
          <div className="segmented">
            {VIEWS.map((v) => (
              <button key={v.id} className={cls(view === v.id && "active")} onClick={() => chooseView(v.id)}>
                {v.label}
              </button>
            ))}
          </div>
          <button className="primary" onClick={save} disabled={!sheet}>
            Save for Clio
          </button>
        </header>
        {error && <div className="error">{error}</div>}
        {sheet && <SheetTable sheet={sheet} view={view} />}
        {sheet && (
          <footer className="status">
            <span>
              {plural(sheet.entries.length, "row")} · {sheet.totalHours} h ·{" "}
              <span className={cls(sheet.problemCount > 0 && "bad")}>{plural(sheet.problemCount, "problem")}</span>
            </span>
            {savedPath && (
              <span className="notice">
                <span>Saved {savedPath.split("/").slice(-2).join("/")}</span>
                <button className="link" onClick={() => revealItemInDir(savedPath)}>
                  Show in Finder
                </button>
                <button className="link" onClick={() => openUrl("https://app.clio.com/imports")}>
                  Open Clio imports
                </button>
              </span>
            )}
          </footer>
        )}
      </>
    );
  }

  return (
    <div className="app">
      <aside className="sidebar" style={{ width: sidebarWidth }}>
        <div className="brand">
          <img src={logo} alt="StrataGC" />
        </div>
        {root && (
          <div className="folder">
            <span className="folder-name" title={root}>
              {root.split("/").pop()}
            </span>
            <button className="link" onClick={chooseFolder}>
              Change…
            </button>
          </div>
        )}
        <nav className="sheet-list">
          {sheets.map((s) => (
            <button
              key={s.path}
              title={s.name}
              className={cls("sheet-item", s.path === selectedPath && screen === "sheet" && "selected")}
              onClick={() => {
                setSelectedPath(s.path);
                setScreen("sheet");
                setSavedPath(null);
              }}
            >
              <span className="sheet-period">{s.period ?? s.name}</span>
              {s.exported && (
                <span className="exported" title="Saved for Clio">
                  ✓
                </span>
              )}
            </button>
          ))}
        </nav>
        {update && (
          <button className="update-button" onClick={installUpdate} disabled={updatePercent !== null}>
            {updatePercent === null ? `Update to ${update.version}` : `Updating… ${updatePercent}%`}
          </button>
        )}
        <button className={cls("rates-button", screen === "rates" && "selected")} onClick={() => setScreen("rates")}>
          Rates & non-billable matters
        </button>
      </aside>
      <div className="resize-handle" onPointerDown={startResize} />
      <main className="main">{renderMain()}</main>
    </div>
  );
}

function SheetTable({ sheet, view }: { sheet: ConvertedSheet; view: View }) {
  const showBefore = view !== "after";
  const showAfter = view !== "before";
  const showProblems = sheet.problemCount > 0;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {showProblems && <th>Problem</th>}
            {showBefore &&
              BEFORE_COLUMNS.map((c) => (
                <th key={`b-${c}`} className={cls(NUMERIC_BEFORE.has(c) && "num")}>
                  {c}
                </th>
              ))}
            {showAfter &&
              AFTER_COLUMNS.map((c, i) => (
                <th key={`a-${c}`} className={cls(NUMERIC_AFTER.has(c) && "num", view === "both" && i === 0 && "divider")}>
                  {c}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {sheet.entries.map((entry, row) => (
            <tr key={row} className={cls(entry.problems.length > 0 && "problem")}>
              {showProblems && <td className="problem-text">{entry.problems.join("; ")}</td>}
              {showBefore &&
                entry.before.map((value, i) => (
                  <td
                    key={`b-${i}`}
                    className={cls(
                      NUMERIC_BEFORE.has(BEFORE_COLUMNS[i]) && "num",
                      TEXT_COLUMNS.has(BEFORE_COLUMNS[i]) && "text",
                    )}
                  >
                    {value}
                  </td>
                ))}
              {showAfter &&
                entry.after.map((value, i) => {
                  const source = AFTER_SOURCE[i];
                  const changed = view === "both" && (source < 0 || entry.before[source].trim() !== value);
                  return (
                    <td
                      key={`a-${i}`}
                      className={cls(
                        NUMERIC_AFTER.has(AFTER_COLUMNS[i]) && "num",
                        TEXT_COLUMNS.has(AFTER_COLUMNS[i]) && "text",
                        view === "both" && i === 0 && "divider",
                        changed && "changed",
                      )}
                    >
                      {value}
                    </td>
                  );
                })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
