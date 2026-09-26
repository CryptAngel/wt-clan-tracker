// Разовый перенос шапок файлов в docs/history.md (подготовка 4.2.0).
// Для каждого файла: первые `cut` строк дословно уходят в history.md,
// на их место встаёт короткая шапка `head`. Код не трогается — после
// прогона сверить деревья: node astdiff.js --git HEAD <файлы>.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const BAR = '// ' + '═'.repeat(63);
const hdr = (...lines) => [BAR, ...lines.map(l => '// ' + l), BAR].join('\n');

const SPEC = [
  ['src/Code.gs', 138, hdr(
    'WT CLAN TRACKER — Code.gs',
    'Ядро: схема листов и колонок, снимок клана, пересчёт очков, Report,',
    'Player Detail, лист Config, меню и триггеры. Модули — через wtModule_*().')],
  ['src/wt_config.gs', 28, hdr(
    'WT CLAN TRACKER — wt_config.gs',
    'Версия проекта и настройки кода. Часть настроек переопределяется в листе',
    '⚙️ Config без деплоя; секреты — в wt_secrets.gs.')],
  ['src/wt_collector.gs', 86, hdr(
    'WT CLAN TRACKER — wt_collector.gs',
    'Сбор данных: все запросы UrlFetchApp — страница полка, профили через пул',
    'прокси, Replay API. Прокси — docs/knowledge.md §12, Replay — §5.')],
  ['src/wt_points.gs', 30, hdr(
    'WT CLAN TRACKER — wt_points.gs',
    'Движок очков floor/ceil и сверка баланса окна. Модель игры, на которой он',
    'стоит, — docs/knowledge.md §1 и §4.')],
  ['src/wt_maintenance.gs', 74, hdr(
    'WT CLAN TRACKER — wt_maintenance.gs',
    'Хранение и чистка: компрессия Snapshots, purge ушедших, карантин,',
    'диагностика границы цикла. Правила и их причины — docs/retention.md.')],
  ['src/wt_manual.gs', 45, hdr(
    'WT CLAN TRACKER — wt_manual.gs',
    'Инструменты, которые запускает человек из редактора: диагностика,',
    'ремонт данных, проверка внешних сервисов, окно ручной правки цикла.')],
  ['src/wt_golden.gs', 7, hdr(
    'WT CLAN TRACKER — wt_golden.gs',
    'Золотые сценарии движка очков floor/ceil: 14 сценариев, 58 проверок.')],
  ['src/wt_squadron.gs', 149, hdr(
    'WT CLAN TRACKER — wt_squadron.gs (модуль «Полковые»)',
    'Полковые бои: сбор по окнам, опознание соперника, рейтинги, витрина',
    '🏆 Squadron Seasons, отчёты в Discord. Устройство — docs/knowledge.md §13.')],
  ['src/wt_discord.gs', 37, hdr(
    'WT CLAN TRACKER — wt_discord.gs (модуль «Discord»)',
    'Связь игроков с Discord-сервером полка: скан участников, значки в Report,',
    'кик-лист и отчёты полковых через вебхуки.')],
  ['src/wt_secrets.example.gs', 6, hdr(
    'WT CLAN TRACKER — wt_secrets.example.gs',
    'Шаблон wt_secrets.gs: та же структура, пустые значения. В Google не',
    'отправляется (.claspignore): рядом с настоящим дал бы второй WT_SECRETS.')],
  ['src/wt_secrets.gs', 7, hdr(
    'WT CLAN TRACKER — wt_secrets.gs',
    'Ключи прокси и куки Gaijin. Не в git: живая копия — в Google (clasp pull),',
    'шаблон — wt_secrets.example.gs. clasp push без этого файла удалит его.')],
  ['tools/wt_backfill_once.gs', 15, hdr(
    'WT CLAN TRACKER — wt_backfill_once.gs (разовый добор, вне проекта)',
    'Лежит в tools/ и в Google не отправляется. Запустить снова — скопировать',
    'файл в редактор Apps Script, после завершения удалить оттуда.')],
];

const history = [];
for (const [rel, cut, head] of SPEC) {
  const file = path.join(root, rel);
  const text = fs.readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(eol);
  const moved = lines.slice(0, cut);
  const rest = lines.slice(cut);
  fs.writeFileSync(file, head.split('\n').join(eol) + eol + rest.join(eol));
  // Секреты: шапка — только комментарии, значений в ней нет.
  if (rel !== 'src/wt_secrets.gs') history.push({ name: path.basename(rel), text: moved.join('\n') });
  else history.push({ name: 'wt_secrets.gs', text: moved.join('\n') });
}

const out = [
  '# История изменений по файлам (до git)',
  '',
  'Перенесено дословно из шапок файлов при подготовке 4.2.0. Номера версий здесь —',
  'прежние версии отдельных файлов, а не проекта. Дальше история — в git и',
  '`CHANGELOG.md`. Файлы с тех пор переименованы: `wt_points_v4.gs` → `wt_points.gs`,',
  '`wt_maintenance_v5.gs` → `wt_maintenance.gs`, `wt_backfill_once.gs` → `tools/`.',
  '',
  'Кроме истории, в шапках были пояснения к устройству файла. Они тоже здесь,',
  'как были; актуальное описание — в `docs/knowledge.md` и `docs/retention.md`.',
  '',
];
for (const h of history) {
  out.push('## ' + h.name, '', '```text', h.text, '```', '');
}
fs.writeFileSync(path.join(root, 'docs/history.md'), out.join('\n'));
console.log('ok: ' + SPEC.length + ' файлов');
