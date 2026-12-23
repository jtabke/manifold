import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Activity,
  Box,
  Compass,
  Download,
  FileCode2,
  GitCompareArrows,
  LayoutGrid,
  Search,
  Sparkles,
  Table2,
} from "lucide-react";
import { PHYSICS_BLOCK_LIBRARY } from "../physicsLibrary";
import {
  choosePythonFolder,
  pythonModels,
  refreshPythonModels,
  type PythonModelEntry,
} from "../pythonModelRunner";

export type SpatialAddAction = {
  id: string;
  label: string;
  category: "Python Model" | "Physics Block" | "Systems Card" | "Canvas";
  detail: string;
  keywords: string;
  run: () => void;
};

type Props = {
  open: boolean;
  at: { x: number; y: number };
  initialQuery?: string;
  onClose: () => void;
  onAddEquation: (text: string) => void;
  onAddPhysicsBlock: (templateId: string) => void;
  onAddDesignSpace?: () => void;
  onAddMatrix: () => void;
  onAddCrossover: () => void;
  onAddMission: () => void;
  onAddBlueprint: () => void;
  onAddSynthesizer?: () => void;
  onTidyCanvas: () => void;
  onExportBrief: () => void;
  onImportCsv?: () => void;
  onAddPythonModel?: (entry: PythonModelEntry) => void;
  hasCsvDataset?: boolean;
  onCreateCsvCurve?: () => void;
};

/** Blender-style Shift+A / "/" cursor-anchored fuzzy spatial add palette.
 * Lets engineers drop scoped physics blocks, live systems cards, tidy actions,
 * or type an equation directly under the pointer in two keystrokes. */
