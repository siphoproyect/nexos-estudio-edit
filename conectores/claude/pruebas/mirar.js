// Temporal, con conector-explorar.yml.
const fs = require('fs'); const path = require('path');
const palabras = ['claude_desktop_config', 'Claude-Data', '.mcpb', 'irtualization active', 'second-instance', 'devirtualizeMsixPath', 'installDxt', 'isLocalDevMcpEnabled', 'open-file'];
const archivos = [];
(function andar(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') andar(r); } else if (/\.(c|m)?js$/.test(e.name)) archivos.push(r); } })(process.argv[2]);
const textos = archivos.map((r) => [r, fs.readFileSync(r, 'utf8')]);
console.log(textos.filter(([, t]) => t.length > 50000).map(([r, t]) => `${r} ${t.length}`).slice(0, 60).join('\n'));
for (const p of palabras) {
  console.log(`##### ${p}`); let n = 0; const vistos = new Set();
  for (const [r, t] of textos) for (let i = t.indexOf(p); i >= 0 && n < 12; i = t.indexOf(p, i + 400)) {
    const trozo = t.slice(Math.max(0, i - 350), i + 450).replace(/\s+/g, ' ');
    if (vistos.has(trozo)) continue; vistos.add(trozo); n += 1; console.log(`[${path.basename(r)}] ${trozo}\n`);
  }
}
