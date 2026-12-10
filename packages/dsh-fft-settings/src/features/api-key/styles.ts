/**
 * The API Key card's own styles, rendered by the card component's `<style>`.
 *
 * A card owns everything past the section shell: the core declares the
 * `--ftshare-*` tokens and the section container, never card internals.
 * Every selector stays scoped under `.ftshare-settings`, so a card never
 * styles another card's markup.
 */
export const API_KEY_CARD_CSS = `
.ftshare-settings .ftshare-section-head { display:flex; align-items:center; gap:10px; margin:0 0 14px; }
.ftshare-settings .ftshare-section-title { font-size:18px; line-height:1.3; margin:0; }
.ftshare-settings .ftshare-section-state { margin-left:auto; font-size:12px; color:var(--ftshare-muted); }
.ftshare-settings .ftshare-state-ok { color:var(--dsw-alias-state-success-primary); }
.ftshare-settings .ftshare-state-warn { color:var(--dsw-alias-state-warn-primary); }
.ftshare-settings .ftshare-state-optional,.ftshare-settings .ftshare-state-neutral,.ftshare-settings .ftshare-state-unknown { color:var(--ftshare-muted); }
.ftshare-settings .ftshare-test-details { margin-top:14px; border-top:1px dashed var(--ftshare-border); padding-top:10px; }
.ftshare-settings .ftshare-test-details > summary { cursor:pointer; list-style:none; color:var(--ftshare-muted); font-size:11.5px; user-select:none; }
.ftshare-settings .ftshare-test-details > summary::-webkit-details-marker { display:none; }
.ftshare-settings .ftshare-test-details > summary::before { content:'›'; display:inline-block; margin-right:5px; transition:transform .15s ease; }
.ftshare-settings .ftshare-test-details[open] > summary::before { transform:rotate(90deg); }
.ftshare-settings .ftshare-test-details .ftshare-card { margin-top:9px; }
.ftshare-settings .ftshare-card { padding:22px; background:var(--ftshare-panel); border:0.5px solid var(--ftshare-border); border-radius:var(--dsw-radius-xl); margin-top:16px; }
.ftshare-settings label { display:block; font-weight:500; }
.ftshare-settings input { width:100%; height:32px; border:0.5px solid var(--ftshare-control); border-radius:var(--dsw-radius-md); padding:0 12px; background:var(--ftshare-input); color:inherit; font:inherit; }
.ftshare-settings input::placeholder { color:var(--ftshare-muted); opacity:1; }
.ftshare-settings .ftshare-actions { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-top:16px; }
.ftshare-settings button { min-height:36px; border:0.5px solid var(--ftshare-control); border-radius:var(--dsw-radius-md); padding:0 14px; font:inherit; background:transparent; color:inherit; cursor:pointer; }
.ftshare-settings button.primary { background:var(--ftshare-accent); color:var(--ftshare-accent-ink); border-color:var(--ftshare-accent); font-weight:500; }
.ftshare-settings button:disabled { opacity:.5; cursor:not-allowed; }
.ftshare-settings dl { margin:0; }
.ftshare-settings .ftshare-result { display:grid; grid-template-columns:130px 1fr; gap:12px; padding:10px 0; border-top:0.5px solid var(--ftshare-border); }
.ftshare-settings dd { margin:0; overflow-wrap:anywhere; }
.ftshare-settings .ftshare-error { color:var(--ftshare-error); }
@media(max-width:540px) { .ftshare-settings .ftshare-card { padding:16px; } .ftshare-settings .ftshare-result { grid-template-columns:1fr; gap:4px; } }
`
