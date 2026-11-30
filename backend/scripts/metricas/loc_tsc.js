// LOC con el compilador de TypeScript: toma los archivos que compila tsconfig.build.json, los analiza con el parser
// del lenguaje y clasifica cada línea: código (tiene algún token), comentario (solo comentarios) o en blanco.
const path = require('path');
const ts = require(path.resolve('node_modules/typescript'));
const cfg = ts.getParsedCommandLineOfConfigFile('tsconfig.build.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
const prog = ts.createProgram(cfg.fileNames, cfg.options);
const files = prog.getSourceFiles().filter(f => f.fileName.includes('/backend/src/'));
let loc = 0, blank = 0, comment = 0, code = 0;
for (const sf of files) {
  const text = sf.getFullText();
  const lines = text.split(/\r?\n/); if (lines[lines.length - 1] === '') lines.pop();
  const kind = new Array(lines.length).fill(0);
  const ln = p => sf.getLineAndCharacterOfPosition(p).line;
  const mark = (a, b, v) => { for (let i = ln(a); i <= ln(Math.max(a, b - 1)); i++) kind[i] |= v; };
  const seen = new Set();
  const comments = pos => [...(ts.getLeadingCommentRanges(text, pos) || []), ...(ts.getTrailingCommentRanges(text, pos) || [])]
    .forEach(c => { if (!seen.has(c.pos)) { seen.add(c.pos); mark(c.pos, c.end, 2); } });
  const visit = n => {
    if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return; // los JSDoc son comentarios
    const kids = n.getChildren(sf);
    if (kids.length === 0) { comments(n.pos); if (n.kind !== ts.SyntaxKind.EndOfFileToken) mark(n.getStart(sf), n.end, 1); }
    else kids.forEach(visit);
  };
  visit(sf); comments(sf.endOfFileToken.pos);
  loc += lines.length;
  kind.forEach(k => { if (k & 1) code++; else if (k & 2) comment++; else blank++; });
}
console.log(`TypeScript ${ts.version} · tsconfig.build.json`);
console.log(`Archivos fuente compilados (src, sin pruebas): ${files.length}`);
console.log(`Líneas físicas (LOC):        ${loc}`);
console.log(`  Código (NCLOC):            ${code}`);
console.log(`  Comentario (CLOC):         ${comment}`);
console.log(`  En blanco:                 ${blank}`);
