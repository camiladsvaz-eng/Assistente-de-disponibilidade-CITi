import { h, clear, icon, GET, POST, toast, modal, field, load, initials, fmtDT, ApiError } from './core.js';
import { memberPages, MEMBER_NAV, resetMemberStore } from './member.js';
import { ggPages, GG_NAV } from './gg.js';

const app = document.getElementById('app');
let user = null, cleanup = null, shellFor = null, bellTimer = null;
export const session = () => user;

async function boot() { try { user = (await GET('/api/session')).user; } catch { user = null; } route(); }
window.addEventListener('hashchange', route);
window.addEventListener('citi:unauth', () => { if (user) { resetMemberStore(); user = null; shellFor = null; toast('Sua sessão expirou. Entre novamente.', 'wa'); route(); } });

function route() {
  const hash = location.hash.slice(1);
  if (cleanup) { try { cleanup(); } catch { /* */ } cleanup = null; }
  if (hash.startsWith('/redefinir/')) return renderReset(hash.split('/')[2]);
  if (hash.startsWith('/convite/')) return renderInvite(hash.split('/')[2]);
  if (!user) { shellFor = null; return renderLogin(); }
  const gg = user.role === 'GG';
  const home = gg ? '/gg/visao-geral' : '/inicio';
  if (!hash || hash === '/' || gg !== hash.startsWith('/gg/')) { location.hash = '#' + home; return; }
  if (shellFor !== user.id) renderShell();
  const [, a, b] = hash.split('/'); const pages = gg ? ggPages : memberPages;
  const key = gg ? hash.split('/')[2] : a; const params = gg ? hash.split('/').slice(3) : hash.split('/').slice(2);
  const page = pages[key];
  const root = document.getElementById('page'); clear(root);
  document.querySelectorAll('.nav a').forEach((l) => { l.classList.toggle('on', l.getAttribute('href') === '#' + (gg ? `/gg/${key}` : `/${key}`)); });
  document.getElementById('side')?.classList.remove('open');
  if (!page) { root.append(h('div', { class: 'empty' }, 'Página não encontrada.', h('div', null, h('a', { href: '#' + home }, 'Voltar ao início')))); return; }
  window.scrollTo(0, 0);
  const r = page(root, params, { user, refreshBell });
  Promise.resolve(r).then((c) => { if (c && c.nodeType) { root.append(c); cleanup = null; } else cleanup = typeof c === 'function' ? c : null; }).catch((e) => { clear(root).append(h('div', { class: 'errbox' }, e.message || 'Erro ao abrir a página.')); });
  document.title = `${(gg ? GG_NAV : MEMBER_NAV).find((n) => n[0] === key)?.[1] || 'CITi'} · Simulador de Disponibilidade CITi`;
  refreshBell();
}

