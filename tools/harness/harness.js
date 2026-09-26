// Загрузка src/*.gs в один контекст V8 — так же, как Apps Script: у всех
// файлов общая глобальная область, каждый файл — отдельный script.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeGas } = require('./gas');

const SRC = path.resolve(__dirname, '../../src');

// Какие файлы уходят в Google: всё .gs, кроме шаблона секретов (.claspignore).
function projectFiles() {
  return fs.readdirSync(SRC).filter(f => f.endsWith('.gs') && f !== 'wt_secrets.example.gs').sort();
}

/**
 * opts.exclude  — имена файлов, которых «нет» в проекте;
 * opts.order    — 'alpha' | 'reverse' (секреты всегда последними: проверка
 *                 ленивого чтения);
 * opts.secrets  — 'example' подставляет шаблон вместо живых секретов;
 * opts.props, opts.fetch — см. gas.js.
 */
function load(opts) {
  opts = opts || {};
  const gas = makeGas(opts);
  const ctx = vm.createContext(Object.assign({}, gas.globals));
  let files = projectFiles().filter(f => !(opts.exclude || []).includes(f));
  if (opts.secrets === 'example') files = files.filter(f => f !== 'wt_secrets.gs').concat(['wt_secrets.example.gs']);
  if (opts.order === 'reverse') files.reverse();
  files = files.filter(f => !/^wt_secrets/.test(f)).concat(files.filter(f => /^wt_secrets/.test(f)));
  const loadErrors = [];
  for (const f of files) {
    const code = fs.readFileSync(path.join(SRC, f), 'utf8');
    try { new vm.Script(code, { filename: f }).runInContext(ctx); }
    catch (e) { loadErrors.push(f + ': ' + e.message); }
  }
  return { ctx, gas, files, loadErrors, call(fn, ...args) { return ctx[fn](...args); } };
}

module.exports = { load, projectFiles, SRC };
