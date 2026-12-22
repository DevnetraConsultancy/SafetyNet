import { useEffect, useRef, type ReactNode } from "react";

/** Accessible modal built on <dialog>: Esc and the close button close it; focus stays inside. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    const cancel = (e: Event) => { e.preventDefault(); onClose(); };
    d.addEventListener("cancel", cancel);
    return () => d.removeEventListener("cancel", cancel);
  }, [onClose]);
  return (
    <dialog ref={ref} className={`modal ${wide ? "modal--wide" : ""}`} aria-labelledby="modal-title">
      <div className="modal__head">
        <h2 id="modal-title">{title}</h2>
        <button type="button" className="modal__close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="modal__body">{children}</div>
    </dialog>
  );
}

/** Small copy-to-clipboard button. */
export function CopyButton({ text, label = "Copy Link" }: { text: string; label?: string }) {
  return (
    <button type="button" className="btn btn--ghost btn--sm" onClick={(e) => {
      const b = e.currentTarget;
      const show = (t: string) => { b.textContent = t; setTimeout(() => { b.textContent = label; }, 1500); };
      navigator.clipboard.writeText(text).then(() => show("Copied"), () => show("Copy Failed"));
    }}>{label}</button>
  );
}
