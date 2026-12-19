// Illustrated work site with live-looking detection boxes. Used as the landing page hero.

interface WorkerProps { x: number; s: number; skin: string; shirt: string; helmet: boolean; pose?: "stand" | "carry" }

function Worker({ x, s, skin, shirt, helmet, pose = "stand" }: WorkerProps) {
  // Drawn at 100 units tall-ish around origin (feet centre), then scaled.
  return (
    <g transform={`translate(${x} 400) scale(${s})`}>
      {/* legs + boots */}
      <rect x="-17" y="-92" width="14" height="80" rx="4" fill="#2E3A45" />
      <rect x="3" y="-92" width="14" height="80" rx="4" fill="#2E3A45" />
      <path d="M-20 -14h18v14h-24c0-8 2-14 6-14z" fill="#24282B" />
      <path d="M2 -14h18c4 0 6 6 6 14H2z" fill="#24282B" />
      {/* torso */}
      <rect x="-24" y="-170" width="48" height="84" rx="10" fill={shirt} />
      {/* hi-vis vest */}
      <path d="M-24 -160l14 -8 10 22 10 -22 14 8v70h-48z" fill="#F07F1A" />
      <rect x="-24" y="-122" width="48" height="6" fill="#E9ECEE" />
      <rect x="-24" y="-108" width="48" height="6" fill="#E9ECEE" />
      {/* arms */}
      {pose === "carry" ? (
        <>
          <rect x="-34" y="-166" width="12" height="52" rx="6" fill={shirt} transform="rotate(-18 -28 -166)" />
          <rect x="22" y="-166" width="12" height="44" rx="6" fill={shirt} transform="rotate(-60 28 -166)" />
          <rect x="38" y="-214" width="70" height="10" rx="2" fill="#8C6A3F" />
        </>
      ) : (
        <>
          <rect x="-36" y="-166" width="12" height="70" rx="6" fill={shirt} />
          <rect x="24" y="-166" width="12" height="70" rx="6" fill={shirt} />
          <circle cx="-30" cy="-94" r="6" fill={skin} />
          <circle cx="30" cy="-94" r="6" fill={skin} />
        </>
      )}
      {/* neck + head */}
      <rect x="-6" y="-182" width="12" height="14" fill={skin} />
      <circle cx="0" cy="-198" r="19" fill={skin} />
      {helmet ? (
        <>
          <path d="M-21 -204a21 21 0 0 1 42 0z" fill="#F5C400" />
          <rect x="-26" y="-206" width="52" height="6" rx="3" fill="#E0B000" />
          <rect x="-2" y="-224" width="4" height="18" rx="2" fill="#E0B000" />
        </>
      ) : (
        <path d="M-19 -202c2 -14 10 -18 19 -18s17 4 19 18c-6 -6 -12 -7 -19 -7s-13 1 -19 7z" fill="#2A221E" />
      )}
    </g>
  );
}

interface TagProps { x: number; y: number; w: number; h: number; tone: "ok" | "stop"; text: string; delay: number }

function Tag({ x, y, w, h, tone, text, delay }: TagProps) {
  const color = tone === "ok" ? "var(--safe)" : "var(--stop)";
  const c = 16;
  const per = 2 * (w + h);
  return (
    <g className="scene-tag" style={{ animationDelay: `${delay}s` }}>
      <rect x={x} y={y} width={w} height={h} fill="none" stroke={color} strokeWidth="2.5"
        strokeDasharray={per} strokeDashoffset={per} className="scene-tag__frame" style={{ animationDelay: `${delay}s` }} />
      {[[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]].map(([px, py, dx, dy], i) => (
        <path key={i} d={`M${px} ${py + dy * c}V${py}H${px + dx * c}`} stroke={color} strokeWidth="5" fill="none" />
      ))}
      <rect x={x - 1} y={y - 26} width={text.length * 8.6 + 18} height="26" fill={color} />
      <text x={x + 8} y={y - 8.5} fill="#fff" className="scene-tag__text">{text}</text>
    </g>
  );
}

export function SiteScene() {
  return (
    <svg className="scene" viewBox="0 0 640 440" role="img"
      aria-label="Three workers on a site. Two are marked compliant in green; one is marked in red as missing a safety helmet.">
      <defs>
        <linearGradient id="scan" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#7FD1FF" stopOpacity="0" />
          <stop offset="1" stopColor="#7FD1FF" stopOpacity="0.55" />
        </linearGradient>
        <pattern id="blocks" width="80" height="40" patternUnits="userSpaceOnUse">
          <rect width="80" height="40" fill="#CDD1CC" />
          <path d="M0 39.5h80M40 0v20M0 19.5h80M79.5 20v20" stroke="#BCC1BB" />
        </pattern>
      </defs>
      {/* wall, ground and scaffold */}
      <rect width="640" height="440" fill="url(#blocks)" />
      <rect y="398" width="640" height="42" fill="#9EA39C" />
      <rect y="398" width="640" height="4" fill="#878C85" />
      <g stroke="#5D676F" strokeWidth="6">
        <path d="M40 40v360M600 40v360M40 70h560M40 230h560" />
        <path d="M40 70l160 160M600 70l-160 160" strokeWidth="3" opacity=".6" />
      </g>
      <rect x="0" y="22" width="640" height="18" fill="#47525B" />
      <rect x="0" y="22" width="640" height="4" fill="#5E6A73" />
      {/* hazard tape on the barrier */}
      <g transform="translate(470 318)">
        <rect width="150" height="16" fill="#1C2226" />
        {Array.from({ length: 9 }).map((_, i) => (
          <path key={i} d={`M${i * 20 - 6} 16l12-16h10l-12 16z`} fill="#F5C400" />
        ))}
        <rect x="8" y="16" width="8" height="66" fill="#5D676F" />
        <rect x="134" y="16" width="8" height="66" fill="#5D676F" />
      </g>

      <Worker x={130} s={1} skin="#B57A52" shirt="#35607E" helmet />
      <Worker x={300} s={0.86} skin="#8A573A" shirt="#4E5A2F" helmet pose="carry" />
      <Worker x={470} s={0.94} skin="#C48B63" shirt="#6B3E3E" helmet={false} />

      <Tag x={88} y={170} w={84} h={232} tone="ok" text="Compliant" delay={1.1} />
      <Tag x={262} y={206} w={110} h={196} tone="ok" text="Compliant" delay={1.35} />
      <Tag x={428} y={186} w={84} h={216} tone="stop" text="Missing: Safety helmet" delay={1.6} />

      <rect className="scene-scan" x="0" y="-80" width="640" height="80" fill="url(#scan)" />
    </svg>
  );
}