// ---------- shell ----------
function renderShell() {
  shellFor = user.id; const gg = user.role === 'GG'; const nav = gg ? GG_NAV : MEMBER_NAV;
  const side = h('aside', { class: 'side', id: 'side', 'aria-label': 'Menu principal' },
    h('div', { class: 'brand' }, h('img', { src: '/logo.png', alt: 'CITi' }), h('div', null, h('b', null, 'Simulador de Disponibilidade'), h('span', null, gg ? 'Área de GG' : 'Área do membro'))),
    h('nav', { class: 'nav' }, nav.map(([k, label, ic]) => h('a', { href: `#${gg ? '/gg' : ''}/${k}` }, icon(ic), label, k === 'notificacoes' ? h('span', { class: 'badge', id: 'navbadge', hidden: true }) : null))),
    h('div', { class: 'grow' }), h('div', { class: 'xs mu', style: { padding: '8px' } }, 'Dados de demonstração são 100% fictícios.'));
  const bellPop = h('div', { class: 'pop', hidden: true, style: { width: '340px' } });
  const bell = h('button', { class: 'btn ic gh', 'aria-label': 'Notificações', onClick: async () => { bellPop.hidden = !bellPop.hidden; menuPop.hidden = true; if (!bellPop.hidden) await fillBell(bellPop); } }, icon('bell'), h('span', { class: 'badge', id: 'bellbadge', hidden: true, style: { position: 'absolute', marginTop: '-22px', marginLeft: '18px' } }));
  const menuPop = h('div', { class: 'pop', hidden: true },
    h('div', { style: { padding: '8px 12px' } }, h('b', null, user.name), h('div', { class: 'xs mu' }, user.email), h('span', { class: 'pill ok', style: { marginTop: '6px' } }, gg ? 'GG · Administrador' : 'Membro')),
    gg ? null : h('a', { href: '#/perfil' }, 'Meu perfil'), h('button', { class: 'mi', onClick: logout }, 'Sair'));
  const av = h('button', { class: 'av', 'aria-label': 'Menu do usuário', onClick: () => { menuPop.hidden = !menuPop.hidden; bellPop.hidden = true; } }, initials(user.name));
  document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) { bellPop.hidden = true; menuPop.hidden = true; } });
  clear(app).append(h('div', { class: 'shell' }, side, h('div', { class: 'main' },
    h('header', { class: 'top' }, h('button', { class: 'btn ic gh menubtn', 'aria-label': 'Abrir menu', onClick: () => side.classList.toggle('open') }, icon('menu')), h('div', { class: 'grow' }), h('div', { class: 'menu' }, bell, bellPop), h('div', { class: 'menu row', style: { gap: '10px' } }, h('span', { class: 'sm', style: { fontWeight: 600 } }, user.name.split(' ')[0]), av, menuPop)),
    h('main', { class: 'content', id: 'main' }, h('div', { id: 'page' })))));
  clearInterval(bellTimer); bellTimer = setInterval(refreshBell, 60000);
}
async function refreshBell() {
  try { const r = await GET('/api/notifications'); const n = r.unread;
    for (const id of ['bellbadge', 'navbadge']) { const el = document.getElementById(id); if (el) { el.hidden = !n; el.textContent = n > 9 ? '9+' : n; } } } catch { /* offline */ }
}
async function fillBell(pop) {
  clear(pop).append(h('div', { class: 'loading' }, h('span', { class: 'spin' })));
  try {
    const r = await GET('/api/notifications'); clear(pop);
    pop.append(h('div', { class: 'row sp', style: { padding: '6px 12px' } }, h('b', null, 'Notificações'), r.unread ? h('button', { class: 'btn sm gh', onClick: async () => { await POST('/api/notifications/read', { all: true }); fillBell(pop); refreshBell(); } }, 'Marcar como lidas') : null));
    if (!r.items.length) pop.append(h('div', { class: 'empty sm' }, 'Nenhuma notificação.'));
    r.items.slice(0, 6).forEach((n) => pop.append(h('a', { href: n.link || '#', onClick: async () => { await POST('/api/notifications/read', { ids: [n.id] }); pop.hidden = true; refreshBell(); } }, h('div', { style: { fontWeight: n.read ? 500 : 700 } }, n.title), n.body ? h('div', { class: 'sm', style: { whiteSpace: 'pre-line', overflowWrap: 'anywhere', maxWidth: '300px' } }, n.body) : null, h('div', { class: 'xs mu' }, fmtDT(n.created_at)))));
    if (user.role !== 'GG') pop.append(h('a', { href: '#/notificacoes', onClick: () => { pop.hidden = true; } }, 'Ver todas →'));
  } catch (e) { clear(pop).append(h('div', { class: 'errbox' }, e.message)); }
}
async function logout() { try { await POST('/api/logout'); } catch { /* */ } resetMemberStore(); user = null; shellFor = null; location.hash = ''; route(); }

