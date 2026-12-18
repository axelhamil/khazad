/**
 * The site stylesheets, inlined in every page. Palette of the README hero: stone blue ground and ink
 * line, one lantern amber accent, a light variant. The theme follows the system until the reader picks
 * one (`data-theme` on the root, set by the toggle). System fonts only, so the build needs no network
 * and the pages no font request: a Palatino family for display, the system sans for reading.
 */
const LIGHT = `color-scheme:light;--abyss:#E6EBF5;--ground:#F3F5FA;--raised:#E9EDF6;--code:#ECF0F8;--line:#CBD3E3;--line-soft:#DCE2EE;--ink:#18233D;--ink-strong:#0B1428;--muted:#53627F;--lantern:#B7791F;--link:#8A5A0F;--ember:#A8402C;--glow:rgba(183,121,31,.07);--haze:transparent`;
const DARK = `color-scheme:dark;--abyss:#070C17;--ground:#0A101D;--raised:#111B30;--code:#0D1526;--line:#26365A;--line-soft:#1A2742;--ink:#DCE8FF;--ink-strong:#F4F8FF;--muted:#93A3C2;--lantern:#F2B45A;--link:#F2B45A;--ember:#F08A72;--glow:rgba(242,180,90,.16);--haze:rgba(242,180,90,.075)`;

const TOKENS = `
:root{${LIGHT};--serif:"Iowan Old Style","Palatino Linotype",Palatino,P052,"URW Palladio L","TeX Gyre Pagella","Book Antiqua",Georgia,serif;--sans:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;--mono:ui-monospace,"SF Mono","JetBrains Mono","Cascadia Code","Fira Code",Menlo,Consolas,monospace;--ease-out:cubic-bezier(.23,1,.32,1);--bar:3.75rem;--s1:.25rem;--s2:.5rem;--s3:.75rem;--s4:1rem;--s5:1.5rem;--s6:2rem;--s7:3rem;--s8:4rem;--s9:6rem;--s10:8rem}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${DARK}}:root:not([data-theme=light]) .only-light{display:none}}
@media not (prefers-color-scheme:dark){:root:not([data-theme=dark]) .only-dark{display:none}}
:root[data-theme=dark]{${DARK}}
:root[data-theme=dark] .only-light,:root[data-theme=light] .only-dark{display:none}
`;

