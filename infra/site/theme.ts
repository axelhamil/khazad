/**
 * The site stylesheet, inlined in every page. Palette of the README hero: stone blue ground and ink
 * line, one lantern amber accent (light variant for a light scheme). System fonts only, so the
 * build needs no network and the pages no font request.
 */
export const STYLE = `
:root{color-scheme:light dark;--ground:#F3F5FA;--raised:#E8ECF5;--line:#CBD3E3;--ink:#18233D;--muted:#566685;--lantern:#B7791F;--lantern-text:#8A5A0F;--serif:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif;--sans:system-ui,-apple-system,"Segoe UI",sans-serif;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--ground:#0A101D;--raised:#111B30;--line:#26365A;--ink:#DCE8FF;--muted:#93A3C2;--lantern:#F2B45A;--lantern-text:#F2B45A}}
*{box-sizing:border-box}
html{scroll-padding-top:1rem}
body{margin:0;background:var(--ground);color:var(--ink);font:1.0625rem/1.65 var(--sans);display:grid;grid-template-columns:19rem minmax(0,1fr)}
a{color:var(--lantern-text);text-underline-offset:.2em;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:2px solid var(--lantern);outline-offset:3px;border-radius:2px}
.side{position:sticky;top:0;align-self:start;height:100vh;overflow:auto;padding:2rem 1.5rem 2rem 2rem;border-right:1px solid var(--line);font-size:.95rem}
.brand{font:600 1.7rem/1 var(--serif);letter-spacing:.01em;color:var(--ink);text-decoration:none;display:inline-block;margin-bottom:1.75rem}
.brand::after{content:"";display:inline-block;width:.45rem;height:.45rem;margin-left:.3rem;border-radius:50%;background:var(--lantern);box-shadow:0 0 .9rem .15rem var(--lantern)}
.menu summary{display:none}
.menu::details-content{content-visibility:visible;display:block}
.group{margin:0 0 1.5rem}
.group h2{margin:0 0 .4rem;font:italic 400 1rem var(--serif);color:var(--muted)}
.group ul{list-style:none;margin:0;padding:0 0 0 .9rem;border-left:1px solid var(--line)}
.group a{position:relative;display:block;padding:.2rem 0;color:var(--ink);text-decoration:none;overflow-wrap:anywhere}
.group a:hover{color:var(--lantern-text)}
.group a[aria-current=page]{color:var(--lantern-text);font-weight:600}
.group a[aria-current=page]::before{content:"";position:absolute;left:-1.2rem;top:50%;width:.55rem;height:.55rem;margin-top:-.275rem;border-radius:50%;background:var(--lantern);box-shadow:0 0 .8rem .1rem var(--lantern)}
.group details summary{cursor:pointer;padding:.2rem 0}
.group details a{font-family:var(--mono);font-size:.85rem}
main{padding:3rem 2.5rem 6rem;max-width:52rem;min-width:0}
h1,h2,h3{font-family:var(--serif);line-height:1.2;font-weight:600}
h1{font-size:2.5rem;margin:0 0 1rem;letter-spacing:-.01em}
main h2{font-size:1.5rem;margin:2.75rem 0 .75rem;padding-top:1.25rem;border-top:1px solid var(--line)}
h3{font-size:1.2rem;margin:2rem 0 .5rem}
h1 a,h2 a,h3 a,h4 a{color:inherit;text-decoration:none}
p,li{max-width:70ch}
code{font:.88em var(--mono);background:var(--raised);padding:.1em .35em;border-radius:4px}
pre{background:var(--raised);border:1px solid var(--line);border-radius:6px;padding:1rem 1.15rem;overflow:auto;line-height:1.5}
pre code{background:none;padding:0;font-size:.85rem}
.scroll{overflow-x:auto}
table{border-collapse:collapse;font-size:.95rem}
th,td{border-bottom:1px solid var(--line);padding:.45rem .8rem .45rem 0;text-align:left;vertical-align:top}
img{max-width:100%;height:auto}
blockquote{margin:1.25rem 0;padding:.1rem 1rem;border-left:3px solid var(--line);color:var(--muted)}
blockquote.callout{border-left-color:var(--lantern);background:var(--raised);color:var(--ink)}
blockquote.callout::before{content:attr(data-kind);display:block;margin-top:.6rem;font-weight:600;text-transform:capitalize;color:var(--lantern-text)}
hr{border:0;border-top:1px solid var(--line)}
@media (max-width:60rem){
body{display:block}
.side{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line);padding:1.25rem 1.25rem .5rem}
.brand{margin-bottom:.75rem}
.menu summary{display:block;cursor:pointer;padding:.4rem 0;margin-bottom:.5rem}
.menu:not([open])::details-content{content-visibility:hidden;display:none}
main{padding:2rem 1.25rem 4rem}
h1{font-size:2rem}
}
`;
