import { useEffect, useState } from "react";
import { api } from "./api";

export interface Department { id: string; name: string }
export interface Camera { id: string; department_id: string; name: string; location: string | null }
export interface Structure { departments: Department[]; cameras: Camera[] }

const EVENT = "sn:structure-changed";

/** Call after departments or cameras change, so the menu tree reloads. */
export function structureChanged() {
  window.dispatchEvent(new Event(EVENT));
}

/** The organisation's departments and cameras (for the menu and page titles). */
export function useStructure(enabled = true): Structure | null {
  const [data, setData] = useState<Structure | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => api<Structure>("/org/structure").then((r) => alive && setData(r)).catch(() => {});
    load();
    window.addEventListener(EVENT, load);
    return () => { alive = false; window.removeEventListener(EVENT, load); };
  }, [enabled]);
  return data;
}

export const cameraLabel = (c: Camera) => (c.location ? `${c.name} (${c.location})` : c.name);

/** Shown in place of a camera for a violation found in an uploaded photo or video. */
export function uploadedLabel(source: string): string {
  return source === "video" ? "Uploaded Video" : source === "image" ? "Uploaded Photo" : "Uploaded";
}
