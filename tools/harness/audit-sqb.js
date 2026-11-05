// Сверка сохранённых источников без сети и секретов. Аргументы: папка YYYY-MM-DD [evening|morning].
'use strict';
const fs = require('fs'), path = require('path');
const [dirArg, day, window = 'evening'] = process.argv.slice(2);
if (!dirArg || !/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !['evening', 'morning'].includes(window)) {
  console.error('node tools/harness/audit-sqb.js <папка снимков> YYYY-MM-DD [evening|morning]'); process.exit(1);
}
const dir = path.resolve(dirArg), names = fs.readdirSync(dir);
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8').replace(/^\uFEFF/, ''));
const sheets = read('sheets.json');
const table = name => {
  if (!sheets[name]) return null;
  const rows = sheets[name].data, header = rows.find(r => String(r.row) === '1');
  if (!header) return null;
  const h = Object.fromEntries(Object.entries(header.cells).map(([cell, value]) => [cell.replace(/\d+$/, ''), value]));
  return rows.filter(r => Number(r.row) > 1).map(r => Object.fromEntries(Object.entries(r.cells)
    .map(([cell, value]) => [h[cell.replace(/\d+$/, '')], value])));
};
const utc = value => Date.parse(String(value || '').replace(' ', 'T').replace(/(?<=\d)$/, 'Z'));
const start = Date.parse(day + 'T00:00:00Z') + (window === 'evening' ? 14 : 1) * 3600000;
const end = Date.parse(day + 'T00:00:00Z') + (window === 'evening' ? 22 : 7) * 3600000;
const inWindow = ms => ms >= start && ms < end;
const key = day + '|' + window, sqr = table('🎬 SqR Бои'), sqb = table('⚔️SqB');
const battles = (sqr || []).filter(b => b.day === key), bySid = Object.fromEntries(battles.map(b => [b.session_id, b]));
const ours = new Set((table('🎬 SqR Игроки') || []).filter(p => p.side === 'our' && bySid[p.session_id]).map(p => String(p.uid)));
const api = new Set(); let apiChecked = false;
for (const name of names.filter(n => /^api-.*-page\d+\.json$/.test(n))) {
  const j = read(name);
  if (j.http !== 200 || !j.response || !Array.isArray(j.response.items)) continue;
  apiChecked = true;
  for (const it of j.response.items) {
    if (!it.clanBattle || !inWindow(Number(it.endTime) * 1000)) continue;
    const matches = Object.values(it.players || {}).some(team => team.filter(p => ours.has(String(p.userId))).length >= 3);
    if (bySid[it.sessionIdHex] || matches) api.add(it.sessionIdHex);
  }
}
const sqbIds = new Set((sqb || []).filter(b => inWindow(utc(b.ended_utc))).map(b => String(b.session_id)));
const cards = names.includes('discord-card-coverage.json') ? read('discord-card-coverage.json') : [];
const cardBySid = Object.fromEntries(cards.map(c => [c.sid, c]));
const fileName = 'discord-boi-' + day + '.md', fileChecked = names.includes(fileName);
const file = fileChecked ? fs.readFileSync(path.join(dir, fileName), 'utf8') : '';
const chunks = file.split(/^### /m).slice(1);
const fileIds = new Set([...file.matchAll(/ID:\s*`([\da-f]+)`/gi)].map(m => m[1]));
const legacyMatch = b => {
  if (!b) return null;
  const ms = utc(b.started_utc), d = new Date(ms + 3 * 3600000);
  if (!Number.isFinite(ms)) return null;
  const dd = d.toISOString().slice(8, 10) + '.' + d.toISOString().slice(5, 7), hhmm = d.toISOString().slice(11, 16);
  const map = String(b.map || '').replace(/^\[([^\]]+)\]\s*(.*)$/, '$2 ($1)').trim();
  const result = b.result === 'win' ? 'Победа' : b.result === 'loss' ? 'Поражение' : 'Исход неизвестен';
  const candidates = chunks.filter(c => c.split('\n')[0].includes(dd + ' ' + hhmm) && c.split('\n')[0].includes(map) && c.split('\n')[0].includes(result));
  // Старый файл не содержит SID: совпадение допустимо только при однозначности с обеих сторон.
  const same = battles.filter(x => x.started_utc === b.started_utc && x.map === b.map && x.result === b.result);
  return candidates.length > 1 || same.length > 1 ? null : candidates.length === 1 && same.length === 1;
};
const all = [...new Set([...Object.keys(bySid), ...sqbIds, ...api])].sort();
const rows = all.map(sid => {
  const b = bySid[sid], c = cardBySid[sid];
  return { sid, replay_api_checked: api.has(sid) ? 'yes' : apiChecked ? 'partial' : 'no', replay_api_present: api.has(sid) ? true : null,
    sqb_checked: sqb ? 'yes' : 'no', sqb_present: sqb ? sqbIds.has(sid) : null,
    sqr_checked: sqr ? 'yes' : 'no', sqr_present: sqr ? !!b : null,
    card_checked: c ? [200, 404].includes(c.http) ? 'yes' : 'partial' : 'no', card_present: c && [200, 404].includes(c.http) ? c.http === 200 && !!c.sidInContent : null,
    file_checked: fileChecked ? 'yes' : 'no', file_present: fileChecked ? fileIds.size ? fileIds.has(sid) : legacyMatch(b) : null,
    file_match_method: fileIds.size ? 'sid' : 'unique time, map, result (legacy)' };
});
const output = path.join(dir, 'reproduced-' + day + '-' + window);
fs.writeFileSync(output + '.json', JSON.stringify({ day, window, note: 'API: проверена сохранённая выдача участников найденных боёв; отсутствие не доказывает отсутствие боя.', rows }, null, 2) + '\n');
const columns = Object.keys(rows[0] || { sid: '' }), csv = value => '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
fs.writeFileSync(output + '.csv', '\uFEFF' + [columns, ...rows.map(r => columns.map(k => r[k]))].map(r => r.map(csv).join(',')).join('\r\n'));
console.log(JSON.stringify({ battles: rows.length, apiFound: api.size, sqrFound: battles.length, sqbFound: sqbIds.size,
  cardsFound: rows.filter(r => r.card_present).length, fileFound: rows.filter(r => r.file_present).length, output }));
