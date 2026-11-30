// Builds walkthrough/standalone.html from the three files the app serves at /walkthrough/: one file, styles and script
// inlined, web fonts dropped (system fallbacks), links to the app removed. It makes no network request when opened.
import { readFileSync, writeFileSync } from "node:fs";
const dir = new URL("../public/walkthrough/", import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), "utf8");
const css = read("walkthrough.css").split("/*inline-from-here*/")[1].trim();
const html = read("index.html")
  .replace(/<link rel="icon"[^>]*>\n/, "")
  .replace('<link rel="stylesheet" href="walkthrough.css">', `<style>\n${css}\n</style>`)
  .replace('<script src="walkthrough.js"></script>', `<script>\n${read("walkthrough.js").trim()}\n</script>`)
  .replace(/; the <a href="\/work">sample job<\/a> runs/, "; the FieldProof sample job runs");
if (/(src|href)="(?!#)/.test(html) || /url\(/.test(html)) throw new Error("standalone.html would still reference another file");
writeFileSync(new URL("../walkthrough/standalone.html", import.meta.url), html);
console.log(`walkthrough/standalone.html ${html.length} bytes`);
