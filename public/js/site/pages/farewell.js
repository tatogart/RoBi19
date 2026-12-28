import { initPage } from '../layout.js';
import { api } from '../api.js';
import { el, toast, spinner } from '../ui.js';
import { LANG } from '../../i18n.js';

await initPage({ active: 'farewell' });
const app = document.getElementById('app');
const RU = LANG === 'ru';
const T = (en, ru) => (RU ? ru : en);

const ago = (t) => {
  const m = Math.floor((Date.now() - t) / 60e3);
  if (m < 1) return T('just now', 'только что');
  if (m < 60) return RU ? `${m} мин назад` : `${m}m ago`;
  if (m < 1440) return RU ? `${Math.floor(m / 60)} ч назад` : `${Math.floor(m / 60)}h ago`;
  return new Date(t).toLocaleDateString(RU ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short' });
};
const NOTE = ['#fff4c2', '#ffe0cc', '#e3f1ff', '#e6ffe0', '#f4e3ff', '#ffe3ec'];

const top = el('div', {}, spinner());

const tabs = el('div', { class: 'fw-tabs' });
const wall = el('div', { class: 'fw-wall' });
app.append(top, tabs, wall);
let sort = 'new';
let data = null;

function card(m, i) {
  const like = el('span', { text: `❤ ${m.likes}` });
  const del = m.mine || data.staff ? el('button', { class: 'fw-del', title: T('Delete', 'Удалить'), text: '✕', onclick: async () => {
    if (!confirm(T('Delete this message?', 'Удалить это сообщение?'))) return;
    try { await api.del(`/farewell/wall/${m.id}`); load(); } catch (e) { toast(e.message, 'error'); }
  } }) : null;
  return el('div', { class: 'fw-note no-i18n' + (m.mine ? ' mine' : ''), style: { background: NOTE[m.id % NOTE.length], transform: `rotate(${((m.id * 7) % 5) - 2}deg)` } },
    del,
    el('p', { class: 'fw-text', text: m.text }),
    el('div', { class: 'fw-foot' },
      el('a', { class: 'fw-who', href: `/profile?id=${m.userId}` }, el('span', { class: 'fw-ava', text: (m.username[0] || '?').toUpperCase(), style: { background: `hsl(${(m.userId * 47) % 360} 60% 45%)` } }), m.username),
      el('span', { class: 'fw-time', text: ago(m.created) }),
      like));
}

function drawWall(r) {
  tabs.replaceChildren(...[['new', T('Newest', 'Новые')], ['top', T('Most liked', 'Лучшие')]].map(([k, label]) =>
    el('button', { class: 'btn btn-small no-i18n' + (sort === k ? ' btn-primary' : ''), text: label, onclick: () => { sort = k; load(); } })));
  wall.replaceChildren(...(r.wall.length ? r.wall.map(card) : [el('div', { class: 'empty no-i18n', text: T('The wall is empty.', 'Стена пока пустая.') })]));
}

async function load() {
  try { data = await api.get(`/farewell?sort=${sort}`); } catch (e) { top.replaceChildren(el('div', { class: 'empty', text: e.message })); return; }
  top.replaceChildren(el('h1', { text: T('Wall of Thanks · Archive', 'Стена благодарностей · Архив') }));
  drawWall(data);
}
load();

const style = document.createElement('style');
style.textContent = `
.fw-tabs { display: flex; gap: 6px; margin: 14px 0 10px; }
.fw-wall { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; padding: 6px 2px 20px; }
.fw-note { position: relative; color: #2b2b2b; border-radius: 4px; padding: 14px 14px 10px; box-shadow: 0 3px 8px rgba(0,0,0,.18); display: flex; flex-direction: column; min-height: 120px; }
.fw-note.mine { outline: 2px solid #ff8a3d; }
.fw-text { margin: 0 0 10px; white-space: pre-wrap; overflow-wrap: anywhere; flex: 1; font-size: 15px; }
.fw-foot { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.fw-who { display: flex; align-items: center; gap: 6px; color: #2b2b2b; font-weight: 700; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fw-ava { width: 22px; height: 22px; border-radius: 50%; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; flex: none; }
.fw-time { color: #777; font-size: 12px; white-space: nowrap; }
.fw-like { margin-left: auto; border: 0; background: rgba(255,255,255,.6); border-radius: 12px; padding: 2px 8px; cursor: pointer; color: #c23; font-weight: 700; white-space: nowrap; }
.fw-like.on { background: #ffd6dc; }
.fw-del { position: absolute; top: 4px; right: 6px; border: 0; background: none; color: #999; cursor: pointer; font-size: 13px; }
.fw-del:hover { color: #c23; }
`;
document.head.append(style);
