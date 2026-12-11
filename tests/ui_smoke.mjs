// Fumaça de interface: navega por todas as páginas em um Edge/Chrome headless e coleta erros de console.
process.env.SEED_DEMO_DATA = 'true';
import { spawn } from 'node:child_process'; import { mkdtempSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const OUT = process.argv[2] || join(tmpdir(), 'citi-shots'); mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'citi-ui-')); const PORT = 3111, DBG = 9333;
const srv = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, PORT, DB_PATH: join(tmp, 'u.db'), NO_AUTO_REMINDERS: '1' }, stdio: 'inherit' });
const chromePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => { return existsSync(p) });
const br = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${DBG}`, `--user-data-dir=${join(tmp, 'p')}`, '--window-size=1440,900', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = (code) => { srv.kill(); br.kill(); setTimeout(() => process.exit(code), 300); };
try {
  let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); if (targets.find((t) => t.type === 'page')) break; } catch { /* aguardando */ } await sleep(300); }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)); else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push('CONSOLE ' + d.params.args.map((a) => a.value || a.description).join(' ')); else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error' && !/favicon|401|403/.test(d.params.entry.text + d.params.entry.url)) errors.push('LOG ' + d.params.entry.text + ' ' + (d.params.entry.url || '')); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval'); return r.result.result.value; };
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 30; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break; } catch { /* */ } await sleep(300); }
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64')); };
  const nav = async (url) => { await send('Page.navigate', { url }); await sleep(900); };
  const goHash = async (h) => { await ev(`(()=>{ if(location.hash==='${h}') window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash='${h}'; })()`); await sleep(1100); };
  const textOf = () => ev('document.getElementById("page")?.innerText.slice(0,200)||document.body.innerText.slice(0,200)');
  const results = [];
  const check = async (name, route) => { const before = errors.length; await goHash(route); const t = await textOf(); const bad = /Página não encontrada|Algo deu errado|Erro/.test(t) ; results.push([name, errors.length === before && !bad, errors.slice(before).join(' | ') || (bad ? t : '')]); await shot(name.replace(/\W+/g, '_')); };
  const login = async (email) => { await nav(`http://127.0.0.1:${PORT}/`); await ev(`(async()=>{await fetch('/api/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});location.hash='';location.reload()})()`); await sleep(1200); await shot('login_' + email.split('@')[0]); await ev(`document.getElementById('em').value='${email}';document.getElementById('pw').value='Demo@1234';document.querySelector('form').requestSubmit()`); await sleep(1800); };
  await login('membro@citi.demo');
  for (const r of ['inicio', 'agenda', 'google', 'disponibilidade', 'planejador', 'checkin', 'notificacoes', 'perfil']) await check('membro ' + r, '#/' + r);
  // interações de agenda
  await goHash('#/agenda'); results.push(['agenda: eventos renderizados', (await ev('document.querySelectorAll(".ev").length')) > 10, '']);
  await ev(`(()=>{const d=[...document.querySelectorAll('.dc')].at(-1);const r=d.getBoundingClientRect();d.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+5,clientY:r.top+100}))})()`); await sleep(400);
  results.push(['agenda: modal de nova atividade abre', await ev('!!document.querySelector(".modal")'), '']); await ev('(()=>{const m=document.querySelector(".modal");const i=m.querySelector("input.inp");i.value="Teste UI";m.querySelector(".btn.pri").click()})()'); await sleep(1200); results.push(['agenda: sem falso conflito em horário livre', !(await ev('document.body.innerText')).includes('conflito de horário') && (await ev('document.querySelectorAll(".ev.conf").length')) === 0, '']);
  const n1 = await ev('document.querySelectorAll(".ev").length'); await ev('document.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true}))'); await sleep(500); const n2 = await ev('document.querySelectorAll(".ev").length');
  results.push(['agenda: Ctrl+Z desfaz', n2 === n1 - 1, `${n1}→${n2}`]); await ev('document.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,shiftKey:true,bubbles:true}))'); await sleep(500);
  results.push(['agenda: Ctrl+Shift+Z refaz', (await ev('document.querySelectorAll(".ev").length')) === n1, '']); await sleep(1500);
  await nav(`http://127.0.0.1:${PORT}/#/agenda`); await sleep(1500); results.push(['agenda: persiste após reload', (await ev('document.querySelectorAll(".ev").length')) === n1, '']);
  // arrastar: move a primeira aula para baixo (30 min) e redimensiona
  { const info = await ev(`(()=>{const el=[...document.querySelectorAll('.ev')].find(e=>e.querySelector('.rz')&&e.textContent.includes('Disciplina'));const r=el.getBoundingClientRect();window.__t=el.style.top;const fire=(t,x,y)=>el.dispatchEvent(new PointerEvent(t,{bubbles:true,pointerId:1,clientX:x,clientY:y,button:0}));fire('pointerdown',r.left+20,r.top+10);fire('pointermove',r.left+20,r.top+70);fire('pointerup',r.left+20,r.top+70);return el.style.top})()`); await sleep(1200);
    const moved = await ev(`[...document.querySelectorAll('.ev')].some(e=>e.textContent.includes('Disciplina')&&e.style.top===(parseFloat(window.__t)+60)+'px')`); results.push(['agenda: arrastar move a atividade (+60 min)', moved, String(info)]); await ev('document.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true}))'); await sleep(500); }
  for (const t of ['Importar', 'Feriados']) { await ev(`[...document.querySelectorAll('.tabs button')].find(b=>b.textContent.includes('${t}')).click()`); await sleep(700); results.push(['agenda aba ' + t, !(await ev('document.getElementById("page").innerText')).includes('Erro'), '']); }
  await goHash('#/disponibilidade'); for (const t of ['Semanas de prova', 'Mudanças', 'Simulador', 'Diário']) { await goHash('#/disponibilidade'); await ev(`[...document.querySelectorAll('.tabs button')].find(b=>b.textContent.includes('${t}')).click()`); await sleep(700); await shot('disp_' + t.split(' ')[0]); results.push(['disponibilidade aba ' + t, true, '']); }
  for (const t of ['Janelas', 'Recomendador', 'Dias pesados']) { await goHash('#/planejador'); await ev(`[...document.querySelectorAll('.tabs button')].find(b=>b.textContent.includes('${t}')).click()`); await sleep(700); await shot('plan_' + t.split(' ')[0]); }
  // assistente de IA
  await goHash('#/planejador'); await ev(`document.querySelector('.chat').parentElement.querySelector('textarea').value='Tenho aula segunda, quarta e sexta das oito ao meio-dia. Levo uma hora no deslocamento diário e quero estudar duas horas por dia.';[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Enviar')).click()`); await sleep(1200); results.push(['IA: proposta exibida', (await ev('document.body.innerText')).includes('Proposta para conferência'), '']); await shot('ia_proposta');
  // GG
  // troca de conta sem recarregar: a conta nova não pode ver dados da anterior
  { await goHash('#/perfil'); await sleep(800);
    await ev("[...document.querySelectorAll('button.mi')].find(b=>b.textContent.includes('Sair')).click()"); await sleep(1500);
    await ev("[...document.querySelectorAll('button,a')].find(b=>/Criar conta/.test(b.textContent)).click()"); await sleep(600);
    const em = 'troca' + Date.now() + '@teste.com';
    await ev(`(()=>{const m=document.querySelector('.modal');const i=m.querySelectorAll('input');const set=(el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))};set(i[0],'Conta Nova');set(i[1],'${em}');set(i[2],'senha1234x');[...m.querySelectorAll('button')].find(b=>b.textContent.trim()==='Criar conta').click();})()`); await sleep(2000);
    await goHash('#/perfil'); await sleep(1200);
    const vals = await ev("[...document.querySelectorAll('#page input')].map(i=>i.value).join('|')");
    results.push(['troca de conta: perfil da conta nova (sem dados da anterior)', vals.includes('Conta Nova') && vals.includes(em) && !vals.includes('membro@citi.demo'), vals]); }
  await login('gg@citi.demo');
  for (const r of ['visao-geral', 'squads', 'squads/1', 'disponibilidade', 'match', 'checkins', 'imprevistos', 'alertas', 'membros', 'configuracoes']) await check('gg ' + r, '#/gg/' + r);
  await goHash('#/gg/match'); await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Buscar horários')).click()`); await sleep(1500); results.push(['GG match: resultados', (await ev('document.getElementById("page").innerText')).includes('Horários comuns'), '']); await shot('gg_match_result');
  await goHash('#/gg/membros'); await ev(`[...document.querySelectorAll('.tabs button')].find(b=>b.textContent.includes('Pendências')).click()`); await sleep(900); await shot('gg_pendencias');
  // mobile
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await goHash('#/gg/visao-geral'); await shot('mobile_gg'); await login('membro@citi.demo'); await goHash('#/inicio'); await shot('mobile_membro'); await goHash('#/agenda'); await shot('mobile_agenda');
  let fails = 0; for (const [n, ok, x] of results) { if (!ok) fails++; console.log(`${ok ? '✔' : '✘'} ${n}${ok ? '' : '  ' + x}`); }
  if (errors.length) { console.log('\nERROS DE CONSOLE:'); [...new Set(errors)].forEach((e) => console.log(' -', e.slice(0, 300))); }
  console.log(`\nCapturas em ${OUT}`); done(fails || errors.length ? 1 : 0);
} catch (e) { console.error(e); done(2); }