export function SpatialAddPalette({
  open,
  at,
  initialQuery = "",
  onClose,
  onAddEquation,
  onAddPhysicsBlock,
  onAddDesignSpace,
  onAddMatrix,
  onAddCrossover,
  onAddMission,
  onAddBlueprint,
  onAddSynthesizer,
  onTidyCanvas,
  onExportBrief,
  onImportCsv,
  onAddPythonModel,
  hasCsvDataset,
  onCreateCsvCurve,
}: Props) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const python = useSyncExternalStore(pythonModels.subscribe, pythonModels.get);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setActiveIdx(0);
      void refreshPythonModels();
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, initialQuery]);

  // Choosing a folder replaces its form, so continue from the search field.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [python.folder]);

  const actions = useMemo<SpatialAddAction[]>(
    () => [
      ...(onAddPythonModel
        ? python.models.map((m) => ({
            id: `python:${m.id}`,
            label: m.declaration?.name ?? m.id,
            category: "Python Model" as const,
            detail: m.error ?? `${m.declaration!.function}() in ${m.file}`,
            keywords:
              `python model ${m.id} ${m.file ?? ""} ${m.declaration?.name ?? ""}`.toLowerCase(),
            run: () => onAddPythonModel(m),
          }))
        : []),
      ...PHYSICS_BLOCK_LIBRARY.map((b) => ({
        id: `block:${b.id}`,
        label: b.name,
        category: "Physics Block" as const,
        detail: b.summary,
        keywords:
          `${b.id} ${b.name} ${b.category} ${b.summary} ${b.inputs.map((i) => i.symbol).join(" ")}`.toLowerCase(),
        run: () => onAddPhysicsBlock(b.id),
      })),
      ...(onAddDesignSpace
        ? [
            {
              id: "card:search",
              label: "Design Space Map (2D)",
              category: "Systems Card" as const,
              detail:
                "Auto-discover upstream drivers & constraints into a live 2D trade map",
              keywords:
                "design space search map trade explore optimize pareto monte carlo",
              run: onAddDesignSpace,
            },
          ]
        : []),
      {
        id: "card:blueprint",
        label: "Parametric 2D Blueprint",
        category: "Systems Card",
        detail:
          "Live 2D geometry, clearances, packaging envelope & bidirectional drag handles",
        keywords:
          "blueprint cad geometry 2d sketch envelope clearance rotor wing beam enclosure",
        run: onAddBlueprint,
      },
      ...(onAddSynthesizer
        ? [
            {
              id: "card:synthesizer",
              label: "Discrete BOM Synthesizer",
              category: "Systems Card" as const,
              detail:
                "Combine CSV hardware catalogs × continuous sizing optimization into a Pareto BOM frontier",
              keywords:
                "synthesizer bom catalog csv pareto ots discrete continuous optimize trade",
              run: onAddSynthesizer,
            },
          ]
        : []),
      {
        id: "card:matrix",
        label: "Executive Decision Matrix",
        category: "Systems Card",
        detail:
          "Rank all studies, subsystem variants & CSV catalogs under closed-loop sizing",
        keywords:
          "matrix decision scoreboard rank compare architectures trade study",
        run: onAddMatrix,
      },
      {
        id: "card:crossover",
        label: "Multi-Architecture Crossover Curve",
        category: "Systems Card",
        detail:
          "Sweep any operating parameter across architectures with exact crossover pins",
        keywords: "crossover sweep curve range electric hybrid fuel compare",
        run: onAddCrossover,
      },
      {
        id: "card:mission",
        label: "Multi-Phase Duty Cycle / Mission",
        category: "Systems Card",
        detail:
          "Sequential transient state-space ODE (thermal, charge, pressure, mass) with worksheet sync",
        keywords:
          "mission duty cycle timeline transient phase state space thermal soc voltage",
        run: onAddMission,
      },
      ...(onImportCsv
        ? [
            {
              id: "canvas:import-csv",
              label: "Import CSV Datasheet…",
              category: "Canvas" as const,
              detail:
                "Drop a manufacturer CSV table to bind measurements or fit compiled interp() curves",
              keywords:
                "import csv datasheet table file measurements motor battery aero",
              run: onImportCsv,
            },
          ]
        : []),
      ...(hasCsvDataset && onCreateCsvCurve
        ? [
            {
              id: "canvas:csv-curve",
              label: "CSV Datasheet → Compiled interp() Curve",
              category: "Canvas" as const,
              detail:
                "Fit an imported CSV table into a units-checked compiled interp() equation (≤12 knots)",
              keywords:
                "csv table datasheet interp curve lookup fit motor propeller battery",
              run: onCreateCsvCurve,
            },
          ]
        : []),
      {
        id: "canvas:tidy",
        label: "Tidy Canvas Zones",
        category: "Canvas",
        detail:
          "Arrange equations, subsystem blocks & live cards into non-overlapping zones",
        keywords: "tidy layout organize arrange clean align zones",
        run: onTidyCanvas,
      },
      {
        id: "canvas:brief",
        label: "Export HTML Design Brief",
        category: "Canvas",
        detail:
          "Download a standalone offline-ready engineering design review report",
        keywords: "export html brief report pdf share summary",
        run: onExportBrief,
      },
    ],
    [
      onAddPhysicsBlock,
      onAddDesignSpace,
      onAddBlueprint,
      onAddSynthesizer,
      onAddMatrix,
      onAddCrossover,
      onAddMission,
      onTidyCanvas,
      onExportBrief,
      onImportCsv,
      onAddPythonModel,
      python,
      hasCsvDataset,
      onCreateCsvCurve,
    ],
  );

  const trimmed = query.trim();
  const looksLikeEquation =
    trimmed.length >= 3 && /(=|:=|<=|>=|<|>)/.test(trimmed);

  const filtered = useMemo(() => {
    const q = trimmed.toLowerCase();
    if (!q) return actions;
    const tokens = q.split(/\s+/).filter(Boolean);
    return actions.filter((a) =>
      tokens.every(
        (t) => a.keywords.includes(t) || a.label.toLowerCase().includes(t),
      ),
    );
  }, [actions, trimmed]);

  useEffect(() => {
    setActiveIdx(0);
  }, [trimmed]);

  if (!open) return null;

  const left = Math.max(12, Math.min(window.innerWidth - 380, at.x - 160));
  const top = Math.max(56, Math.min(window.innerHeight - 380, at.y - 18));

  const executeSelection = (idx: number) => {
    if (looksLikeEquation && (filtered.length === 0 || idx === -1)) {
      onAddEquation(trimmed);
      onClose();
      return;
    }
    const chosen = filtered[idx];
    if (chosen) {
      chosen.run();
      onClose();
    } else if (trimmed) {
      onAddEquation(trimmed);
      onClose();
    }
  };

  const iconFor = (id: string) => {
    if (id.startsWith("python:")) return <FileCode2 size={14} />;
    if (id.startsWith("block:")) return <Box size={14} />;
    if (id === "card:blueprint") return <Compass size={14} />;
    if (id === "card:matrix") return <Table2 size={14} />;
    if (id === "card:crossover") return <GitCompareArrows size={14} />;
    if (id === "card:mission") return <Activity size={14} />;
    if (id === "canvas:tidy") return <LayoutGrid size={14} />;
    if (id === "canvas:brief") return <Download size={14} />;
    return <Sparkles size={14} />;
  };

  return (
    <div
      className="sap-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sap-panel"
        role="dialog"
        aria-label="Quick Add on Canvas"
        data-spatial-add-palette=""
        style={{ left, top }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="sap-input-row">
          <Search size={14} className="sap-search-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="Add block, blueprint, matrix, mission, or type equation…"
            aria-label="Search blocks, cards, or type an equation"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) =>
                  filtered.length ? (i + 1) % filtered.length : 0,
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) =>
                  filtered.length
                    ? (i - 1 + filtered.length) % filtered.length
                    : 0,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                executeSelection(
                  looksLikeEquation && !filtered.length ? -1 : activeIdx,
                );
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>

        {/^\s*python/i.test(query) && python.folder !== undefined && (
          <PythonFolder
            folder={python.folder}
            models={python.models.length}
            onCancel={() => inputRef.current?.focus()}
          />
        )}
        <div className="sap-list" role="listbox">
          {looksLikeEquation && (
            <button
              type="button"
              className="sap-item sap-eq-item"
              data-active={!filtered.length || undefined}
              onClick={() => {
                onAddEquation(trimmed);
                onClose();
              }}
            >
              <Sparkles size={14} />
              <div>
                <strong>Add equation: {trimmed}</strong>
                <small>Drop directly onto canvas at cursor</small>
              </div>
              <span className="sap-cat">Equation</span>
            </button>
          )}
          {filtered.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              data-active={idx === activeIdx || undefined}
              className="sap-item"
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => executeSelection(idx)}
            >
              {iconFor(item.id)}
              <div>
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
              </div>
              <span className="sap-cat">{item.category}</span>
            </button>
          ))}
          {!filtered.length && !looksLikeEquation && (
            <div className="sap-empty">
              No matching block or card — type an equation like{" "}
              <code>v = 25 m/s</code> and press Enter.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Where the Python models come from. Naming a folder does not run anything. */
function PythonFolder({
  folder,
  models,
  onCancel,
}: {
  folder: string | null | undefined;
  models: number;
  onCancel: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(folder ?? "");
  const [error, setError] = useState("");
  useEffect(() => {
    setValue(folder ?? "");
    setEditing(false);
  }, [folder]);
  if (folder && !editing)
    return (
      <div className="sap-folder" data-python-folder="">
        <span title={folder}>
          {models ? "From" : "No models yet in"} {folder}
        </span>
        <button type="button" onClick={() => setEditing(true)}>
          Change
        </button>
      </div>
    );
  return (
    <form
      className="sap-folder"
      data-python-folder=""
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        setEditing(false);
        onCancel();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        choosePythonFolder(value.trim()).catch((e) => setError(e.message));
      }}
    >
      <label htmlFor="python-folder">Folder with your Python files</label>
      <div>
        <input
          id="python-folder"
          value={value}
          placeholder="/home/you/project/models"
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" disabled={!value.trim()}>
          Use folder
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
