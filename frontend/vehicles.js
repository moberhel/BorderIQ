// Representative model photos are shown where available; the neutral render
// remains as a fallback. Photo sources and licenses: photo-credits.html.

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const SUVS = ["urus", "cullinan", "g-63", "g63", "cayenne", "bentayga", "range-rover", "escalade", "purosangue", "dbx"];
function bodyKind(v) { return SUVS.some((s) => slug(v.model).includes(s)) ? "suv" : "coupe"; }

document.addEventListener("error", (event) => {
  if (event.target instanceof HTMLImageElement && event.target.matches(".vimg img")) event.target.remove();
}, true);

// A studio shot after hours: graphite backdrop, one overhead spotlight, the car in shadow.
function silhouette(v) {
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
      <radialGradient id="${id}-bg" cx="50%" cy="20%" r="80%"><stop offset="0" stop-color="#2a2a2d"/><stop offset=".6" stop-color="#161617"/><stop offset="1" stop-color="#0f0f10"/></radialGradient>
      <linearGradient id="${id}-car" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a4a4f"/><stop offset=".5" stop-color="#232326"/><stop offset="1" stop-color="#121214"/></linearGradient>
      <radialGradient id="${id}-fl" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ededed" stop-opacity=".10"/><stop offset="1" stop-color="#ededed" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="340" height="200" fill="url(#${id}-bg)"/>
    <ellipse cx="170" cy="150" rx="150" ry="20" fill="url(#${id}-fl)"/>
    <ellipse cx="170" cy="146" rx="132" ry="8" fill="#000" opacity=".55"/>
    <g transform="translate(0,10)">
      <path d="${body}" fill="url(#${id}-car)" stroke="#8a8a90" stroke-opacity=".35" stroke-width="1"/>
      <path d="${glass}" fill="#101012" stroke="#a1a1a6" stroke-opacity=".25"/>
      <path d="M30 100 H312" stroke="#ededed" stroke-opacity=".12" stroke-width=".8"/>
      <circle cx="90" cy="122" r="21" fill="#0b0b0c" stroke="#2e2e31" stroke-width="2"/><circle cx="90" cy="122" r="10" fill="#1d1d20" stroke="#85858b" stroke-opacity=".4"/>
      <circle cx="254" cy="122" r="21" fill="#0b0b0c" stroke="#2e2e31" stroke-width="2"/><circle cx="254" cy="122" r="10" fill="#1d1d20" stroke="#85858b" stroke-opacity=".4"/>
    </g>
  </svg>`;
}

/** Returns HTML for a vehicle image block. size: "thumb" | "hero" | "card". */
function vehicleImg(v, size = "thumb") {
  if (!v) return "";
  const src = `img/vehicles/${slug(v.make)}-${slug(v.model)}.jpg`;
  return `<div class="vimg vimg-${size}">${silhouette(v)}<img src="${src}" alt="Representative photo of a ${esc(v.make)} ${esc(v.model)}; not the inventory vehicle" loading="lazy"><a class="vimg-credit" href="photo-credits.html" target="_blank" rel="noopener">Model photo · credits ↗</a></div>`;
}
