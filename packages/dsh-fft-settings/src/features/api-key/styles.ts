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

.ftshare-settings.ftshare-key-highlight { border-radius:var(--dsw-radius-xl); box-shadow:0 0 0 1px var(--dsw-alias-state-warn-primary), 0 0 22px -8px var(--dsw-alias-state-warn-primary); animation:ftshare-key-glow 1.8s ease-in-out 2; }
.ftshare-settings .ftshare-key-pill { position:relative; display:inline-flex; align-items:center; gap:7px; min-height:28px; margin-left:auto; padding:3px 10px 3px 7px; border:0.5px solid var(--ftshare-control); border-radius:var(--dsw-radius-xl); overflow:hidden; background:transparent; color:var(--ftshare-muted); font-size:11.5px; font-weight:500; line-height:normal; text-decoration:none; transition:color .24s ease,border-color .24s ease,box-shadow .24s ease; }
.ftshare-settings .ftshare-key-pill::before { content:''; position:absolute; inset:0; z-index:0; opacity:0; background:linear-gradient(120deg,var(--ftshare-link),var(--ftshare-accent)); transition:opacity .24s ease; }
.ftshare-settings .ftshare-key-pill:hover,.ftshare-settings .ftshare-key-pill:focus-visible { color:var(--ftshare-accent-ink); border-color:transparent; box-shadow:0 2px 14px -4px var(--ftshare-link); outline:none; }
.ftshare-settings .ftshare-key-pill:hover::before,.ftshare-settings .ftshare-key-pill:focus-visible::before { opacity:1; }
.ftshare-settings .ftshare-key-mark { position:relative; z-index:1; display:grid; place-items:center; width:16px; height:16px; flex:0 0 auto; border-radius:var(--dsw-radius-md); background:var(--ftshare-accent); color:var(--ftshare-accent-ink); font-size:8px; font-weight:800; letter-spacing:-.02em; }
.ftshare-settings .ftshare-key-swap { position:relative; z-index:1; display:inline-grid; align-items:center; height:17px; overflow:hidden; }
.ftshare-settings .ftshare-key-swap > span { grid-area:1/1; white-space:nowrap; transition:transform .34s cubic-bezier(.22,.61,.36,1),opacity .18s ease; }
.ftshare-settings .ftshare-key-idle { transform:translateY(0); }
.ftshare-settings .ftshare-key-hover { transform:translateY(100%); }
.ftshare-settings .ftshare-key-pill:hover .ftshare-key-idle,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-idle { transform:translateY(-100%); opacity:0; }
.ftshare-settings .ftshare-key-pill:hover .ftshare-key-hover,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-hover { transform:translateY(0); }
.ftshare-settings .ftshare-key-arrow { position:relative; z-index:1; width:10px; height:10px; flex:0 0 auto; transition:transform .24s ease; }
.ftshare-settings .ftshare-key-pill:hover .ftshare-key-arrow,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-arrow { transform:translate(1px,-1px); }
.ftshare-settings .ftshare-test-toggle { display:flex; align-items:center; gap:7px; width:100%; min-height:34px; margin-top:14px; padding:0 12px; border:0.5px solid var(--ftshare-border); border-radius:var(--dsw-radius-md); background:var(--ftshare-panel); color:var(--ftshare-muted); font-size:11.5px; text-align:left; }
.ftshare-settings .ftshare-test-toggle:hover { border-color:var(--ftshare-control); }
.ftshare-settings .ftshare-test-toggle .ftshare-test-state { font-weight:500; }
.ftshare-settings .ftshare-test-toggle.ftshare-test-ok .ftshare-test-state { color:var(--dsw-alias-state-success-primary); }
.ftshare-settings .ftshare-test-toggle.ftshare-test-warn .ftshare-test-state { color:var(--dsw-alias-state-warn-primary); }
.ftshare-settings .ftshare-test-chevron { width:12px; height:12px; margin-left:auto; flex:0 0 auto; transition:transform .18s ease; }
.ftshare-settings .ftshare-test-toggle[aria-expanded="true"] .ftshare-test-chevron { transform:rotate(180deg); }
.ftshare-settings .ftshare-test-panel { margin-top:8px; }
@keyframes ftshare-key-glow { 0%,100% { box-shadow:0 0 0 1px var(--dsw-alias-state-warn-primary), 0 0 8px -8px var(--dsw-alias-state-warn-primary); } 50% { box-shadow:0 0 0 1px var(--dsw-alias-state-warn-primary), 0 0 22px -8px var(--dsw-alias-state-warn-primary); } }
@media(prefers-reduced-motion:reduce) { .ftshare-settings.ftshare-key-highlight { animation:none; } .ftshare-settings .ftshare-key-swap > span { transition:opacity .01ms linear; transform:none !important; } .ftshare-settings .ftshare-key-idle { opacity:1; } .ftshare-settings .ftshare-key-hover { opacity:0; } .ftshare-settings .ftshare-key-pill:hover .ftshare-key-idle,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-idle { opacity:0; } .ftshare-settings .ftshare-key-pill:hover .ftshare-key-hover,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-hover { opacity:1; } .ftshare-settings .ftshare-key-arrow,.ftshare-settings .ftshare-key-mark,.ftshare-settings .ftshare-key-pill { transition-duration:.01ms; } }

@media(max-width:540px) { .ftshare-settings .ftshare-card { padding:16px; } .ftshare-settings .ftshare-result { grid-template-columns:1fr; gap:4px; } }
`
