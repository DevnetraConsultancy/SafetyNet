import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { getEngine } from "../lib/detector";

export interface Ann { label: string; x: number; y: number; w: number; h: number }

const CLASS_COLORS: Record<string, string> = {
  person: "#FFC400",
  helmet: "#13824B", vest: "#13824B", shoes: "#13824B", phone: "#D2232A",
};
const colorFor = (l: string) => CLASS_COLORS[l] ?? (l.startsWith("no_") ? "#D2232A" : "#FFC400");
export const classLabel = (c: string) =>
  c === "person" ? "Person" : c === "phone" ? "Mobile Phone" : c.startsWith("no_") ? `No ${c.slice(3)}` : c.charAt(0).toUpperCase() + c.slice(1);

type Drag =
  | { kind: "draw"; sx: number; sy: number }
  | { kind: "move"; i: number; sx: number; sy: number; orig: Ann }
  | { kind: "resize"; i: number; corner: "nw" | "ne" | "sw" | "se"; orig: Ann };

interface Props {
  src: string;
  width: number;
  height: number;
  classes: string[];
  initial: Ann[];
  /** False while the boxes are only the model's suggestions: they can then be saved without a change. */
  checked: boolean;
  onSave: (a: Ann[]) => Promise<void>;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

export function Annotator({ src, width, height, classes, initial, checked, onSave, onClose, onPrev, onNext }: Props) {
  const [anns, setAnns] = useState<Ann[]>(initial);
  const [sel, setSel] = useState<number | null>(null);
  const [cls, setCls] = useState(classes[1] ?? classes[0]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<Ann | null>(null);
  const [busy, setBusy] = useState<"" | "suggest" | "save">("");
  const [msg, setMsg] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => { setAnns(initial); setSel(null); setDirty(false); setMsg(null); }, [initial, src]);

  const update = (next: Ann[]) => { setAnns(next); setDirty(true); };

  function pt(e: RPointerEvent) {
    const r = svgRef.current!.getBoundingClientRect();
    return {
      x: Math.min(width, Math.max(0, ((e.clientX - r.left) / r.width) * width)),
      y: Math.min(height, Math.max(0, ((e.clientY - r.top) / r.height) * height)),
    };
  }

  function down(e: RPointerEvent, target?: { i: number; corner?: "nw" | "ne" | "sw" | "se" }) {
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = pt(e);
    if (target?.corner) setDrag({ kind: "resize", i: target.i, corner: target.corner, orig: anns[target.i] });
    else if (target) { setSel(target.i); setDrag({ kind: "move", i: target.i, sx: p.x, sy: p.y, orig: anns[target.i] }); }
    else { setSel(null); setDrag({ kind: "draw", sx: p.x, sy: p.y }); }
  }

  function move(e: RPointerEvent) {
    if (!drag) return;
    const p = pt(e);
    if (drag.kind === "draw") {
      setDraft({ label: cls, x: Math.min(drag.sx, p.x), y: Math.min(drag.sy, p.y), w: Math.abs(p.x - drag.sx), h: Math.abs(p.y - drag.sy) });
    } else if (drag.kind === "move") {
      const o = drag.orig;
      const x = Math.min(width - o.w, Math.max(0, o.x + p.x - drag.sx));
      const y = Math.min(height - o.h, Math.max(0, o.y + p.y - drag.sy));
      update(anns.map((a, i) => (i === drag.i ? { ...a, x, y } : a)));
    } else {
      const o = drag.orig;
      let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      if (drag.corner.includes("w")) x1 = p.x; else x2 = p.x;
      if (drag.corner.includes("n")) y1 = p.y; else y2 = p.y;
      update(anns.map((a, i) => (i === drag.i ? { ...a, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) } : a)));
    }
  }

  function up() {
    if (drag?.kind === "draw" && draft && draft.w > 6 && draft.h > 6) {
      update([...anns, draft]);
      setSel(anns.length);
    }
    setDraft(null);
    setDrag(null);
  }

