// Vehicle imagery. If a photo exists at img/vehicles/<make>-<model>.jpg it is shown;
// otherwise a studio-style silhouette is rendered so every card still looks finished.
// To use real photography, drop files named like: porsche-911-turbo-s.jpg, lamborghini-urus.jpg

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const SUVS = ["urus", "cullinan", "g-63", "g63", "cayenne", "bentayga", "range-rover", "escalade", "purosangue", "dbx"];
const PALETTES = {
  porsche: ["#2a3a5e", "#0e1830"], lamborghini: ["#3a3a1e", "#12131c"], ferrari: ["#4a1f2a", "#120d18"],
  mclaren: ["#4a3320", "#120e16"], "rolls-royce": ["#2a2f45", "#0b1020"], bentley: ["#1f3a33", "#0b1520"],
  "mercedes-amg": ["#2b3140", "#0c111d"],
};

function bodyKind(v) { return SUVS.some((s) => slug(v.model).includes(s)) ? "suv" : "coupe"; }

function silhouette(v) {
  const [c1, c2] = PALETTES[slug(v.make)] || ["#243a66", "#0b1428"];
  const id = "g" + slug(v.make + v.model);
  const suv = bodyKind(v) === "suv";
  const body = suv
    ? "M26 118 L28 84 Q30 72 46 70 L100 64 Q118 40 150 36 L236 36 Q262 38 272 62 L300 68 Q316 72 316 90 L316 118 Z"
    : "M24 118 L28 104 Q34 94 64 90 L112 82 Q142 54 188 52 Q236 52 262 76 L296 84 Q318 90 320 108 L320 118 Z";
  const glass = suv
    ? "M112 64 Q126 46 152 44 L232 44 Q250 46 258 62 Z"
    : "M126 82 Q148 62 188 60 Q226 60 246 78 Z";
  return `<svg viewBox="0 0 340 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id="${id}-bg" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient>
      <linearGradient id="${id}-car" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b4d78"/><stop offset=".55" stop-color="#16213e"/><stop offset="1" stop-color="#0a1020"/></linearGradient>
      <radialGradient id="${id}-fl" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#cdb07a" stop-opacity=".35"/><stop offset="1" stop-color="#cdb07a" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="340" height="200" fill="url(#${id}-bg)"/>
    <ellipse cx="170" cy="150" rx="150" ry="20" fill="url(#${id}-fl)"/>
    <ellipse cx="170" cy="146" rx="132" ry="8" fill="#000" opacity=".45"/>
    <g transform="translate(0,10)">
      <path d="${body}" fill="url(#${id}-car)" stroke="#5f77ad" stroke-opacity=".55" stroke-width="1"/>
      <path d="${glass}" fill="#0a1226" stroke="#7b92c6" stroke-opacity=".35"/>
      <path d="M30 100 H312" stroke="#cdb07a" stroke-opacity=".5" stroke-width=".8"/>
      <circle cx="90" cy="122" r="21" fill="#060a14" stroke="#2c3b61" stroke-width="2"/><circle cx="90" cy="122" r="10" fill="#1a2644" stroke="#8d9bb5" stroke-opacity=".5"/>
      <circle cx="254" cy="122" r="21" fill="#060a14" stroke="#2c3b61" stroke-width="2"/><circle cx="254" cy="122" r="10" fill="#1a2644" stroke="#8d9bb5" stroke-opacity=".5"/>
    </g>
  </svg>`;
}

/** Returns HTML for a vehicle image block. size: "thumb" | "hero" | "card". */
function vehicleImg(v, size = "thumb") {
  if (!v) return "";
  const src = `img/vehicles/${slug(v.make)}-${slug(v.model)}.jpg`;
  return `<div class="vimg vimg-${size}">${silhouette(v)}<img src="${src}" alt="${esc(v.make)} ${esc(v.model)}" loading="lazy" onerror="this.remove()"></div>`;
}
