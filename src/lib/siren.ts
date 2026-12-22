// Alert siren through this computer's speaker (Web Audio, no sound file needed).
// A factory hooter can be added later in soundAlert(), next to the speaker siren.

let ctx: AudioContext | null = null;
const MUTE_KEY = "sn.sirenMuted";

export const isMuted = () => localStorage.getItem(MUTE_KEY) === "1";
export const setMuted = (m: boolean) => localStorage.setItem(MUTE_KEY, m ? "1" : "0");

/** Browsers only allow sound after a click on the page: call this from a click (e.g. Start Camera). */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
  } catch { /* no audio on this device */ }
}

/** Two-tone industrial siren, about 2.4 seconds. */
function speakerSiren(): boolean {
  if (!ctx || ctx.state !== "running") return false;
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "square";
  for (let i = 0; i < 6; i++) osc.frequency.setValueAtTime(i % 2 ? 660 : 880, t0 + i * 0.4);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.05);
  gain.gain.setValueAtTime(0.18, t0 + 2.3);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.4);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + 2.45);
  return true;
}

/** Sounds the alert. Returns true if the siren actually played (not muted, audio allowed). */
export function soundAlert(): boolean {
  if (isMuted()) return false;
  return speakerSiren();
}