const BASE = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-top:calc(var(--bar) + var(--s4))}
body{margin:0;background:var(--ground);color:var(--ink);font:400 1.0625rem/1.7 var(--sans);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
a{color:var(--link);text-underline-offset:.22em;text-decoration-thickness:1px;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);transition:text-decoration-color 200ms var(--ease-out)}
a:hover{text-decoration-color:currentColor}
:focus-visible{outline:2px solid var(--lantern);outline-offset:3px;border-radius:4px}
img,video,svg{max-width:100%}
.skip{position:absolute;left:var(--s4);top:-4rem;z-index:20;padding:var(--s2) var(--s4);background:var(--ink);color:var(--ground);border-radius:8px}
.skip:focus{top:var(--s3)}
.bar{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:var(--s6);height:var(--bar);padding:0 var(--s5);background:color-mix(in srgb,var(--ground) 84%,transparent);-webkit-backdrop-filter:blur(14px) saturate(1.3);backdrop-filter:blur(14px) saturate(1.3);border-bottom:1px solid var(--line-soft)}
.brand{display:inline-flex;align-items:center;gap:.5rem;font:600 1.5rem/1 var(--serif);letter-spacing:.01em;color:var(--ink);text-decoration:none}
.brand::after{content:"";width:.42rem;height:.42rem;border-radius:50%;background:var(--lantern);box-shadow:0 0 .8rem .12rem var(--glow),0 0 .35rem var(--lantern)}
.bar ul{display:flex;gap:var(--s5);margin:0;padding:0;list-style:none}
.bar li a{color:var(--muted);text-decoration:none;font-size:.9375rem;transition:color 200ms var(--ease-out)}
.bar li a:hover,.bar li a[aria-current=page]{color:var(--ink)}
.bar .end{display:flex;align-items:center;gap:var(--s3);margin-left:auto}
.icon-button{display:inline-grid;place-items:center;width:2.25rem;height:2.25rem;padding:0;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--ink);cursor:pointer;text-decoration:none;transition:transform 160ms var(--ease-out),background-color 200ms var(--ease-out),border-color 200ms var(--ease-out)}
.icon-button:hover{background:var(--raised);border-color:var(--muted)}
.icon-button:active{transform:scale(.95)}
.icon-button svg{width:1.05rem;height:1.05rem}
html:not(.js) [data-theme-toggle]{display:none}
.foot{border-top:1px solid var(--line-soft);padding:var(--s7) var(--s5) var(--s8);color:var(--muted);font-size:.9375rem}
.foot .wrap{display:grid;gap:var(--s5);max-width:72rem;margin:0 auto}
.foot ul{display:flex;flex-wrap:wrap;gap:var(--s2) var(--s5);margin:0;padding:0;list-style:none}
.foot a{color:var(--ink);text-decoration:none}
.foot a:hover{color:var(--link)}
.foot p{margin:0;max-width:44rem;text-wrap:pretty}
.foot .name{font:italic 400 1rem/1.6 var(--serif)}
.code{position:relative;margin:var(--s5) 0}
.code pre{margin:0;padding:var(--s4) var(--s5);overflow:auto;background:var(--code);border:1px solid var(--line);border-radius:12px;font:400 .8125rem/1.65 var(--mono);color:var(--ink);tab-size:2}
.code:has(.copy) pre{padding-right:5rem}
.code pre code{font:inherit;background:none;border:0;padding:0}
.copy{position:absolute;top:var(--s2);right:var(--s2);padding:.2rem .6rem;border:1px solid var(--line);border-radius:8px;background:var(--raised);color:var(--muted);font:500 .8125rem/1.5 var(--sans);cursor:pointer;opacity:0;transition:opacity 200ms var(--ease-out),transform 160ms var(--ease-out),color 200ms var(--ease-out)}
.code:hover .copy,.copy:focus-visible,.copy[data-done]{opacity:1}
.copy:hover{color:var(--ink)}
.copy:active{transform:scale(.95)}
.copy[data-done]{color:var(--lantern)}
@media (hover:none){.copy{opacity:1}}
html:not(.js) .copy{display:none}
.term .cmd{color:var(--ink-strong)}
.term .prompt{color:var(--lantern)}
.term .keep{color:var(--lantern);font-weight:600}
.term .reject{color:var(--ember);font-weight:600}
.term .note{color:var(--muted)}
.video{margin:var(--s5) 0;overflow:hidden;background:var(--abyss);border:1px solid var(--line);border-radius:14px}
.video video{display:block;width:100%;height:auto;background:var(--abyss)}
.video video:not([width]){aspect-ratio:auto 16/9}
@media (max-width:40rem){.bar{gap:var(--s4);padding:0 var(--s4)}.bar ul{gap:var(--s4)}.bar li:nth-child(n+3){display:none}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition-duration:1ms!important;animation-duration:1ms!important}}
`;

const DOCS = `
.shell{display:grid;grid-template-columns:16rem minmax(0,1fr);max-width:90rem;margin:0 auto}
.side{position:sticky;top:var(--bar);align-self:start;max-height:calc(100dvh - var(--bar));overflow:auto;padding:var(--s6) var(--s5) var(--s8);font-size:.9375rem;scrollbar-width:thin}
.menu>summary{display:none}
.menu::details-content{content-visibility:visible;display:block}
.group{margin:0 0 var(--s5)}
.group h2{margin:0 0 var(--s2);font:italic 400 1rem/1.4 var(--serif);color:var(--muted)}
.group ul{margin:0;padding:0;list-style:none}
.group a{display:block;padding:.3rem .75rem;margin-left:-.75rem;border-radius:8px;color:var(--ink);text-decoration:none;overflow-wrap:anywhere;line-height:1.45;transition:background-color 200ms var(--ease-out),color 200ms var(--ease-out)}
.group a:hover{background:var(--raised)}
.group a[aria-current=page]{background:var(--raised);color:var(--link);font-weight:600;box-shadow:inset 0 0 0 1px var(--line)}
.group details>summary{padding:.3rem 0;color:var(--muted);cursor:pointer}
.group details a{font:.8125rem/1.5 var(--mono);overflow-wrap:normal}
.prose{min-width:0;max-width:54rem;padding:var(--s7) var(--s7) var(--s9);overflow-wrap:break-word}
.toc{display:none}
@media (min-width:80rem){.shell{grid-template-columns:16rem minmax(0,1fr) 14rem}.toc{display:block;position:sticky;top:var(--bar);align-self:start;max-height:calc(100dvh - var(--bar));overflow:auto;padding:var(--s7) var(--s5) var(--s5) 0;font-size:.875rem}}
.toc p{margin:0 0 var(--s2);font:italic 400 1rem/1.4 var(--serif);color:var(--muted)}
.toc ul{margin:0;padding:0;list-style:none}
.toc a{display:block;padding:.25rem 0;color:var(--muted);text-decoration:none;line-height:1.45}
.toc a:hover{color:var(--ink)}
.prose>:first-child{margin-top:0}
.prose h1,.prose h2,.prose h3{font-family:var(--serif);font-weight:600;color:var(--ink-strong);text-wrap:balance}
.prose h1{font-size:clamp(2.125rem,1.6rem + 1.6vw,2.75rem);line-height:1.12;letter-spacing:-.012em;margin:0 0 var(--s5)}
.prose h2{font-size:1.625rem;line-height:1.25;margin:var(--s8) 0 var(--s4);padding-top:var(--s6);border-top:1px solid var(--line-soft)}
.prose h3{font-size:1.25rem;line-height:1.3;margin:var(--s6) 0 var(--s3)}
.prose h4{font-size:1rem;margin:var(--s5) 0 var(--s2)}
.prose :is(h1,h2,h3,h4) a{color:inherit;text-decoration:none}
.prose :is(p,ul,ol){margin:0 0 var(--s4)}
.prose p,.prose li{max-width:70ch;text-wrap:pretty}
.prose li+li{margin-top:var(--s2)}
.prose li>ul,.prose li>ol{margin:var(--s2) 0 0}
.prose strong{font-weight:600;color:var(--ink-strong)}
.prose :not(pre)>code{font:.86em/1 var(--mono);padding:.14em .4em;background:var(--code);border:1px solid var(--line-soft);border-radius:6px;overflow-wrap:anywhere}
.prose a code{color:var(--link)}
.prose sub{display:block;margin-top:calc(var(--s3) * -1);font-size:.875rem;line-height:1.55;color:var(--muted)}
.prose hr{border:0;border-top:1px solid var(--line-soft);margin:var(--s7) 0}
.prose img{height:auto}
.scroll{overflow-x:auto;margin:var(--s5) 0;border:1px solid var(--line);border-radius:12px}
.scroll table{width:100%;border-collapse:collapse;font-size:.9375rem;line-height:1.55}
.scroll th{background:var(--raised);color:var(--muted);font-weight:600;text-align:left;white-space:nowrap}
.scroll th,.scroll td{padding:.6rem .9rem;border-bottom:1px solid var(--line-soft);vertical-align:top;text-align:left}
.scroll tr:last-child td{border-bottom:0}
.scroll td code{white-space:nowrap}
blockquote{margin:var(--s5) 0;padding:var(--s3) var(--s5);color:var(--muted);border:1px solid var(--line-soft);border-radius:12px}
blockquote.callout{color:var(--ink);background:color-mix(in srgb,var(--lantern) 7%,var(--ground));border-color:color-mix(in srgb,var(--lantern) 38%,var(--line))}
blockquote.callout::before{content:attr(data-kind);display:block;margin-top:var(--s2);font:italic 600 1rem/1.4 var(--serif);text-transform:capitalize;color:var(--link)}
blockquote.callout:is([data-kind=warning],[data-kind=caution]){background:color-mix(in srgb,var(--ember) 7%,var(--ground));border-color:color-mix(in srgb,var(--ember) 38%,var(--line))}
blockquote.callout:is([data-kind=warning],[data-kind=caution])::before{color:var(--ember)}
blockquote>:last-child{margin-bottom:var(--s2)}
.prose details{margin:var(--s5) 0;padding:0 var(--s5);border:1px solid var(--line);border-radius:12px}
.prose details>summary{margin:0 calc(var(--s5) * -1);padding:var(--s3) var(--s5);cursor:pointer;font-weight:600;color:var(--ink-strong);list-style-position:inside}
.prose details[open]>summary{border-bottom:1px solid var(--line-soft);margin-bottom:var(--s4)}
.prose details>:last-child{margin-bottom:var(--s4)}
@media (max-width:60rem){
.shell{display:block}
.side{position:static;max-height:none;overflow:visible;padding:var(--s4) var(--s4) 0}
.menu{border:1px solid var(--line);border-radius:12px;background:var(--raised)}
.menu>summary{display:flex;align-items:center;justify-content:space-between;padding:var(--s3) var(--s4);cursor:pointer;font-weight:600;list-style:none}
.menu>summary::-webkit-details-marker{display:none}
.menu>summary::after{content:"";width:.5rem;height:.5rem;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(45deg) translateY(-.15rem);transition:transform 200ms var(--ease-out)}
.menu[open]>summary::after{transform:rotate(225deg) translateY(-.1rem)}
.menu:not([open])::details-content{content-visibility:hidden;display:none}
.menu[open]{padding-bottom:var(--s3)}
.menu .group{padding:0 var(--s4)}
.prose{padding:var(--s6) var(--s4) var(--s8)}
.prose h2{font-size:1.4375rem;margin-top:var(--s7)}
}
@media (min-width:40rem) and (max-width:60rem){.side{padding-inline:var(--s6)}.prose{padding-inline:var(--s6)}}
`;

const HOME = `
.home{overflow-x:clip}
.home :not(pre)>code{font:.86em/1 var(--mono);padding:.14em .4em;background:var(--code);border:1px solid var(--line-soft);border-radius:6px;white-space:nowrap}
.hero{position:relative;isolation:isolate;padding:var(--s6) var(--s5) var(--s8);text-align:center}
.hero::before{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(40rem 20rem at 50% 14rem,var(--haze),transparent 72%)}
.motto{margin:0 0 var(--s3);font:italic 400 clamp(1.0625rem,.95rem + .45vw,1.375rem)/1.4 var(--serif);letter-spacing:.05em;color:var(--link)}
.art{display:block;width:min(100%,52rem);height:auto;margin:0 auto}
.hero h1{max-width:16em;margin:var(--s5) auto var(--s4);font:600 clamp(2.25rem,1.2rem + 3.2vw,3.75rem)/1.06 var(--serif);letter-spacing:-.018em;color:var(--ink-strong);text-wrap:balance}
.lede{max-width:40rem;margin:0 auto var(--s5);font-size:clamp(1.0625rem,1rem + .3vw,1.25rem);line-height:1.6;color:var(--muted);text-wrap:pretty}
.install{display:inline-flex;align-items:center;gap:var(--s4);max-width:100%;padding:var(--s2) var(--s2) var(--s2) var(--s5);background:var(--code);border:1px solid var(--line);border-radius:14px;box-shadow:0 0 0 6px color-mix(in srgb,var(--lantern) 7%,transparent),0 18px 40px -24px var(--glow)}
.home .install code{overflow:auto;font:500 1.0625rem/1.5 var(--mono);color:var(--ink-strong);white-space:nowrap;background:none;border:0;padding:0}
.install .prompt{color:var(--lantern)}
.install .copy{position:static;opacity:1;padding:.45rem 1rem;border-color:transparent;background:var(--lantern);color:#0A101D;font-size:.9375rem;font-weight:600}
.install .copy:hover{color:#0A101D;filter:brightness(1.07)}
.install .copy[data-done]{color:#0A101D}
.req{margin:var(--s3) 0 0;font-size:.875rem;color:var(--muted)}
.links{display:flex;flex-wrap:wrap;justify-content:center;gap:var(--s2) var(--s5);margin:var(--s5) 0 0;padding:0;list-style:none}
.links a{color:var(--ink);font-weight:500}
.proof{padding:0 var(--s5) var(--s9)}
.ledger,.grid{display:grid;gap:1px;margin:0;padding:0;list-style:none;background:var(--line-soft);border:1px solid var(--line-soft);border-radius:16px;overflow:hidden}
.ledger{grid-template-columns:repeat(4,minmax(0,1fr));max-width:72rem;margin:0 auto}
.ledger a,.grid a{display:flex;flex-direction:column;gap:var(--s2);height:100%;padding:var(--s6) var(--s5);background:var(--ground);color:var(--muted);text-decoration:none;transition:background-color 200ms var(--ease-out)}
.ledger a:hover,.grid a:hover{background:var(--raised)}
.figure{font:600 clamp(2.25rem,1.85rem + 1.1vw,3rem)/1 var(--serif);font-variant-numeric:lining-nums tabular-nums;letter-spacing:-.01em;color:var(--ink-strong);white-space:nowrap}
.figure .to{margin:0 .14em;font-weight:400;color:var(--lantern)}
.ledger .what{font-size:.9375rem;line-height:1.5;text-wrap:pretty}
.ledger .src{margin-top:auto;padding-top:var(--s2);font-size:.8125rem;color:var(--link)}
.demo{max-width:72rem;margin:0 auto;padding:0 var(--s5) var(--s9)}
.demo-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:var(--s2) var(--s6);margin-bottom:var(--s4)}
.demo-head p{margin:0;max-width:36rem;color:var(--muted);text-wrap:pretty}
.demo .video{margin:0;box-shadow:0 40px 80px -48px var(--glow)}
.section{display:grid;grid-template-columns:minmax(0,21rem) minmax(0,1fr);gap:var(--s6) var(--s9);max-width:72rem;margin:0 auto;padding:var(--s9) var(--s5);border-top:1px solid var(--line-soft)}
.section>header{position:sticky;top:calc(var(--bar) + var(--s6));align-self:start}
.home h2{margin:0 0 var(--s4);font:600 clamp(1.75rem,1.35rem + 1.3vw,2.5rem)/1.12 var(--serif);letter-spacing:-.012em;color:var(--ink-strong);text-wrap:balance}
.section header p{margin:0 0 var(--s4);color:var(--muted);text-wrap:pretty}
.home h3{margin:0 0 var(--s2);font:600 1.1875rem/1.3 var(--serif);color:var(--ink-strong);text-wrap:balance}
.shot{margin:0 0 var(--s6)}
.shot:last-child{margin-bottom:0}
.shot figcaption{margin:0 0 var(--s2);font-size:.9375rem;color:var(--muted)}
.shot .code{margin:0}
.steps{display:grid;gap:var(--s6);margin:0;padding:0;list-style:none;counter-reset:step}
.steps li{position:relative;padding-left:4rem;counter-increment:step}
.steps li::before{content:counter(step);position:absolute;left:0;top:-.2rem;font:600 2.5rem/1 var(--serif);color:var(--lantern)}
.steps p{margin:0;color:var(--muted);text-wrap:pretty}
.grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.grid a{padding:var(--s5)}
.grid h3{margin:0}
.grid p{margin:0;font-size:.9375rem;line-height:1.55;text-wrap:pretty}
.home .grid code{margin-top:auto;padding:var(--s2) 0 0;font:.8125rem/1.5 var(--mono);color:var(--link);background:none;border:0;white-space:normal}
.rows{margin:0;padding:0;list-style:none;border-top:1px solid var(--line-soft)}
.rows li{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:var(--s1) var(--s5);padding:var(--s4) 0;border-bottom:1px solid var(--line-soft)}
.rows .name{font:600 1.375rem/1.25 var(--serif);color:var(--ink-strong)}
.rows .note{color:var(--muted);font-size:.9375rem}
.rows li>code{font-size:.875rem}
.facts li{display:block;padding:var(--s5) 0}
.facts p{margin:0;color:var(--muted);text-wrap:pretty}
.after{margin:var(--s4) 0 0;color:var(--muted);font-size:.9375rem;text-wrap:pretty}
.tagline{max-width:72rem;margin:0 auto;padding:var(--s10) var(--s5);text-align:center;border-top:1px solid var(--line-soft)}
.tagline .big{margin:0 auto var(--s5);font:600 clamp(2.5rem,1.3rem + 4.2vw,5rem)/1.02 var(--serif);letter-spacing:-.02em;color:var(--ink-strong);text-wrap:balance}
.tagline p:last-child{max-width:36rem;margin:0 auto;color:var(--muted);text-wrap:pretty}
.faq{border-top:1px solid var(--line-soft)}
.faq details{border-bottom:1px solid var(--line-soft)}
.faq summary{display:flex;align-items:center;justify-content:space-between;gap:var(--s4);padding:var(--s4) 0;cursor:pointer;list-style:none;font:600 1.125rem/1.4 var(--serif);color:var(--ink-strong)}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"";flex:none;width:.55rem;height:.55rem;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:translateY(-.15rem) rotate(45deg);transition:transform 200ms var(--ease-out)}
.faq details[open] summary::after{transform:translateY(.1rem) rotate(225deg)}
.faq summary:hover{color:var(--link)}
.faq details p{max-width:42rem;margin:0 0 var(--s5);color:var(--muted);text-wrap:pretty}
.cta{position:relative;isolation:isolate;max-width:72rem;margin:0 auto;padding:var(--s10) var(--s5);text-align:center;border-top:1px solid var(--line-soft)}
.cta::before{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(36rem 16rem at 50% 60%,var(--haze),transparent 70%)}
.cta h2{margin-bottom:var(--s6)}
.lost{border-top:0}
.lost h1{margin:0 0 var(--s4);font:600 clamp(2.25rem,1.6rem + 2vw,3.25rem)/1.1 var(--serif);color:var(--ink-strong)}
.lost p{color:var(--muted)}
@media (max-width:60rem){
.ledger{grid-template-columns:repeat(2,minmax(0,1fr))}
.section{grid-template-columns:minmax(0,1fr);padding:var(--s8) var(--s4)}
.section>header{position:static}
.hero{padding:var(--s6) var(--s4) var(--s7)}
.proof,.demo{padding-inline:var(--s4)}
.tagline,.cta{padding:var(--s9) var(--s4)}
}
@media (max-width:40rem){
.hero h1 br{display:none}
.art{width:150%;max-width:none;margin-left:-25%}
.ledger,.grid{grid-template-columns:minmax(0,1fr)}
.ledger a{padding:var(--s5) var(--s4)}
.install{padding-left:var(--s4);gap:var(--s3)}
.install code{font-size:.9375rem}
.steps li{padding-left:3rem}
.steps li::before{font-size:2rem}
}
`;

/** Every page: tokens, base, the bar, the footer, code blocks, videos. */
export const STYLE = `${TOKENS}${BASE}`;

/** The documentation pages: sidebar, table of contents and the prose of the markdown. */
export const DOCS_STYLE = DOCS;

/** The home and not found pages: hero, proof ledger, sections, questions, closing call. */
export const HOME_STYLE = HOME;
