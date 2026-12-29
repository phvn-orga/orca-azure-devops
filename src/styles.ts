// The panel's style sheet, written against the theme Orca hands the frame, in
// the grammar of orca-cockpit: every colour comes from the --orca-* variables,
// a group is a band with a hairline under it, its rows are flush, and what a
// row unfolds opens inside it. What moves is what Orca moves: chevrons, hover
// and selection colours, folds.

export const STYLE = `
:root {
  /* The theme's accent, which the panel sets from its focus ring or its primary (panel.ts). */
  --ac: var(--orca-ring);
  --bg: var(--orca-card); --fg: var(--orca-foreground); --pop: var(--orca-popover);
  --mut: var(--orca-muted-foreground);
  --mut2: color-mix(in srgb, var(--orca-muted-foreground) 45%, var(--orca-foreground));
  --line: var(--orca-border); --line2: color-mix(in srgb, var(--fg) 20%, transparent);
  --hov: color-mix(in srgb, var(--orca-accent) 62%, transparent);
  --fill: color-mix(in srgb, var(--fg) 9%, transparent);
  --foc: color-mix(in srgb, var(--orca-ring) 70%, var(--fg));
  --head: color-mix(in srgb, var(--fg) 9%, var(--bg)); --body: color-mix(in srgb, var(--fg) 3%, var(--bg));
  --rl: var(--orca-radius, 10px); --r: calc(var(--rl) * .8); --rs: calc(var(--rl) * .6);
  --px: 12px; --mo: .15s cubic-bezier(.4, 0, .2, 1);
  --bad: color-mix(in srgb, var(--orca-destructive) 88%, var(--fg));
  --good: color-mix(in srgb, #147638 88%, var(--fg)); --warn: color-mix(in srgb, #ca8a04 50%, var(--fg));
  /* A work item type's own colour, brought towards the text so it reads on any ground. */
  --tint: 78%;
  color-scheme: light;
}
:root.dark {
  --pop: color-mix(in srgb, var(--fg) 10%, var(--bg)); --body: color-mix(in srgb, var(--fg) 5%, var(--bg));
  --bad: color-mix(in srgb, var(--orca-destructive) 82%, var(--fg));
  --good: color-mix(in srgb, #86efac 86%, var(--bg)); --warn: color-mix(in srgb, #eab308 88%, var(--fg));
  --tint: 70%;
  color-scheme: dark;
}
* { box-sizing: border-box; min-width: 0; }
html, body { height: 100%; margin: 0; }
body { overflow: hidden; background: var(--bg); color: var(--fg); font: 400 13px/1.45 var(--orca-font-sans, Geist, system-ui, sans-serif); font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }
button, input, select, textarea { font: inherit; color: inherit; }
button { background: none; border: 0; padding: 0; cursor: pointer; text-align: inherit; }
button:disabled { cursor: default; }
input { caret-color: var(--ac); }
::placeholder { color: var(--mut); opacity: 1; }
::selection { background: color-mix(in srgb, var(--ac) 35%, transparent); }
[hidden] { display: none !important; }
:focus-visible { outline: 2px solid var(--foc); outline-offset: -1px; border-radius: var(--r); }
svg.i { flex: none; display: block; }
.el { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mu { color: var(--mut); }

.panel { position: relative; height: 100%; display: flex; flex-direction: column; overflow-wrap: break-word; }
.scroll { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--mut) 34%, transparent) transparent; }

/* The head: the board shown, the sprint */
.hd { flex: none; display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 var(--px); background: var(--head); border-bottom: 1px solid var(--line); font-size: 12px; }
.pick { display: flex; align-items: center; gap: 6px; height: 26px; margin-left: -6px; padding: 0 6px; border-radius: var(--rs); font-size: 13px; font-weight: 620; transition: background-color var(--mo); }
.pick:hover, .pick[aria-expanded=true] { background: var(--hov); }
.pick .cv { color: var(--mut); }
.hd .sprint { margin-left: auto; color: var(--mut); white-space: nowrap; }

/* Tabs, as the cockpit's */
.ptabs { flex: none; display: grid; grid-auto-flow: column; grid-auto-columns: auto; justify-content: start; padding: 0 4px; background: var(--bg); border-bottom: 1px solid var(--line2); }
.ptabs button { position: relative; display: flex; align-items: center; justify-content: center; gap: 7px; height: 40px; padding: 0 10px; font-size: 13px; font-weight: 550; color: var(--mut); white-space: nowrap; transition: color var(--mo); }
.ptabs button::after { content: ""; position: absolute; inset: auto 0 -1px; height: 2px; background: var(--fg); opacity: 0; transition: opacity var(--mo); }
.ptabs button:is(:hover, [aria-selected=true]) { color: var(--fg); }
.ptabs button[aria-selected=true]::after { opacity: 1; }
.n { display: inline-grid; place-items: center; height: 17px; min-width: 22px; padding: 0 6px; border: 1px solid var(--line2); border-radius: var(--rs); font-size: 11px; font-weight: 600; background: var(--bg); color: var(--fg); }

/* A column: its band, then its rows */
.pg { display: flex; align-items: center; gap: 8px; width: 100%; height: 30px; padding: 0 var(--px); border-bottom: 1px solid var(--line); background: var(--body); font-size: 12px; font-weight: 600; transition: background-color var(--mo), color var(--mo); }
.pg:hover { background: var(--hov); }
.pg.none { color: var(--mut); font-weight: 500; }
.pg.none .n { color: var(--mut); }
.pg .e { margin-left: auto; font-weight: 400; color: var(--mut); white-space: nowrap; }
.pg .cv { margin-left: auto; }
.pg .e + .cv { margin-left: 0; }
.cv { color: var(--mut); display: flex; flex: none; transition: transform var(--mo); }
.pg[aria-expanded=false] > .cv { transform: rotate(-90deg); }

.tsk { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: 10px; align-items: start; width: 100%; padding: 9px var(--px); }
.it { position: relative; border-bottom: 1px solid var(--line); transition: background-color var(--mo), color var(--mo); }
.it:is(:hover, .o, .act) { --mut: var(--mut2); background: var(--hov); }
/* Hands the item to an agent: under who has it, seen when the row is pointed at or in use */
.hand { position: absolute; top: 32px; right: 8px; width: 24px; height: 22px; display: grid; place-items: center; border-radius: var(--rs); color: var(--mut); opacity: 0; transition: opacity var(--mo), background-color var(--mo), color var(--mo); }
.it:is(:hover, :focus-within, .o, .act) .hand { opacity: 1; }
.hand:hover, .hand[aria-expanded=true] { background: var(--fill); color: var(--fg); }
@media (hover: none) { .hand { opacity: 1; } }
/* Where it went */
.tto { display: flex; align-items: center; gap: 4px; max-width: calc(100% - 76px); margin: -5px 0 9px 36px; font-size: 12px; color: var(--mut); border-radius: var(--rs); transition: color var(--mo); }
.tto:hover { color: var(--fg); }
.ty { width: 12px; height: 12px; margin-top: 3px; border-radius: 3px; border: 1.75px solid var(--c); background: color-mix(in srgb, var(--c) 16%, transparent); }
.tsk b { display: block; font-weight: 550; line-height: 1.4; }
.tsk small { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; margin-top: 2px; font-size: 12px; color: var(--mut); }
.tsk small .k { color: color-mix(in srgb, var(--c) var(--tint), var(--fg)); font-weight: 550; }
.tsk .v { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--mut); white-space: nowrap; }
.tsk .v > .cv { transform: rotate(0); }
.tsk[aria-expanded=true] .v > .cv { transform: rotate(90deg); color: var(--fg); }
.av { width: 22px; height: 22px; display: grid; place-items: center; border-radius: 99px; background: var(--fill); color: var(--mut2); font-size: 10px; font-weight: 600; }
.av.nobody { background: none; border: 1px dashed var(--line2); }
.av.me { background: color-mix(in srgb, var(--ac) 24%, transparent); color: var(--fg); }

/* What a row unfolds */
.det { display: flex; flex-direction: column; gap: 8px; padding: 0 var(--px) 12px 36px; }
.seg { display: flex; gap: 2px; }
.seg i { flex: 1; height: 4px; border-radius: 4px; background: var(--fill); }
.seg i.past { background: color-mix(in srgb, var(--ac) 45%, transparent); }
.seg i.now { background: var(--ac); }
.acts { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.sel { height: 28px; min-width: 150px; max-width: 100%; padding: 0 8px; border: 1px solid var(--line2); border-radius: var(--r); background: var(--bg); font-size: 12px; font-weight: 550; cursor: pointer; }
.sel:disabled { opacity: .6; cursor: progress; }
.ib { display: grid; place-items: center; width: 28px; height: 28px; margin-left: auto; border-radius: var(--rs); color: var(--mut); transition: background-color var(--mo), color var(--mo); }
.ib:hover { background: var(--fill); color: var(--fg); }
.hd .ib { width: 26px; height: 26px; margin: 0 -7px 0 -2px; }
.cc { display: inline-flex; align-items: center; gap: 4px; }
.meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 14px; margin: 2px 0; font-size: 12px; }
.meta dt { color: var(--mut); }
.meta dd { margin: 0; font-weight: 550; }
.b.go { width: 100%; height: 32px; }
.b.go > span:first-child { flex: 1; }
.b.go .cc { color: var(--mut); }

/* An item's page */
.ttl { padding: 12px var(--px) 0; }
.ttl h2 { margin: 0; font-size: 14px; font-weight: 600; line-height: 1.4; }
.ttl small { font-size: 12px; color: var(--mut); }
.ttl .k { color: color-mix(in srgb, var(--c) var(--tint), var(--fg)); font-weight: 550; }
.pad { display: flex; flex-direction: column; gap: 12px; padding: 12px var(--px) 14px; }
.sec { display: flex; align-items: center; gap: 8px; height: 30px; margin: 0; padding: 0 var(--px); background: var(--body); border-block: 1px solid var(--line); font-size: 12px; font-weight: 600; }
.cm { padding: 12px var(--px); border-bottom: 1px solid var(--line); }
.cm header { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.cm header b { font-weight: 600; }
.cm header .mu { margin-left: auto; white-space: nowrap; }
.cm .av { flex: none; }
.rep { font-size: 12px; font-weight: 550; color: var(--mut); border-radius: var(--rs); transition: color var(--mo); }
.rep:hover { color: var(--fg); }
.cma { display: flex; align-items: center; gap: 8px; }
.give { display: grid; place-items: center; width: 24px; height: 22px; border-radius: var(--rs); color: var(--mut); transition: background-color var(--mo), color var(--mo); }
.give:hover, .give[aria-expanded=true] { background: var(--fill); color: var(--fg); }
.cma .tto { min-width: 0; max-width: none; margin: 0; }
/* What someone wrote */
.md { margin: 6px 0; line-height: 1.5; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md p { margin: 6px 0; }
.md :is(h1, h2, h3, h4, h5, h6) { margin: 12px 0 4px; font-size: 13px; font-weight: 620; }
.md :is(ul, ol) { margin: 6px 0; padding-left: 20px; }
.md li { margin: 3px 0; }
.md :is(a, .at) { color: color-mix(in srgb, var(--ac) 82%, var(--fg)); }
.md a { text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.md .at { font-weight: 550; }
.md code { font: 500 12px var(--orca-font-mono, monospace); background: var(--fill); padding: 1px 5px; border-radius: 4px; }
.md pre { margin: 8px 0; padding: 8px 10px; overflow-x: auto; scrollbar-width: thin; background: var(--fill); border-radius: var(--rs); font: 12px/1.5 var(--orca-font-mono, monospace); }
.md pre code { padding: 0; background: none; }
.md blockquote { margin: 8px 0; padding-left: 10px; border-left: 2px solid var(--line2); color: var(--mut2); }
.md hr { border: 0; border-top: 1px solid var(--line2); }
.md .tb { margin: 8px 0; overflow-x: auto; scrollbar-width: thin; }
.md table { border-collapse: collapse; font-size: 12px; }
.md :is(th, td) { padding: 4px 6px; border: 1px solid var(--line2); text-align: left; vertical-align: top; min-width: 64px; }
/* The box to write a comment */
.foot { position: relative; flex: none; padding: 8px var(--px); background: var(--head); border-top: 1px solid var(--line2); }
.box { padding: 7px 9px; border: 1px solid var(--line2); border-radius: var(--r); background: var(--bg); }
.box:focus-within { border-color: var(--foc); }
.box textarea { display: block; width: 100%; max-height: 160px; padding: 0; border: 0; outline: 0; background: none; resize: none; field-sizing: content; caret-color: var(--ac); scrollbar-width: thin; }
.box textarea:read-only { opacity: .6; }
.ba { display: none; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 8px; font-size: 12px; }
.box:is(:focus-within, .on) .ba { display: flex; }
.who { position: absolute; z-index: 9; left: var(--px); right: var(--px); bottom: calc(100% - 2px); max-height: 260px; overflow-y: auto; scrollbar-width: thin; padding: 4px; border: 1px solid var(--line2); border-radius: var(--rl); background: var(--pop); box-shadow: 0 12px 28px -10px rgb(0 0 0 / .5); }
.who button { display: flex; align-items: center; gap: 9px; width: 100%; padding: 5px 8px; border-radius: var(--rs); }
.who button:is(:hover, [aria-selected=true]) { background: var(--fill); }
.who .av { flex: none; }
.who :is(b, small) { display: block; }
.who b { font-weight: 550; }
.who small { font-size: 12px; color: var(--mut); }

.more { display: flex; align-items: center; gap: 6px; width: 100%; height: 32px; padding: 0 var(--px); border-bottom: 1px solid var(--line); font-size: 12px; color: var(--mut); transition: background-color var(--mo), color var(--mo); }
.more:hover { background: var(--hov); color: var(--fg); }
.wait { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 var(--px); border-bottom: 1px solid var(--line); font-size: 12px; color: var(--mut); }

/* The status bar */
.sb { flex: none; display: flex; align-items: center; gap: 12px; height: 28px; padding: 0 10px; background: var(--head); border-top: 1px solid var(--line); font-size: 12px; color: var(--mut); white-space: nowrap; overflow: hidden; }
.sb .ref { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 7px; border-radius: var(--rs); transition: background-color var(--mo), color var(--mo); }
.sb .ref:hover { background: var(--hov); color: var(--fg); }
.sb .ref.busy svg { animation: sp 1s linear infinite; }

/* Menus */
.pop { position: absolute; z-index: 9; top: 38px; left: 6px; width: 264px; max-width: calc(100% - 12px); max-height: calc(100% - 50px); overflow-y: auto; scrollbar-width: thin; padding: 4px; border-radius: var(--rl); background: var(--pop); color: var(--orca-popover-foreground, var(--fg)); border: 1px solid var(--line2); box-shadow: 0 16px 36px -12px rgb(0 0 0 / .5); animation: in .16s cubic-bezier(.22, 1, .36, 1); --hov: color-mix(in srgb, var(--fg) 5%, transparent); }
@keyframes in { from { opacity: 0; translate: 0 -4px; } }
.pop h5 { margin: 0; padding: 6px 8px 4px; font-size: 12px; font-weight: 550; color: var(--mut); }
.pop hr { border: 0; border-top: 1px solid var(--line); margin: 4px; }
.op { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 30px; padding: 4px 8px; border-radius: var(--rs); transition: background-color var(--mo); }
.op:is(:hover, [aria-current=true]) { background: var(--hov); }
.op > span { flex: 1; }
.op svg { color: var(--mut); }
.op small { display: block; font-size: 12px; color: var(--mut); }
.pop .wait { border: 0; height: 30px; padding: 0 8px; }
.pop .ac { max-height: 240px; overflow-y: auto; scrollbar-width: thin; }
.pop:focus { outline: 0; }
.dot { flex: none; width: 8px; height: 8px; border-radius: 9px; background: var(--c); }

.toast { position: absolute; left: 50%; bottom: 40px; translate: -50%; z-index: 10; display: flex; align-items: center; gap: 8px; width: max-content; max-width: calc(100% - 24px); min-height: 36px; padding: 6px 12px; border-radius: var(--rl); background: var(--pop); border: 1px solid var(--line2); box-shadow: 0 12px 28px -10px rgb(0 0 0 / .5); animation: in .16s cubic-bezier(.22, 1, .36, 1); }
/* Over an item's page, it leaves the comment box in view */
.foot ~ .toast { top: 42px; bottom: auto; }
.toast svg { color: var(--bad); }
.toast.good svg { color: var(--good); }

/* Waiting, problems and setting up */
.sp { width: 12px; height: 12px; border-radius: 9px; border: 1.75px solid currentColor; border-right-color: transparent; animation: sp 1s steps(12, end) infinite; flex: none; }
@keyframes sp { to { transform: rotate(360deg); } }
.empty { padding: 14px var(--px); color: var(--mut); line-height: 1.5; }
.empty b { display: block; color: var(--fg); font-weight: 550; margin-bottom: 4px; }
.empty .b { margin-top: 10px; }
.b { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: var(--r); border: 1px solid var(--line2); font-size: 12px; font-weight: 550; white-space: nowrap; transition: background-color var(--mo), color var(--mo); }
.b:hover { background: var(--hov); }
.b.pri { background: var(--fg); color: var(--bg); border-color: var(--fg); }
.b.pri:hover { background: color-mix(in srgb, var(--fg) 85%, var(--bg)); }
.b:disabled { opacity: .5; }
.setup { padding: 16px var(--px) 20px; display: flex; flex-direction: column; gap: 14px; }
.setup h2 { margin: 0; font-size: 15px; font-weight: 620; letter-spacing: -.01em; }
.setup p { margin: 0; color: var(--mut); line-height: 1.5; }
.setup code { font: 500 12px var(--orca-font-mono, monospace); background: var(--fill); padding: 1px 5px; border-radius: 4px; color: var(--fg); }
.fld { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 550; color: var(--mut2); }
.fld input, .fld select { height: 32px; padding: 0 10px; border: 1px solid var(--line2); border-radius: var(--r); background: var(--bg); color: var(--fg); font-size: 13px; font-weight: 400; }
.fld input:focus, .fld select:focus { outline: 0; border-color: var(--foc); }
.fld small { font-weight: 400; color: var(--mut); }
.row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.err { display: flex; gap: 8px; color: var(--bad); line-height: 1.5; }
.err svg { margin-top: 3px; }
.ok { display: flex; align-items: center; gap: 8px; color: var(--mut2); }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`
