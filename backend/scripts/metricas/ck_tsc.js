// Métricas CK (Chidamber y Kemerer) de las clases del dominio con el compilador de TypeScript.
// Cada clase del dominio = la entidad + el servicio de su módulo que implementa su comportamiento.
const path = require('path');
const ts = require(path.resolve('node_modules/typescript'));
const cfg = ts.getParsedCommandLineOfConfigFile('tsconfig.build.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
const prog = ts.createProgram(cfg.fileNames, cfg.options);
const chk = prog.getTypeChecker();
const PARES = [
  ['User', 'UsersService'], ['UserHubAssignment', 'UsersService'], ['OneTimeCode', 'AuthService'],
  ['Hub', 'HubsService'], ['InventoryItem', 'InventoryService'], ['QuarantineRecord', 'RadarService'],
  ['Order', 'OrdersService'], ['PrescriptionImage', 'OrdersService'], ['DeliveryPlan', 'PlanAgendaService'],
  ['Drone', 'FleetService'], ['DroneModel', 'FleetService'], ['DroneMaintenance', 'FleetService'],
  ['MissionRoute', 'RoutePlannerService'], ['Mission', 'FlightClockService'], ['FlightIncident', 'FlightIncidentsService'],
  ['DeliveryCode', 'DeliveryService'], ['Geofence', 'GeofencesService'], ['GeofenceChange', 'LegalZonesService'],
  ['WeatherCell', 'WeatherService'], ['CargoManifest', 'ManifestsService'], ['Notification', 'InboxService'],
  ['PrescriptionAccess', 'PrivacyService'],
];
const clases = {};
for (const sf of prog.getSourceFiles()) if (sf.fileName.includes('/backend/src/'))
  ts.forEachChild(sf, n => { if (ts.isClassDeclaration(n) && n.name) clases[n.name.text] = n; });
const esClase = d => ts.isClassDeclaration(d);
function cc(fn) { // complejidad ciclomática de McCabe: 1 + puntos de decisión
  let c = 1;
  const v = n => {
    switch (n.kind) {
      case ts.SyntaxKind.IfStatement: case ts.SyntaxKind.ConditionalExpression: case ts.SyntaxKind.CaseClause:
      case ts.SyntaxKind.ForStatement: case ts.SyntaxKind.ForInStatement: case ts.SyntaxKind.ForOfStatement:
      case ts.SyntaxKind.WhileStatement: case ts.SyntaxKind.DoStatement: case ts.SyntaxKind.CatchClause: c++; break;
      case ts.SyntaxKind.BinaryExpression: {
        const k = n.operatorToken.kind;
        if (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) c++;
      }
    }
    if (n !== fn && (ts.isFunctionLike(n))) { /* funciones internas cuentan en el método que las contiene */ }
    ts.forEachChild(n, v);
  };
  if (fn.body) ts.forEachChild(fn.body, v);
  return c;
}
const metodos = cl => cl.members.filter(m => (ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m)) && m.body);
function dit(cl) { let d = 0, c = cl;
  while (c && c.heritageClauses) { const h = c.heritageClauses.find(h => h.token === ts.SyntaxKind.ExtendsKeyword); if (!h) break;
    d++; const s = chk.getSymbolAtLocation(h.types[0].expression); const dec = s && (s.flags & ts.SymbolFlags.Alias ? chk.getAliasedSymbol(s) : s).declarations;
    c = dec && dec.find(esClase); }
  return d; }
function acoplados(cl, excluir) { const set = new Set();
  const v = n => { if (ts.isIdentifier(n)) { let s = chk.getSymbolAtLocation(n);
      if (s && s.flags & ts.SymbolFlags.Alias) s = chk.getAliasedSymbol(s);
      if (s && s.declarations && s.declarations.some(esClase) && !excluir.includes(s.name)) set.add(s.name); }
    ts.forEachChild(n, v); };
  v(cl); return set; }
function lcom(cl) { // LCOM de CK: P = pares de métodos sin atributos en común, Q = pares con alguno; LCOM = max(P − Q, 0)
  const ms = metodos(cl).map(m => { const a = new Set();
    const v = n => { if (ts.isPropertyAccessExpression(n) && n.expression.kind === ts.SyntaxKind.ThisKeyword) a.add(n.name.text); ts.forEachChild(n, v); };
    v(m); return a; });
  let P = 0, Q = 0;
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) ([...ms[i]].some(x => ms[j].has(x)) ? Q++ : P++);
  return { lcom: Math.max(P - Q, 0), P, Q };
}
const filas = [];
for (const [e, s] of PARES) {
  const E = clases[e], S = clases[s]; if (!E || !S) { console.error('falta', e, s); continue; }
  const ms = [...metodos(E), ...metodos(S)];
  const wmc = ms.reduce((a, m) => a + cc(m), 0);
  const cbo = new Set([...acoplados(E, [e, s]), ...acoplados(S, [e, s])]).size;
  const l = lcom(S);
  filas.push({ clase: e, servicio: s, metodos: ms.length, wmc, dit: Math.max(dit(E), dit(S)), cbo, ...l,
    atributos: E.members.filter(ts.isPropertyDeclaration).length });
}
require('fs').writeFileSync(process.argv[2] || 'ck.json', JSON.stringify(filas, null, 1));
const pad = (x, n) => String(x).padEnd(n), lp = (x, n) => String(x).padStart(n);
console.log(`Métricas CK · TypeScript ${ts.version} · clases del dominio (entidad + servicio)`);
console.log(pad('Clase', 19) + pad('Servicio', 23) + lp('Mét', 5) + lp('WMC', 6) + lp('DIT', 5) + lp('CBO', 5) + lp('LCOM', 7));
for (const f of filas) console.log(pad(f.clase, 19) + pad(f.servicio, 23) + lp(f.metodos, 5) + lp(f.wmc, 6) + lp(f.dit, 5) + lp(f.cbo, 5) + lp(f.lcom, 7));
