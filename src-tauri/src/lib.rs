use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileInfo {
    name: String,
    path: String,
    modified_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Timesheet {
    name: String,
    path: String,
    modified_ms: u64,
    period: Option<String>,
    exported: bool,
}

fn export_path(source: &Path, export_folder: &str) -> Result<PathBuf, String> {
    let stem = source
        .file_stem()
        .ok_or("The file has no name")?
        .to_string_lossy();
    Ok(Path::new(export_folder).join(format!("{stem} - Clio import.csv")))
}

fn entries(folder: &str, want_dirs: bool) -> Result<Vec<FileInfo>, String> {
    let dir = fs::read_dir(folder).map_err(|e| format!("Couldn't open {folder}: {e}"))?;
    let mut found = Vec::new();
    for entry in dir.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let wanted = if want_dirs {
            path.is_dir()
        } else {
            path.is_file()
                && path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("csv"))
        };
        if !wanted {
            continue;
        }
        let modified_ms = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64);
        found.push(FileInfo {
            name,
            path: path.to_string_lossy().into_owned(),
            modified_ms,
        });
    }
    found.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));
    Ok(found)
}

fn first_two_lines(path: &Path) -> Option<(String, String)> {
    let mut lines = BufReader::new(fs::File::open(path).ok()?).lines();
    let first = lines.next()?.ok()?;
    let second = lines.next().and_then(Result::ok).unwrap_or_default();
    Some((first, second))
}

#[tauri::command]
fn list_subfolders(folder: String) -> Result<Vec<FileInfo>, String> {
    entries(&folder, true)
}

#[tauri::command]
fn list_csv_files(folder: String) -> Result<Vec<FileInfo>, String> {
    entries(&folder, false)
}

#[tauri::command]
fn list_timesheets(folder: String, export_folder: String) -> Result<Vec<Timesheet>, String> {
    let mut sheets = Vec::new();
    for file in entries(&folder, false)? {
        let path = Path::new(&file.path);
        let Some((first, second)) = first_two_lines(path) else {
            continue;
        };
        if !first
            .trim_start_matches('\u{feff}')
            .trim_start_matches('"')
            .starts_with("Monthly Timesheet")
        {
            continue;
        }
        let period = second
            .trim_end_matches([',', '\r'])
            .trim_matches('"')
            .strip_prefix("Period:")
            .map(|p| p.trim().to_string());
        let exported = export_path(path, &export_folder).is_ok_and(|p| p.exists());
        sheets.push(Timesheet {
            name: file.name,
            path: file.path,
            modified_ms: file.modified_ms,
            period,
            exported,
        });
    }
    Ok(sheets)
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("Couldn't read {path}: {e}"))
}

#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    fs::write(&path, contents).map_err(|e| format!("Couldn't write {path}: {e}"))
}

#[tauri::command]
fn save_export(source: String, export_folder: String, contents: String) -> Result<String, String> {
    let target = export_path(Path::new(&source), &export_folder)?;
    fs::write(&target, contents)
        .map_err(|e| format!("Couldn't write {}: {e}", target.display()))?;
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_everhour_exports_and_marks_saved_ones() {
        let root = std::env::temp_dir().join(format!("clio-import-test-{}", std::process::id()));
        let everhour = root.join("Everhour Exports");
        let clio = root.join("Clio Exports");
        fs::create_dir_all(&everhour).unwrap();
        fs::create_dir_all(&clio).unwrap();
        let nov = everhour.join("Monthly_Timesheet_2026-Nov.csv");
        fs::write(
            &nov,
            "Monthly Timesheet,,,,,,\r\n\"Period: Nov 3 - Nov 13, 2026\",,,,,,\r\nDay,Time\r\n",
        )
        .unwrap();
        fs::write(
            everhour.join("Monthly_Timesheet_2026-Dec.csv"),
            "\u{feff}\"Monthly Timesheet\"\n\"Period: Dec 1 - Dec 31, 2026\"\nDay,Time\n",
        )
        .unwrap();
        fs::write(everhour.join("other.csv"), "a,b\r\n1,2\r\n").unwrap();
        let everhour_dir = everhour.to_string_lossy().into_owned();
        let clio_dir = clio.to_string_lossy().into_owned();

        let subfolders = list_subfolders(root.to_string_lossy().into_owned()).unwrap();
        assert_eq!(subfolders.len(), 2);
        assert_eq!(list_csv_files(everhour_dir.clone()).unwrap().len(), 3);

        let sheets = list_timesheets(everhour_dir.clone(), clio_dir.clone()).unwrap();
        let mut periods: Vec<_> = sheets.iter().map(|s| s.period.clone().unwrap()).collect();
        periods.sort();
        assert_eq!(periods, ["Dec 1 - Dec 31, 2026", "Nov 3 - Nov 13, 2026"]);
        assert!(sheets.iter().all(|s| !s.exported));

        let saved = save_export(
            nov.to_string_lossy().into_owned(),
            clio_dir.clone(),
            "date\r\n".into(),
        )
        .unwrap();
        assert!(saved.ends_with("Clio Exports/Monthly_Timesheet_2026-Nov - Clio import.csv"));
        assert_eq!(read_text(saved).unwrap(), "date\r\n");
        let after_save = list_timesheets(everhour_dir, clio_dir).unwrap();
        assert!(
            after_save
                .iter()
                .any(|s| s.exported && s.name == "Monthly_Timesheet_2026-Nov.csv")
        );

        fs::remove_dir_all(&root).unwrap();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            list_subfolders,
            list_csv_files,
            list_timesheets,
            read_text,
            write_text,
            save_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
