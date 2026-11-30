// Builds walkthrough/standalone.html from the three files the app serves at /walkthrough/: one file, styles and script
// inlined, web fonts dropped (system fallbacks), links to the app removed. It makes no network request when opened.
import { readFileSync, writeFileSync } from "node:fs";
const dir = new URL("../public/walkthrough/", import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), "utf8");
// The standalone file cannot load the web fonts, so it names system faces on purpose instead of falling through a
// stack that starts with fonts it does not have: a condensed heading face where the system has one, a legible sans for text.
const STANDALONE_FONTS = '--cond:"Arial Narrow","Avenir Next Condensed","Roboto Condensed","Helvetica Neue",Arial,sans-serif;--text:system-ui,-apple-system,"Segoe UI",Roboto,Verdana,sans-serif}';
const css = read("walkthrough.css").split("/*inline-from-here*/")[1].trim().replace(/--cond:[^}]*\}/, STANDALONE_FONTS);
if (!css.includes(STANDALONE_FONTS)) throw new Error("the font tokens were not replaced");
const html = read("index.html")
  .replace(/<link rel="icon"[^>]*>\n/, "")
  .replace('<link rel="stylesheet" href="walkthrough.css">', `<style>\n${css}\n</style>`)
  .replace('<script src="walkthrough.js"></script>', `<script>\n${read("walkthrough.js").trim()}\n</script>`)
  .replace(/; the <a href="\/work">sample job<\/a> runs/, "; the FieldProof sample job runs");
if (/(src|href)="(?!#)/.test(html) || /url\(/.test(html) || /Barlow|Atkinson/.test(html)) throw new Error("standalone.html would still reference another file");
writeFileSync(new URL("../walkthrough/standalone.html", import.meta.url), html);
console.log(`walkthrough/standalone.html ${html.length} bytes`);
