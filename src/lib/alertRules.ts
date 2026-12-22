// When does a live camera raise a violation alert?
// 1. Confirm: an item counts as missing only if it was missing in at least 80% of the checks of the last 3 seconds.
//    On a slow computer that makes fewer checks, the window stretches back to the check that makes it 3 seconds long.
// 2. Quiet: the same item on the same camera alerts again only after 5 minutes,
//    unless a new item goes missing or more workers become non-compliant.
// The quiet times are kept in localStorage, so they hold after a page reload.

export const CONFIRM_MS = 3000;
export const CONFIRM_SHARE = 0.8;
export const QUIET_MS = 5 * 60_000;
const MIN_SAMPLES = 3; // never decide on fewer checks than this
const MAX_GAP_MS = 4000; // a longer pause between checks (camera stopped, tab hidden) starts a fresh window

export interface Check { t: number; missing: string[]; red: number }
interface Quiet { items: Record<string, number>; red: number; at: number }

export class AlertGate {
  private checks: Check[] = [];
  constructor(readonly key: string, private readonly store: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage !== "undefined" ? localStorage : null) {}

  private load(): Quiet {
    try {
      const v = JSON.parse(this.store?.getItem(`sn.alertQuiet.${this.key}`) ?? "null");
      if (v && typeof v === "object") return { items: v.items ?? {}, red: v.red ?? 0, at: v.at ?? 0 };
    } catch { /* ignore */ }
    return { items: {}, red: 0, at: 0 };
  }
  private save(q: Quiet) { this.store?.setItem(`sn.alertQuiet.${this.key}`, JSON.stringify(q)); }

  /** Clears the 3-second window (camera stopped or switched). Quiet times are kept. */
  reset() { this.checks = []; }

  /**
   * Adds one check. Returns the confirmed missing items and non-compliant count when an alert is due, otherwise null.
   */
  add(check: Check): { missing: string[]; red: number } | null {
    const prev = this.checks[this.checks.length - 1];
    if (prev && check.t - prev.t > MAX_GAP_MS) this.checks = [];
    this.checks.push(check);
    // The window starts at the newest check that is at least 3 seconds old (with a little timer slack).
    let first = -1;
    for (let i = this.checks.length - 1; i >= 0; i--) if (check.t - this.checks[i].t >= CONFIRM_MS * 0.9) { first = i; break; }
    if (first < 0) return null;
    this.checks = this.checks.slice(first);
    const win = this.checks;
    if (win.length < MIN_SAMPLES) return null;

    const n = win.length;
    const counts = new Map<string, number>();
    for (const c of win) for (const m of new Set(c.missing)) counts.set(m, (counts.get(m) ?? 0) + 1);
    const confirmed = [...counts].filter(([, k]) => k / n >= CONFIRM_SHARE).map(([m]) => m).sort();
    if (!confirmed.length) return null;
    // Workers counted as non-compliant: the number seen in most of the confirming checks (the median).
    const reds = win.filter((c) => c.red > 0).map((c) => c.red).sort((a, b) => a - b);
    const red = reds[Math.floor(reds.length / 2)] ?? 0;

    const q = this.load();
    const quiet = (m: string) => m in q.items && check.t - q.items[m] < QUIET_MS;
    const newItem = confirmed.some((m) => !quiet(m));
    const moreWorkers = check.t - q.at < QUIET_MS && red > q.red;
    if (!newItem && !moreWorkers) return null;

    for (const m of confirmed) q.items[m] = check.t;
    q.red = red;
    q.at = check.t;
    this.save(q);
    this.checks = []; // the next alert needs a fresh 3-second window
    return { missing: confirmed, red };
  }
}
