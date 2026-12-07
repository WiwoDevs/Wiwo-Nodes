/**
 * Porta el Thinking Orb de WiWO Ops (src/estilos/thinking-orb.css de su repositorio) a wiwo.sac:
 * todo queda bajo .orbe-ops y los @keyframes llevan el prefijo ops-, para no chocar con el orbe del
 * login (.orbe-wiwo) ni con el de Lab, que usan los mismos nombres de capas.
 *
 * Uso: node scripts/port-ops-orb.cjs <thinking-orb.css de Ops> [src/styles/ops-orb.css]
 * Solo herramienta de desarrollo: no corre en el build ni en producción.
 */
const fs = require("fs");
const postcss = require("postcss");
const src = process.argv[2];
const out = process.argv[3] || "src/styles/ops-orb.css";
if (!src) {
  console.error("Uso: node scripts/port-ops-orb.cjs <thinking-orb.css de Ops> [salida]");
  process.exit(1);
}
const css = fs.readFileSync(src, "utf8");
const root = postcss.parse(css);
const frames = new Set();
root.walkAtRules(/keyframes$/, (at) => { frames.add(at.params.trim()); });
root.walkAtRules(/keyframes$/, (at) => { at.params = "ops-" + at.params.trim(); });
const inKeyframes = (node) => { for (let p = node.parent; p; p = p.parent) if (p.type === "atrule" && /keyframes$/.test(p.name)) return true; return false; };
root.walkRules((rule) => {
  if (inKeyframes(rule)) return;
  rule.selectors = rule.selectors.map((s) => {
    if (s.includes(".orbe-wiwo")) return s.replace(/\.orbe-wiwo/g, ".orbe-ops");
    if (s.startsWith(".orbe-quieto")) return s.replace(".orbe-quieto", ".orbe-ops.orbe-quieto");
    return ".orbe-ops " + s;
  });
});
const names = [...frames].sort((a, b) => b.length - a.length);
root.walkDecls(/^animation(-name)?$/, (decl) => {
  decl.value = decl.value.replace(/[A-Za-z_][\w-]*/g, (word) => (frames.has(word) ? "ops-" + word : word));
});
// Puente de tokens con los valores de Ops (tokens.css), para que se vea igual que allá.
root.walkRules((rule) => {
  if (rule.selector !== ".orbe-ops") return;
  rule.walkDecls((d) => {
    if (d.prop === "--shape-full") d.value = "999px";
    if (d.prop === "--ease-expressive") d.value = "cubic-bezier(.2, .8, .2, 1)";
    if (d.prop === "--motion-medium") d.value = "280ms";
  });
});
const header = `/*
 * Thinking Orb de WiWO Ops (src/estilos/thinking-orb.css de Ops, que lo porta de neo.wiwo.me),
 * usado por el orbe de ayuda de wiwo.sac (OpsOrb.tsx). ARCHIVO GENERADO desde el de Ops con
 * scripts/port-ops-orb.cjs: todo queda bajo .orbe-ops y los @keyframes llevan el prefijo
 * ops-, para no mezclarse con el orbe del login (.orbe-wiwo, wiwo-orb.css) ni con el de Lab
 * (.wiwo-orb-stage, thinking-orb.css), que usan los mismos nombres de capas. No editar a mano.
 */
`;
fs.writeFileSync(out, header + root.toString());
console.log("keyframes", frames.size, "bytes", fs.statSync(out).size);