  const remove = useCallback((i: number) => { setAnns((a) => a.filter((_, j) => j !== i)); setSel(null); setDirty(true); }, []);

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.target as HTMLElement).tagName === "SELECT") return;
      if ((e.key === "Delete" || e.key === "Backspace") && sel !== null) { e.preventDefault(); remove(sel); }
      if (e.key === "Escape") setSel(null);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [sel, remove]);

  async function suggest() {
    setBusy("suggest");
    setMsg(null);
    try {
      const engine = await getEngine();
      const dets = await engine.detect(imgRef.current!);
      const found = dets.filter((d) => classes.includes(d.label)).map(({ label, x, y, w, h }) => ({ label, x, y, w, h }));
      update([...anns, ...found]);
      setMsg(found.length
        ? `${found.length} boxes suggested by ${engine.name}. Check and correct them before saving.`
        : "The current model found nothing here. Draw the boxes by hand.");
    } catch {
      setMsg("The model could not run on this image.");
    } finally {
      setBusy("");
    }
  }

  async function save(next?: () => void) {
    setBusy("save");
    try { await onSave(anns); setDirty(false); setMsg("Annotations saved."); next?.(); }
    catch (e) { setMsg((e as Error).message); }
    finally { setBusy(""); }
  }

  const stroke = Math.max(2, width / 400);
  const handle = Math.max(8, width / 90);
  const font = Math.max(14, width / 45);
  const selected = sel !== null ? anns[sel] : null;

  return (
    <div className="annotator" role="dialog" aria-label="Annotate Image">
      <div className="annotator__bar">
        <button className="btn btn--ghost btn--sm" onClick={onClose}>Close</button>
        <div className="annotator__nav">
          <button className="btn btn--ghost btn--sm" onClick={onPrev} disabled={!onPrev}>Previous</button>
          <button className="btn btn--ghost btn--sm" onClick={onNext} disabled={!onNext}>Next</button>
        </div>
        <button className="btn btn--ghost btn--sm" onClick={suggest} disabled={!!busy}>{busy === "suggest" ? "Running Model…" : "Suggest Boxes"}</button>
        <button className="btn btn--primary btn--sm" onClick={() => save()} disabled={!!busy || (checked && !dirty)}>{busy === "save" ? "Saving…" : dirty || !checked ? "Save Annotations" : "Saved"}</button>
        <button className="btn btn--primary btn--sm" onClick={() => save(onNext)} disabled={!!busy || !onNext}>Save and Next</button>
      </div>

      <div className="annotator__body">
        <div className="annotator__canvas">
          <div className="annotator__frame">
            <img ref={imgRef} src={src} alt="Image Being Annotated" draggable={false} crossOrigin="use-credentials" />
            <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up}>
              {anns.map((a, i) => (
                <g key={i} className={sel === i ? "ann is-sel" : "ann"}>
                  <rect x={a.x} y={a.y} width={a.w} height={a.h} fill={sel === i ? "rgba(255,196,0,.15)" : "transparent"}
                    stroke={colorFor(a.label)} strokeWidth={stroke} onPointerDown={(e) => down(e, { i })} />
                  <text x={a.x + stroke * 2} y={a.y - stroke * 2 < font ? a.y + font + stroke : a.y - stroke * 2}
                    fontSize={font} fill={colorFor(a.label)} stroke="#141414" strokeWidth={font / 6} paintOrder="stroke">{classLabel(a.label)}</text>
                  {sel === i && (["nw", "ne", "sw", "se"] as const).map((c) => (
                    <rect key={c} className={`handle handle--${c}`} width={handle} height={handle}
                      x={(c.includes("w") ? a.x : a.x + a.w) - handle / 2} y={(c.includes("n") ? a.y : a.y + a.h) - handle / 2}
                      onPointerDown={(e) => down(e, { i, corner: c })} />
                  ))}
                </g>
              ))}
              {draft && <rect x={draft.x} y={draft.y} width={draft.w} height={draft.h} fill="none" stroke={colorFor(cls)} strokeWidth={stroke} strokeDasharray={`${stroke * 4} ${stroke * 2}`} />}
            </svg>
          </div>
        </div>

        <aside className="annotator__side">
          <div className="field">
            <label htmlFor="ann-class">Class for New Boxes</label>
            <select id="ann-class" value={cls} onChange={(e) => setCls(e.target.value)}>
              {classes.map((c) => <option key={c} value={c}>{classLabel(c)}</option>)}
            </select>
          </div>
          <p className="panel__hint" style={{ margin: "10px 0 0" }}>
            Drag on the image to draw a box. Click a box to select it, drag to move, drag a corner to resize, Delete to remove.
          </p>

          {selected && sel !== null && (
            <div className="annotator__selected">
              <div className="field">
                <label htmlFor="ann-sel">Selected Box</label>
                <select id="ann-sel" value={selected.label} onChange={(e) => update(anns.map((a, i) => (i === sel ? { ...a, label: e.target.value } : a)))}>
                  {classes.map((c) => <option key={c} value={c}>{classLabel(c)}</option>)}
                </select>
              </div>
              <button className="btn btn--ghost btn--sm" onClick={() => remove(sel)}>Delete Box</button>
            </div>
          )}

          <h3 className="annotator__count">{anns.length} {anns.length === 1 ? "box" : "boxes"}</h3>
          <ul className="annotator__list">
            {anns.map((a, i) => (
              <li key={i}>
                <button className={sel === i ? "is-sel" : ""} onClick={() => setSel(i)}>
                  <span className="swatch" style={{ background: colorFor(a.label) }} />{classLabel(a.label)}
                </button>
              </li>
            ))}
          </ul>
          {msg && <div className="notice" role="status" style={{ marginTop: 12 }}>{msg}</div>}
        </aside>
      </div>
    </div>
  );
}
