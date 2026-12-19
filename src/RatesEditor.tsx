import type { FileInfo } from "./App";
import type { RateRow } from "./convert";

type Props = {
  rates: RateRow[];
  files: FileInfo[];
  currentPath: string | null;
  error: string | null;
  onChange: (rates: RateRow[]) => void;
  onPickFile: (path: string) => void;
  onDone: () => void;
};

export default function RatesEditor({ rates, files, currentPath, error, onChange, onPickFile, onDone }: Props) {
  const update = (index: number, patch: Partial<RateRow>) =>
    onChange(rates.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  return (
    <>
      <header className="toolbar">
        {files.length > 0 && (
          <select className="file-select" value={currentPath ?? ""} onChange={(e) => onPickFile(e.target.value)}>
            {files.map((f) => (
              <option key={f.path} value={f.path}>
                {f.name}
              </option>
            ))}
          </select>
        )}
        <button className="primary" onClick={onDone}>
          Done
        </button>
      </header>
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="rates-table">
          <thead>
            <tr>
              <th>Matter</th>
              <th className="num">Rate ($/hour)</th>
              <th>Non-billable</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rates.map((r, i) => (
              <tr key={i}>
                <td>
                  <input value={r.matter} spellCheck={false} onChange={(e) => update(i, { matter: e.target.value })} />
                </td>
                <td className="num">
                  <input
                    className="num"
                    value={r.rate}
                    inputMode="decimal"
                    onChange={(e) => update(i, { rate: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    checked={r.nonBillable}
                    onChange={(e) => update(i, { nonBillable: e.target.checked })}
                  />
                </td>
                <td>
                  <button className="link danger" onClick={() => onChange(rates.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="secondary" onClick={() => onChange([...rates, { matter: "", rate: "", nonBillable: false }])}>
          Add matter
        </button>
      </div>
    </>
  );
}
