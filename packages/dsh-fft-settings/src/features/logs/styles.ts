/**
 * The `logs` card's own styles, rendered by the card component's `<style>`.
 *
 * These two rules used to live in the core section stylesheet; a card owns
 * everything past the section shell, so they moved here with the card. Every
 * selector stays scoped under `.ftshare-settings`, so a card never styles
 * another card's markup.
 */
export const LOGS_CARD_CSS = `
.ftshare-settings.ftshare-logs { margin-top:28px; }
.ftshare-logs .ftshare-actions { align-items:flex-start; margin-bottom:12px; }
.ftshare-logs .ftshare-actions label { line-height:32px; }
.ftshare-settings select { height:32px; border:0.5px solid var(--ftshare-control); border-radius:var(--dsw-radius-md); padding:0 10px; background:var(--ftshare-input); color:inherit; font:inherit; }
.ftshare-settings .ftshare-download { display:inline-flex; align-items:center; min-height:36px; padding:0 14px; border:0.5px solid var(--ftshare-control); border-radius:var(--dsw-radius-md); color:inherit; text-decoration:none; cursor:pointer; }
.ftshare-settings .ftshare-log-intro { margin:4px 0 0; }
.ftshare-settings .ftshare-log-advanced { margin-top:16px; border-top:0.5px solid var(--ftshare-border); padding-top:12px; }
.ftshare-settings .ftshare-log-advanced > summary { cursor:pointer; color:var(--ftshare-muted); font-size:12px; user-select:none; }
.ftshare-settings .ftshare-log-advanced > summary::marker { color:var(--ftshare-muted); }
.ftshare-settings .ftshare-log-advanced dl { margin-top:8px; }
.ftshare-settings .ftshare-log-export-action { display:inline-flex; flex-direction:column; align-items:flex-start; gap:2px; }
.ftshare-settings .ftshare-log-export-action small { margin:0; max-width:260px; }
.ftshare-settings .ftshare-log-preview { max-height:320px; overflow:auto; margin:0 0 12px; padding:12px; background:var(--ftshare-input); border:0.5px solid var(--ftshare-border); border-radius:var(--dsw-radius-lg); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; line-height:1.5; white-space:pre-wrap; overflow-wrap:anywhere; }
`