// ---------- login ----------
async function renderLogin() {
  document.title = 'Entrar · Simulador de Disponibilidade CITi';
  let demo = { demo: false }; try { demo = await GET('/api/demo'); } catch { /* */ }
  const err = h('div', { class: 'fe', role: 'alert' });
  const em = h('input', { class: 'inp', type: 'email', id: 'em', autocomplete: 'username', required: true, placeholder: 'voce@exemplo.com' });
  const pw = h('input', { class: 'inp', type: 'password', id: 'pw', autocomplete: 'current-password', required: true, placeholder: 'Sua senha' });
  const eye = h('button', { type: 'button', class: 'btn ic gh', 'aria-label': 'Mostrar senha', onClick: () => { const s = pw.type === 'password'; pw.type = s ? 'text' : 'password'; eye.replaceChildren(icon(s ? 'eyeoff' : 'eye')); eye.setAttribute('aria-label', s ? 'Ocultar senha' : 'Mostrar senha'); } }, icon('eye'));
  const btn = h('button', { class: 'btn pri', type: 'submit', style: { width: '100%' } }, 'Entrar');
  const doLogin = async (e, p) => {
    err.textContent = ''; em.classList.remove('err'); pw.classList.remove('err');
    if (!em.value.trim()) { err.textContent = 'Informe seu e-mail.'; em.classList.add('err'); em.focus(); return; }
    if (!pw.value) { err.textContent = 'Informe sua senha.'; pw.classList.add('err'); pw.focus(); return; }
    btn.disabled = true; btn.textContent = 'Entrando…';
    try { resetMemberStore(); user = (await POST('/api/login', { email: em.value.trim(), password: pw.value })).user; location.hash = ''; route(); }
    catch (x) { err.textContent = x.message; pw.classList.add('err'); btn.disabled = false; btn.textContent = 'Entrar'; }
  };
  const form = h('form', { class: 'col', novalidate: true, onSubmit: (e) => { e.preventDefault(); doLogin(); } },
    field('E-mail', em), h('div', null, h('label', { for: 'pw' }, 'Senha'), h('div', { class: 'row', style: { flexWrap: 'nowrap', gap: '6px' } }, pw, eye)), err, btn,
    h('div', { class: 'row sp' }, h('button', { type: 'button', class: 'btn sm gh', onClick: forgotModal }, 'Esqueci minha senha'), h('button', { type: 'button', class: 'btn sm gh', onClick: registerModal }, 'Criar conta de membro')));
  const demoBox = demo.demo ? h('div', { class: 'demo' }, h('div', { class: 'eyebrow' }, 'Modo demonstração · dados fictícios'), h('div', { class: 'xs mu' }, 'Clique em uma conta para entrar. Senha: Demo@1234'),
    demo.accounts.map((a) => h('button', { type: 'button', onClick: () => { em.value = a.email; pw.value = a.password; doLogin(); } }, h('span', null, h('b', null, a.label), h('div', { class: 'xs mu' }, a.email)), h('span', { class: `pill ${a.role === 'GG' ? 'bl' : 'ok'}` }, a.role)))) : null;
  clear(app).append(h('div', { class: 'login' },
    h('section', { class: 'hero' }, h('img', { src: '/logo.png', alt: 'CITi', style: { height: '56px', alignSelf: 'flex-start' } }),
      h('h1', null, 'Sua rotina, sua disponibilidade, ', h('span', { class: 'g-t' }, 'sem planilhas.')),
      h('p', { class: 'mu', style: { maxWidth: '480px' } }, 'Informe sua agenda acadêmica e pessoal e descubra, com cálculos transparentes, quanto tempo você consegue dedicar ao CITi — preservando o seu descanso.'),
      h('ul', { class: 'clean mu' }, h('li', null, 'Calendário semanal com feriados nacionais'), h('li', null, 'Assistente com IA por texto e voz'), h('li', null, 'Privacidade: GG vê indicadores, não a sua agenda'))),
    h('section', { class: 'box' }, h('div', null, h('div', { class: 'eyebrow' }, 'CITi · Centro de Informática UFPE'), h('h1', { style: { marginTop: '6px' } }, 'Simulador de Disponibilidade')), form, demoBox)));
}
function forgotModal() {
  const em = h('input', { class: 'inp', type: 'email', placeholder: 'voce@exemplo.com' }); const out = h('div', { class: 'col' });
  modal('Recuperar senha', h('div', { class: 'col' }, h('p', { class: 'mu sm' }, 'Informe seu e-mail para receber o link de redefinição.'), field('E-mail', em), out), { foot: (close) => [h('button', { class: 'btn', onClick: close }, 'Fechar'), h('button', { class: 'btn pri', onClick: async (e) => { try { const r = await POST('/api/forgot', { email: em.value }); clear(out).append(h('div', { class: 'alertbox ok sm' }, r.message), r.demoLink ? h('a', { href: r.demoLink, onClick: close }, 'Abrir link de redefinição (demo)') : null); } catch (x) { clear(out).append(h('div', { class: 'fe' }, x.message)); } } }, 'Enviar link')] });
}
function registerModal() {
  const n = h('input', { class: 'inp', autocomplete: 'name' }), e = h('input', { class: 'inp', type: 'email', autocomplete: 'email' }), p = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password' }); const out = h('div', { class: 'fe' });
  modal('Criar conta de membro', h('div', { class: 'col' }, field('Nome completo', n), field('E-mail', e), field('Senha (mín. 8 caracteres, com letras e números)', p), out), { foot: (close) => [h('button', { class: 'btn', onClick: close }, 'Cancelar'), h('button', { class: 'btn pri', onClick: async () => { out.textContent = ''; if (!n.value.trim() || !/.+@.+\..+/.test(e.value)) { out.textContent = 'Informe nome e e-mail válidos.'; return; } try { resetMemberStore(); user = (await POST('/api/register', { name: n.value, email: e.value, password: p.value })).user; close(); location.hash = ''; route(); } catch (x) { out.textContent = x.message; } } }, 'Criar conta')] });
}
async function renderInvite(token) {
  const n = h('input', { class: 'inp', autocomplete: 'name' }), p = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password' }); const out = h('div', { class: 'fe' });
  let email = ''; try { email = (await GET('/api/invite/' + token)).email; } catch (x) { out.textContent = x.message; }
  clear(app).append(h('div', { class: 'login' }, h('div', { class: 'box', style: { gridColumn: '1/-1' } }, h('img', { src: '/logo.png', alt: 'CITi', style: { height: '48px', alignSelf: 'flex-start' } }), h('h1', null, 'Acesso de GG'),
    email ? [h('p', { class: 'mu sm' }, 'Você foi autorizado(a) a administrar a plataforma com o e-mail ', h('b', null, email), '. Crie sua conta e defina uma senha.'), field('Nome completo', n), field('Senha (mín. 8 caracteres, com letras e números)', p), out,
      h('button', { class: 'btn pri', onClick: async () => { try { resetMemberStore(); user = (await POST('/api/invite/accept', { token, name: n.value, password: p.value })).user; location.hash = ''; route(); } catch (x) { out.textContent = x.message; } } }, 'Criar conta e entrar')] : out, h('a', { href: '#' }, 'Ir para o login'))));
}
function renderReset(token) {
  const p = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password' }); const out = h('div', { class: 'fe' });
  clear(app).append(h('div', { class: 'login' }, h('div', { class: 'box', style: { gridColumn: '1/-1' } }, h('img', { src: '/logo.png', alt: 'CITi', style: { height: '48px', alignSelf: 'flex-start' } }), h('h1', null, 'Definir nova senha'), field('Nova senha (mín. 8 caracteres, com letras e números)', p), out,
    h('button', { class: 'btn pri', onClick: async () => { try { await POST('/api/reset', { token, password: p.value }); toast('Senha redefinida. Faça login.'); location.hash = ''; route(); } catch (x) { out.textContent = x.message; } } }, 'Salvar nova senha'), h('a', { href: '#' }, 'Voltar ao login'))));
}
boot();
