// ═══════════════════════════════════════════════════════════════
// WT CLAN TRACKER — wt_secrets.example.gs
// Шаблон wt_secrets.gs: та же структура, пустые значения. В Google не
// отправляется (.claspignore): рядом с настоящим дал бы второй WT_SECRETS.
// ═══════════════════════════════════════════════════════════════

const WT_SECRETS = {
  PROXY_KEYS: [
    { id: 1, service: 'firecrawl',  key: '', resetDay: 1, note: '' },
    { id: 2, service: 'scraperapi', key: '', note: '' },
  ],

  GAIJIN_COOKIES:    '',
};
