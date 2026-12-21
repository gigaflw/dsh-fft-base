/**
 * The API Key card's own styles, rendered by the card component's `<style>`.
 *
 * A card owns everything past the section shell: the core declares the
 * `--ftshare-*` tokens and the section container, never card internals.
 * Every selector stays scoped under `.ftshare-settings`, so a card never
 * styles another card's markup.
 */
export const API_KEY_CARD_CSS = `
.ftshare-settings .ftshare-section-state { margin-left:auto; font-size:12px; color:var(--ftshare-muted); }
.ftshare-settings .ftshare-state-ok { color:var(--dsw-alias-state-success-primary); }
.ftshare-settings .ftshare-state-warn { color:var(--dsw-alias-state-warn-primary); }
.ftshare-settings .ftshare-state-optional,.ftshare-settings .ftshare-state-neutral,.ftshare-settings .ftshare-state-unknown { color:var(--ftshare-muted); }
.ftshare-settings button.ftshare-danger { color:var(--ftshare-error); }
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
.ftshare-settings .ftshare-key-pill { position:relative; display:inline-flex; align-items:center; gap:7px; min-height:28px; margin-left:auto; padding:4px 12px; border:0.5px solid var(--ftshare-border); border-radius:999px; overflow:hidden; background:transparent; color:var(--ftshare-muted); font-size:12px; font-weight:500; line-height:normal; text-decoration:none; transition:color .24s ease,border-color .24s ease,box-shadow .24s ease; }
.ftshare-settings .ftshare-key-pill::before { content:''; position:absolute; inset:0; z-index:0; opacity:0; background:linear-gradient(120deg,#3b6bff 0%,#6a5cff 50%,#9a5cff 100%); transition:opacity .24s ease; }
.ftshare-settings .ftshare-key-pill:hover,.ftshare-settings .ftshare-key-pill:focus-visible { color:#ffffff; border-color:transparent; box-shadow:0 2px 14px -4px rgba(88,92,255,.55); outline:none; }
.ftshare-settings .ftshare-key-pill:hover::before,.ftshare-settings .ftshare-key-pill:focus-visible::before { opacity:1; }
.ftshare-settings .ftshare-key-swap { position:relative; z-index:1; display:inline-grid; align-items:center; height:17px; overflow:hidden; }
.ftshare-settings .ftshare-key-swap > span { grid-area:1/1; white-space:nowrap; transition:transform .34s cubic-bezier(.22,.61,.36,1),opacity .18s ease; }
.ftshare-settings .ftshare-key-idle { transform:translateY(0); }
.ftshare-settings .ftshare-key-hover { transform:translateY(100%); }
.ftshare-settings .ftshare-key-pill:hover .ftshare-key-idle,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-idle { transform:translateY(-100%); opacity:0; }
.ftshare-settings .ftshare-key-pill:hover .ftshare-key-hover,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-hover { transform:translateY(0); }
.ftshare-settings .ftshare-key-arrow { position:relative; z-index:1; width:10px; height:10px; flex:0 0 auto; transition:transform .24s ease; }
.ftshare-settings .ftshare-key-pill:hover .ftshare-key-arrow,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-arrow { transform:translate(1px,-1px); }
.ftshare-settings .ftshare-test-toggle { display:flex; align-items:center; gap:7px; width:100%; min-height:34px; margin-top:14px; padding:0 12px; border:0.5px solid var(--ftshare-border); border-radius:var(--dsw-radius-md); background:var(--ftshare-panel); color:var(--ftshare-muted); font-size:13px; text-align:left; }
.ftshare-settings .ftshare-test-toggle:hover { border-color:var(--ftshare-control); }
.ftshare-settings .ftshare-test-toggle .ftshare-test-state { font-weight:500; }
.ftshare-settings .ftshare-test-toggle.ftshare-test-ok .ftshare-test-state { color:var(--dsw-alias-state-success-primary); }
.ftshare-settings .ftshare-test-toggle.ftshare-test-warn .ftshare-test-state { color:var(--dsw-alias-state-warn-primary); }
.ftshare-settings .ftshare-test-chevron { width:12px; height:12px; margin-left:auto; flex:0 0 auto; transition:transform .18s ease; }
.ftshare-settings .ftshare-test-toggle[aria-expanded="true"] .ftshare-test-chevron { transform:rotate(180deg); }
.ftshare-settings .ftshare-test-panel { margin-top:8px; }

/* First-run guidance: one anchored card, with a persistent product dock below. */
.ftshare-settings .fts-stage { position:relative; overflow:hidden; overflow:clip; overflow-clip-margin:10px; }
.ftshare-settings .fts-stage-layer { position:absolute; top:0; left:0; right:0; opacity:0; visibility:hidden; transform:translateY(4px); pointer-events:none; transition:opacity .12s ease,transform .12s ease,visibility 0s linear .12s; }
.ftshare-settings .fts-stage-layer.is-active { opacity:1; visibility:visible; transform:none; pointer-events:auto; transition:opacity .22s ease .13s,transform .22s ease .13s,visibility 0s linear .13s; }
.ftshare-settings .fts-stage-layer.is-leaving { pointer-events:none; animation:fts-check-leave .2s ease-in both; }

/* Validation checklist: also used standalone when rotating an already working Key. */
.ftshare-settings .ftshare-check-card { animation:fts-check-enter .18s ease-out both; }
.ftshare-settings .ftshare-check-card.is-leaving { pointer-events:none; animation:fts-check-leave .2s ease-in both; }
.ftshare-settings .fts-check-head { display:flex; align-items:center; gap:8px; min-height:22px; }
.ftshare-settings .fts-check-title { margin:0; font-size:14px; line-height:22px; font-weight:600; color:var(--ftshare-text); }
.ftshare-settings .ftshare-check-card.is-failed .fts-check-title,
.ftshare-settings .fts-stage-layer.is-failed .fts-check-title { color:var(--ftshare-error); }
.ftshare-settings .ftshare-check-card.is-complete .fts-check-title,
.ftshare-settings .fts-stage-layer.is-complete .fts-check-title { color:var(--dsw-alias-state-success-primary); }
.ftshare-settings .fts-check-spinner { flex:none; width:14px; height:14px; box-sizing:border-box; border:1.6px solid color-mix(in srgb,var(--ftshare-accent) 28%,transparent); border-top-color:var(--ftshare-accent-on-surface); border-radius:999px; animation:fts-spin .8s linear infinite; }
.ftshare-settings .fts-checks { display:flex; flex-direction:column; margin-top:12px; }
.ftshare-settings .fts-check-row { display:grid; grid-template-columns:22px 84px minmax(0,1fr); align-items:center; column-gap:10px; min-height:38px; padding:8px 0; border-top:0.5px solid var(--ftshare-border); }
.ftshare-settings .fts-check-row.is-queued { opacity:.5; }
.ftshare-settings .fts-check-row.is-skipped { opacity:.55; }
.ftshare-settings .fts-check-icon { width:22px; height:22px; box-sizing:border-box; border-radius:999px; display:grid; place-items:center; }
.ftshare-settings .fts-check-icon svg { width:13px; height:13px; }
.ftshare-settings .fts-check-icon.is-ok { color:var(--dsw-alias-state-success-primary); background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent); animation:fts-check-pop .26s cubic-bezier(.2,.8,.2,1) both; }
.ftshare-settings .fts-check-icon.is-ok svg path { stroke-dasharray:1; stroke-dashoffset:1; animation:fts-check-draw .22s ease-out .06s forwards; }
.ftshare-settings .fts-check-icon.is-fail { color:var(--dsw-alias-state-error-primary); background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent); animation:fts-check-pop .22s cubic-bezier(.2,.8,.2,1) both; }
.ftshare-settings .fts-check-icon.is-pending { border:1.6px solid color-mix(in srgb,var(--ftshare-accent) 28%,transparent); border-top-color:var(--ftshare-accent-on-surface); animation:fts-spin .8s linear infinite; }
.ftshare-settings .fts-check-icon.is-queued { border:1.5px solid var(--ftshare-border); }
.ftshare-settings .fts-check-label { font-size:13px; line-height:20px; font-weight:500; color:var(--ftshare-text); white-space:nowrap; }
.ftshare-settings .fts-check-message { min-width:0; font-size:12.5px; line-height:1.55; color:var(--ftshare-muted); overflow-wrap:anywhere; }
.ftshare-settings .fts-check-row.is-fail .fts-check-message { color:var(--ftshare-error); }
.ftshare-settings .fts-check-row.is-neutral .fts-check-label,
.ftshare-settings .fts-check-row.is-neutral .fts-check-message,
.ftshare-settings .fts-check-row.is-skipped .fts-check-label,
.ftshare-settings .fts-check-row.is-skipped .fts-check-message { color:var(--ftshare-muted); }
.ftshare-settings .fts-check-time { margin-top:8px; padding-top:10px; border-top:0.5px solid var(--ftshare-border); font-size:12px; line-height:1.5; color:var(--ftshare-muted); }

/* Compact verified header lives in the collapsed top surface. */
.ftshare-settings .fts-success-head { display:flex; align-items:flex-start; gap:10px; }
.ftshare-settings .fts-success-copy { flex:1; min-width:0; }
.ftshare-settings .fts-check { flex:none; display:grid; place-items:center; width:22px; height:22px; border-radius:999px; color:var(--dsw-alias-state-success-primary); background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent); }
.ftshare-settings .fts-check svg { width:13px; height:13px; }
.ftshare-settings .fts-guide-title { min-width:0; margin:0; font-size:15px; line-height:22px; font-weight:600; color:var(--ftshare-text); }
.ftshare-settings .fts-guide-sub { margin:4px 0 0; font-size:12.5px; line-height:19px; color:var(--ftshare-muted); }
.ftshare-settings .fts-anchor-results { margin-top:12px; }
.ftshare-settings .fts-anchor-results .fts-checks { margin-top:0; }
.ftshare-settings .fts-anchor-results .fts-check-row:first-child { border-top:0; }
.ftshare-settings .fts-link { display:inline-flex; align-items:center; gap:4px; min-height:26px; margin:0; padding:0 2px; border:0; border-radius:var(--dsw-radius-xs); background:transparent; box-shadow:none; color:var(--ftshare-muted); font-size:12px; line-height:26px; font-weight:400; cursor:pointer; }
.ftshare-settings .fts-link:hover { color:var(--ftshare-text); }
.ftshare-settings .fts-link svg { width:11px; height:11px; transition:transform .18s ease; }
.ftshare-settings .fts-link[aria-expanded="true"] svg { transform:rotate(180deg); }
.ftshare-settings .fts-results-toggle { flex:none; align-self:flex-start; margin:-2px 0 0 auto; }

/* Persistent bottom dock: the same question nodes move from preview to ready. */
.ftshare-settings .fts-anchor-dock { margin-top:16px; padding-top:14px; border-top:0.5px solid var(--ftshare-border); transition:opacity .28s ease; }
.ftshare-settings .fts-anchor-dock.is-waiting { opacity:.38; pointer-events:none; }
.ftshare-settings .fts-guide-preview-head { height:20px; margin:0 0 10px; overflow:hidden; opacity:1; transition:height .3s cubic-bezier(.4,0,.2,1),margin .3s cubic-bezier(.4,0,.2,1),opacity .18s ease; }
.ftshare-settings .fts-guide-dock.is-ready .fts-guide-preview-head { height:0; margin-bottom:0; opacity:0; }
.ftshare-settings .fts-guide-preview-title { margin:0; font-size:13px; line-height:20px; font-weight:600; color:var(--ftshare-text); }
.ftshare-settings .fts-list { display:flex; flex-direction:column; gap:8px; margin:0; }
.ftshare-settings .fts-q { display:grid; grid-template-columns:minmax(0,1fr) 15px; align-items:center; column-gap:14px; width:100%; min-height:0; margin:0; padding:10px 12px 11px 14px; border:0.5px solid var(--ftshare-border); border-radius:var(--dsw-radius-md); background:transparent; color:var(--ftshare-text); font:inherit; text-align:left; cursor:default; transition:border-color .16s ease,background-color .16s ease; }
.ftshare-settings .fts-q-body { min-width:0; display:block; }
.ftshare-settings .fts-q-head { display:flex; align-items:center; gap:6px; margin:0 0 3px; min-height:17px; }
.ftshare-settings .fts-q-title { display:inline-block; margin:0; font-size:11.5px; line-height:17px; font-weight:600; letter-spacing:.04em; color:var(--ftshare-muted); }
.ftshare-settings .fts-q-text { display:block; font-size:13px; line-height:1.62; color:var(--ftshare-text); }
.ftshare-settings .fts-q-action { position:relative; display:inline-flex; align-items:center; justify-content:center; width:15px; height:15px; color:var(--ftshare-muted); opacity:0; transform:translateX(-3px); transition:opacity .22s ease,transform .22s ease,color .16s ease; pointer-events:none; }
.ftshare-settings .fts-q-action svg { display:block; width:15px; height:15px; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:nth-child(1) .fts-q-action { transition-delay:80ms; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:nth-child(2) .fts-q-action { transition-delay:125ms; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:nth-child(3) .fts-q-action { transition-delay:170ms; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:nth-child(4) .fts-q-action { transition-delay:215ms; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q .fts-q-action { opacity:1; transform:none; pointer-events:auto; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:not(.is-locked) { cursor:pointer; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:not(.is-locked):hover { border-color:color-mix(in srgb,var(--ftshare-accent) 62%,var(--ftshare-border)); background:color-mix(in srgb,var(--ftshare-accent) 6%,transparent); }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:not(.is-locked):hover .fts-q-action { color:var(--ftshare-accent-on-surface); transform:translateX(2px); transition-delay:0ms; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q:not(.is-locked):focus-visible { outline-offset:2px; }
.ftshare-settings .fts-q.is-locked { cursor:default; }
.ftshare-settings .fts-q.is-locked:hover { border-color:var(--ftshare-border); background:transparent; }
.ftshare-settings .fts-q-action.is-lock { cursor:help; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q.is-locked .fts-q-action.is-lock::after { content:attr(data-tip); position:absolute; right:0; bottom:calc(100% + 8px); z-index:5; padding:5px 9px; border-radius:var(--dsw-radius-sm); background:var(--ftshare-text); color:var(--ftshare-panel); font-size:11.5px; line-height:1.5; font-weight:600; letter-spacing:0; white-space:nowrap; box-shadow:var(--dsw-elevation-prominent); opacity:0; visibility:hidden; transform:translateY(3px); transition:opacity .14s ease,transform .14s ease,visibility .14s; pointer-events:none; }
.ftshare-settings .fts-guide-dock.is-ready .fts-q.is-locked .fts-q-action.is-lock:hover::after { opacity:1; visibility:visible; transform:none; }
@keyframes fts-spin { to { transform:rotate(360deg); } }
@keyframes fts-check-enter { from { opacity:0; transform:translateY(4px); } to { opacity:1; transform:none; } }
@keyframes fts-check-leave { from { opacity:1; transform:none; } to { opacity:0; transform:translateY(-4px); } }
@keyframes fts-check-pop { 0% { opacity:0; transform:scale(.6); } 70% { transform:scale(1.08); } 100% { opacity:1; transform:scale(1); } }
@keyframes fts-check-draw { to { stroke-dashoffset:0; } }
@media(prefers-reduced-motion:reduce) {
  .ftshare-settings .fts-stage-layer,
  .ftshare-settings .fts-guide-preview-head,
  .ftshare-settings .fts-anchor-dock,
  .ftshare-settings .fts-q-action,
  .ftshare-settings .fts-link svg { transition:none !important; }
  .ftshare-settings .ftshare-check-card,
  .ftshare-settings .ftshare-check-card.is-leaving,
  .ftshare-settings .fts-stage-layer.is-leaving,
  .ftshare-settings .fts-check-icon.is-ok,
  .ftshare-settings .fts-check-icon.is-fail { animation:none !important; }
  .ftshare-settings .fts-check-spinner,
  .ftshare-settings .fts-check-icon.is-pending { animation:none !important; border-top-color:var(--ftshare-accent); }
  .ftshare-settings .fts-check-icon.is-ok svg path { animation:none !important; stroke-dashoffset:0; }
  .ftshare-settings .fts-guide-dock.is-ready .fts-q.is-locked .fts-q-action.is-lock::after { transition:none !important; }
}
@keyframes ftshare-key-glow { 0%,100% { box-shadow:0 0 0 1px var(--dsw-alias-state-warn-primary), 0 0 8px -8px var(--dsw-alias-state-warn-primary); } 50% { box-shadow:0 0 0 1px var(--dsw-alias-state-warn-primary), 0 0 22px -8px var(--dsw-alias-state-warn-primary); } }
@media(prefers-reduced-motion:reduce) { .ftshare-settings.ftshare-key-highlight { animation:none; } .ftshare-settings .ftshare-key-swap > span { transition:opacity .01ms linear; transform:none !important; } .ftshare-settings .ftshare-key-idle { opacity:1; } .ftshare-settings .ftshare-key-hover { opacity:0; } .ftshare-settings .ftshare-key-pill:hover .ftshare-key-idle,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-idle { opacity:0; } .ftshare-settings .ftshare-key-pill:hover .ftshare-key-hover,.ftshare-settings .ftshare-key-pill:focus-visible .ftshare-key-hover { opacity:1; } .ftshare-settings .ftshare-key-arrow,.ftshare-settings .ftshare-key-pill { transition-duration:.01ms; } }

@media(max-width:540px) { .ftshare-settings .ftshare-card { padding:16px; } .ftshare-settings .ftshare-result { grid-template-columns:1fr; gap:4px; } }
`
