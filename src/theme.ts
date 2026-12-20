// Shared visual style for the site page and the local app.
export const THEME_CSS = `@font-face{font-family:"Source Serif 4";font-weight:300;font-style:normal;font-display:swap;src:url("fonts/source-serif-4-latin-300-normal.woff2") format("woff2")}
@font-face{font-family:"Source Serif 4";font-weight:400;font-style:normal;font-display:swap;src:url("fonts/source-serif-4-latin-400-normal.woff2") format("woff2")}
@font-face{font-family:"Instrument Sans";font-weight:400;font-style:normal;font-display:swap;src:url("fonts/instrument-sans-latin-400-normal.woff2") format("woff2")}
@font-face{font-family:"Instrument Sans";font-weight:500;font-style:normal;font-display:swap;src:url("fonts/instrument-sans-latin-500-normal.woff2") format("woff2")}
@font-face{font-family:"Instrument Sans";font-weight:600;font-style:normal;font-display:swap;src:url("fonts/instrument-sans-latin-600-normal.woff2") format("woff2")}
@font-face{font-family:"Geist Mono";font-weight:400;font-style:normal;font-display:swap;src:url("fonts/geist-mono-latin-400-normal.woff2") format("woff2")}
@font-face{font-family:"Geist Mono";font-weight:500;font-style:normal;font-display:swap;src:url("fonts/geist-mono-latin-500-normal.woff2") format("woff2")}

:root {
  --peach: #f6e3d0;
  --peach-2: #f1d9c2;
  --peach-3: #e9c9ac;
  --maroon: #2b1512;
  --maroon-2: #3a1c17;
  --maroon-3: #4a241d;
  --ink: #2b1512;
  --muted: #86605a;
  --accent: #e2491b;
  --accent-2: #c93d12;
  --faded: #7d564e;
  --dash: rgba(43, 21, 18, 0.34);
  --serif: "Source Serif 4", Georgia, "Times New Roman", serif;
  --sans: "Instrument Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --mono: "Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
body { margin: 0; background: var(--peach); color: var(--ink); font: 16px/1.6 var(--sans); -webkit-font-smoothing: antialiased; overflow-x: hidden; }
.wrap { max-width: 1180px; margin: 0 auto; padding: 0 28px; }
a { color: var(--accent-2); }
.mono { font-family: var(--mono); }
.nw { white-space: nowrap; }
.skip { position: absolute; left: -9999px; top: 0; background: var(--maroon); color: var(--peach); padding: 10px 14px; z-index: 100; }
.skip:focus { left: 12px; top: 12px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }

/* nav */
.nav { background: var(--maroon); color: var(--peach); border-bottom: 1px dashed rgba(246, 227, 208, 0.28); }
.nav-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 14px; padding-bottom: 14px; flex-wrap: wrap; }
.brand { font-family: var(--serif); font-weight: 400; font-size: 22px; letter-spacing: -0.01em; color: var(--peach); text-decoration: none; }
.nav-links { display: flex; gap: 22px; flex-wrap: wrap; }
.nav-links a { font-family: var(--mono); font-size: 14px; color: var(--peach); text-decoration: none; border-bottom: 1px dashed transparent; padding-bottom: 2px; }
.nav-links a:hover, .nav-links a:focus-visible { border-bottom-color: var(--accent); color: #fff; }

/* hero */
.hero { position: relative; overflow: hidden; background: linear-gradient(180deg, #170a08 0%, #3d120d 28%, #8f2a12 55%, #d95a22 78%, var(--peach) 100%); color: #fbeadc; }
.hero-tex { position: absolute; inset: 0; margin: 0; padding: 18px 22px; font-family: var(--mono); font-size: 13px; line-height: 1.9; color: #fbeadc; opacity: 0.09; white-space: pre; overflow: hidden; pointer-events: none; user-select: none; }
.hero-grid { position: relative; display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 44px; align-items: center; padding-top: 76px; padding-bottom: 96px; }
.hero-grid > * { min-width: 0; }
.hero-kicker { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; letter-spacing: 0.04em; color: #f7d9c4; background: rgba(23, 10, 8, 0.35); border: 1px dashed rgba(251, 234, 220, 0.4); padding: 6px 12px; margin-bottom: 22px; }
.hero-kicker .mark { color: var(--accent); }
.hero-h1 { font-family: var(--serif); font-weight: 300; font-size: clamp(34px, 5vw, 64px); line-height: 1.04; letter-spacing: -0.015em; margin: 0 0 20px; color: #fff3e6; text-wrap: balance; }
.hero-h1 .h-b { color: rgba(255, 243, 230, 0.68); }
.hero-sub { font-size: 18px; line-height: 1.55; max-width: 46ch; color: #f6dcc9; margin: 0 0 30px; }
.hero-cta { display: flex; gap: 14px; flex-wrap: wrap; }
.btn { display: inline-flex; align-items: center; gap: 10px; font-family: var(--sans); font-weight: 600; font-size: 16px; text-decoration: none; padding: 13px 20px; border: 1.5px solid transparent; cursor: pointer; transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease; }
.btn .arr { font-family: var(--mono); font-weight: 500; }
.btn-fill { background: var(--maroon); color: #fff3e6; border-color: var(--maroon); }
.btn-fill:hover { background: var(--maroon-3); border-color: var(--maroon-3); }
.btn-fill:active { background: var(--maroon-2); border-color: var(--maroon-2); }
.btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.btn[disabled], .btn:disabled { opacity: 0.45; cursor: not-allowed; }
.hero .btn-fill { background: #fbe3cf; color: var(--maroon); border-color: #fbe3cf; }
.hero .btn-fill:hover { background: #f3d2b6; border-color: #f3d2b6; }
.hero .btn-fill:active { background: #ecc8a9; border-color: #ecc8a9; }
.btn-line { background: transparent; color: #fff3e6; border-color: rgba(255, 243, 230, 0.7); }
.btn-line:hover { border-color: #fff3e6; background: rgba(255, 243, 230, 0.08); }
.btn-line:focus-visible { outline-color: #fff3e6; }

.hero-panel { background: var(--maroon); border: 1px solid var(--maroon-3); box-shadow: 10px 10px 0 rgba(23, 10, 8, 0.35); color: #f7e6d8; padding: 0 0 8px; }
.hp-head { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-bottom: 1px dashed rgba(246, 227, 208, 0.25); font-size: 13px; color: #d9b9a8; }
.hp-dot { width: 8px; height: 8px; background: var(--accent); display: inline-block; }
.hp-step { padding: 12px 18px 4px; border-left: 3px solid transparent; }
.hp-label { font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.03em; color: #cfa593; margin-bottom: 6px; display: flex; align-items: center; gap: 8px; }
.hp-num { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; background: rgba(226, 73, 27, 0.2); color: #ffb99c; font-size: 11px; }
.hp-code { font-family: var(--mono); font-size: 15px; line-height: 1.55; padding: 8px 12px; display: flex; gap: 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.hp-code .dl-sign { flex: none; }
.hp-err { color: #ffc0ab; background: rgba(226, 73, 27, 0.14); border-left: 2px solid var(--accent); white-space: pre-wrap; overflow-wrap: anywhere; display: block; }
.hp-ok { color: #a9e6b5; background: rgba(70, 160, 95, 0.16); border-left: 2px solid #5fbf7c; display: block; }
.hp-step .dl-del { background: rgba(226, 73, 27, 0.14); color: #ffc0ab; }
.hp-step .dl-add { background: rgba(70, 160, 95, 0.16); color: #a9e6b5; }
.hp-step .tok-k { color: #ffd9a6; }
.hp-step .tok-s { color: #f5c99b; }
.hp-step .tok-n { color: #f5c99b; }
.hp-step .tok-c { color: #b79a8c; }
.hero-panel.anim .hp-step { opacity: 0.22; transition: opacity 0.35s ease; }
.hero-panel.anim .hp-step.is-shown { opacity: 1; }
.hero-panel.anim .hp-step.is-active { border-left-color: var(--accent); }
@media (prefers-reduced-motion: reduce) { .hero-panel.anim .hp-step { transition: none; } }

/* sections */
.sec { position: relative; padding: 72px 0 8px; }
.sec::before { content: ""; position: absolute; top: 0; left: 28px; right: 28px; border-top: 1px dashed var(--dash); }
.sec::after { content: ""; position: absolute; top: -4px; left: 28px; width: 7px; height: 7px; background: var(--ink); }
.slabel { display: inline-flex; align-items: center; gap: 8px; background: var(--peach-3); color: var(--ink); font-family: var(--mono); font-size: 13px; letter-spacing: 0.04em; padding: 5px 10px; margin-bottom: 20px; }
.slabel .mark { color: var(--accent-2); }
.h { font-family: var(--serif); font-weight: 300; font-size: clamp(30px, 4vw, 50px); line-height: 1.06; letter-spacing: -0.015em; margin: 0 0 16px; max-width: 24ch; text-wrap: balance; }
.h .h-a { color: var(--ink); }
.h .h-b { color: var(--faded); }
.lede { font-size: 17px; color: var(--muted); max-width: 62ch; margin: 0 0 34px; }
.accent { color: var(--accent-2); font-weight: 500; }

/* stats */
.stats { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 12px; margin-bottom: 40px; }
.stat { background: var(--maroon); color: #f7e6d8; padding: 18px 16px 16px; border-top: 3px solid var(--accent); }
.stat-n { font-family: var(--mono); font-size: 40px; font-weight: 500; line-height: 1; color: #ffb48f; }
.stat-l { font-size: 14px; line-height: 1.35; color: #e3c7b6; margin-top: 8px; }

/* bars */
.bars { display: grid; grid-template-columns: 1fr 1fr; gap: 30px; margin-bottom: 44px; }
.bar-title { font-size: 15px; color: var(--ink); margin-bottom: 10px; }
.bar { display: flex; height: 22px; background: var(--peach-2); border: 1px solid var(--dash); overflow: hidden; }
.seg { display: block; height: 100%; }
.seg-broken { background: var(--accent); }
.seg-err { background: #b3542f; }
.seg-ok { background: var(--maroon); }
.seg-cnc { background: var(--peach-3); }
.barwrap { margin-bottom: 26px; }
#older .barwrap { margin-bottom: 48px; }
.legend { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 14px; color: var(--muted); }
.legend li { display: inline-flex; align-items: center; gap: 6px; }
.legend .mono { color: var(--ink); }
.sw { width: 10px; height: 10px; display: inline-block; }
.sw-broken { background: var(--accent); }
.sw-err { background: #b3542f; }
.sw-ok { background: var(--maroon); }
.sw-cnc { background: var(--peach-3); border: 1px solid var(--dash); }

/* articles */
.rows { border-top: 1px dashed var(--dash); }
details.article { border-bottom: 1px dashed var(--dash); }
details.article > summary { list-style: none; cursor: pointer; display: flex; align-items: baseline; gap: 18px; padding: 22px 0; }
details.article > summary::-webkit-details-marker { display: none; }
.row-num { font-size: 14px; color: var(--accent-2); flex: none; width: 2.4ch; }
.row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.row-title { font-family: var(--serif); font-weight: 400; font-size: clamp(20px, 2.4vw, 28px); line-height: 1.15; letter-spacing: -0.01em; color: var(--ink); }
.row-meta { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.row-date { font-size: 13px; color: var(--muted); }
.row-plus { font-family: var(--mono); font-size: 26px; font-weight: 400; color: var(--accent-2); flex: none; line-height: 1; }
details.article[open] .row-plus { transform: rotate(45deg); }
.article-body { padding: 4px 0 26px 44px; }
.article-meta { margin-bottom: 6px; }
.article-meta a { font-family: var(--mono); font-size: 14px; color: var(--accent-2); text-decoration: none; border-bottom: 1px dashed var(--accent-2); overflow-wrap: anywhere; }
.sub-label { margin: 22px 0 12px; font-weight: 400; }
.problem { border-left: 2px dashed var(--dash); padding: 4px 0 4px 16px; margin: 0 0 16px; }
.problem-head { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
.loc { font-family: var(--mono); font-size: 15px; color: var(--ink); overflow-wrap: anywhere; }
.pkg { font-family: var(--mono); font-size: 14px; color: var(--ink); margin-top: 8px; }
.pkg .k { color: var(--muted); }
.pkg .ver { color: var(--accent-2); }
.problem-msg { color: var(--muted); font-size: 15px; margin-top: 6px; font-family: var(--mono); overflow-wrap: anywhere; }
.tag { font-family: var(--mono); font-size: 12.5px; padding: 3px 8px; white-space: nowrap; display: inline-block; }
.tag-break { background: var(--accent); color: #fff7ee; }
.tag-wrong { background: var(--maroon); color: #f7e6d8; }
.repair { margin: 0 0 22px; }
.repair-head { font-weight: 600; margin-bottom: 4px; }
.repair-reason { color: var(--muted); font-size: 16px; margin-bottom: 12px; }
.norepair { color: var(--muted); font-size: 16px; border-left: 2px dashed var(--dash); padding-left: 16px; }

/* diffs on dark panels */
.diff { background: var(--maroon); border: 1px solid var(--maroon-3); }
.diff-legend { display: flex; gap: 18px; padding: 10px 16px; border-bottom: 1px dashed rgba(246, 227, 208, 0.25); font-family: var(--mono); font-size: 13px; }
.lg-del { color: #ffb3a0; }
.lg-add { color: #a9e6b5; }
.lg-ctx { color: #c9ac9d; }
.diff-body { overflow-x: auto; padding: 8px 0; }
.dl { display: flex; white-space: pre; font-family: var(--mono); font-size: 15px; line-height: 1.6; color: #f7e6d8; }
.dl-sign { width: 2.2ch; flex: none; text-align: center; user-select: none; font-weight: 500; }
.dl-code { flex: 1; }
.dl-del { background: rgba(226, 73, 27, 0.18); color: #ffc0ab; }
.dl-del .dl-sign { color: #ff8f6a; }
.dl-add { background: rgba(70, 160, 95, 0.18); color: #a9e6b5; }
.dl-add .dl-sign { color: #7fdc9a; }
.tok-k { color: #ffd9a6; }
.tok-s { color: #f5c99b; }
.tok-c { color: #b79a8c; font-style: italic; }
.tok-n { color: #f5c99b; }

/* how it decides */
.how-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 36px; align-items: start; margin-bottom: 30px; }
.steps { list-style: none; margin: 0; padding: 0; }
.step { border-top: 1px dashed var(--dash); }
.step:last-child { border-bottom: 1px dashed var(--dash); }
.step-btn { display: flex; gap: 16px; width: 100%; text-align: left; background: none; border: 0; padding: 18px 12px 18px 0; cursor: pointer; color: var(--ink); font: inherit; }
.step-btn:hover .step-title { color: var(--accent-2); }
.step-btn.is-active { border-left: 3px solid var(--accent); padding-left: 12px; background: rgba(226, 73, 27, 0.06); }
.step-num { font-size: 13px; color: var(--accent-2); flex: none; width: 2.4ch; padding-top: 3px; }
.step-body { display: flex; flex-direction: column; gap: 6px; }
.step-title { font-weight: 600; font-size: 17px; }
.step-text { font-size: 16px; color: var(--muted); line-height: 1.55; }
.how-panel { background: var(--maroon); border: 1px solid var(--maroon-3); color: #f7e6d8; position: sticky; top: 18px; }
.how-out { padding: 16px 18px 18px; min-height: 150px; }
.step-out { display: none; margin: 0; font-family: var(--mono); font-size: 15px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; color: #f7e6d8; }
.step-out.is-active { display: block; }

/* note */
.sec-note { padding-bottom: 72px; }
.note { display: inline-flex; align-items: center; gap: 12px; background: var(--maroon); color: #fff3e6; font-family: var(--serif); font-size: clamp(20px, 2.4vw, 28px); font-weight: 300; padding: 18px 24px; border-left: 4px solid var(--accent); }
.note .mark { color: var(--accent); flex: none; }

/* footer */
.foot { position: relative; overflow: hidden; background: var(--maroon); color: #f7e6d8; padding: 30px 0 0; }
.foot-row { display: flex; justify-content: space-between; gap: 18px; flex-wrap: wrap; align-items: center; }
.foot-links { display: flex; gap: 22px; flex-wrap: wrap; }
.foot-links a { font-family: var(--mono); font-size: 14px; color: #f7e6d8; text-decoration: none; border-bottom: 1px dashed transparent; }
.foot-links a:hover, .foot-links a:focus-visible { border-bottom-color: var(--accent); }
.foot-meta { font-size: 13px; color: #c9ac9d; }
.foot-name { font-family: var(--serif); font-weight: 300; font-size: clamp(38px, 14vw, 220px); line-height: 0.86; letter-spacing: -0.03em; color: rgba(247, 230, 216, 0.13); padding: 26px 28px 0; white-space: nowrap; user-select: none; pointer-events: none; margin-bottom: -0.16em; }

@media (max-width: 960px) {
  .stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .hero-grid { grid-template-columns: 1fr; gap: 30px; padding-top: 48px; padding-bottom: 56px; }
  .how-grid { grid-template-columns: 1fr; }
  .how-panel { position: static; }
  .bars { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .wrap { padding: 0 18px; }
  .sec::before { left: 18px; right: 18px; }
  .sec::after { left: 18px; }
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .stat-n { font-size: 32px; }
  .hero-panel { box-shadow: 6px 6px 0 rgba(23, 10, 8, 0.35); }
  .article-body { padding-left: 0; }
  .foot-name { padding: 20px 18px 0; }
  .row-plus { font-size: 22px; }
}
`;
