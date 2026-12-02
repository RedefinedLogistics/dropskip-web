#!/usr/bin/env node
"use strict";

/**
 * Copies every blog post's old Blocks `content` into the CKEditor `body` field
 * as HTML, so `body` holds the whole article and is the one place to edit it.
 *
 * Safe by design:
 *  - Dry run unless --apply is given: prints what it would do, writes nothing.
 *  - `content` is never modified or removed; only `body` is written.
 *  - A post whose `body` already contains the `content` text is skipped.
 *  - A post whose `body` holds something else (e.g. a video added below the
 *    old text) gets the converted text first and its existing `body` after
 *    it, exactly as the website showed the two fields. Nothing is dropped.
 *  - --overwrite regenerates `body` from `content` alone, discarding what is
 *    in `body`; only for re-running after fixing the converter.
 *  - Draft and published rows of a post are converted separately, each from
 *    its own `content`, and written directly. Nothing is published, and a
 *    draft with unpublished edits stays an unpublished draft.
 *  - With SQLite, --apply first copies the database file next to itself as
 *    <file>.before-blog-html-<timestamp>. For Postgres/MySQL, take a backup
 *    (pg_dump / mysqldump) before running with --apply.
 *
 * Usage, from the cms/ folder (stop `strapi develop` first when using SQLite):
 *   node scripts/migrate-blog-content-to-html.js                    dry run
 *   node scripts/migrate-blog-content-to-html.js --preview <dir>    + HTML files
 *   node scripts/migrate-blog-content-to-html.js --apply            write `body`
 *   node scripts/migrate-blog-content-to-html.js --apply --overwrite
 *
 * The conversion mirrors how the website rendered Blocks, so a migrated post
 * looks the same: a short paragraph that is entirely bold was shown as a
 * section heading, and becomes a real <h2> here.
 */

const fs = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const OVERWRITE = args.includes("--overwrite");
const previewIndex = args.indexOf("--preview");
const PREVIEW_DIR = previewIndex >= 0 ? args[previewIndex + 1] : null;

/* ----------------------------------------------------- Blocks -> HTML ---- */

const PSEUDO_HEADING_MAX = 120;

const escapeText = (value = "") =>
  String(value).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

const escapeAttr = (value = "") =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

/** One inline text node, with its marks nested outermost-first. */
function textToHtml(node) {
  let html = escapeText(node.text ?? "");
  if (!html) return "";
  if (node.code) html = `<code>${html}</code>`;
  if (node.strikethrough) html = `<s>${html}</s>`;
  if (node.underline) html = `<u>${html}</u>`;
  if (node.italic) html = `<i>${html}</i>`;
  if (node.bold) html = `<strong>${html}</strong>`;
  return html;
}

function inlineToHtml(children = []) {
  return children
    .map((child) => {
      if (child.type === "link") {
        return `<a href="${escapeAttr(child.url ?? "")}">${inlineToHtml(child.children)}</a>`;
      }
      if (child.type === "list") return listToHtml(child);
      return textToHtml(child);
    })
    .join("");
}

/** Same rule the website applied: short and entirely bold reads as a heading. */
function pseudoHeadingText(children = []) {
  const nodes = children.filter((child) => child.type === "link" || (child.text ?? "") !== "");
  if (!nodes.length || !nodes.every((child) => child.type === "text" && child.bold)) return null;
  const text = nodes.map((child) => child.text).join("");
  if (text.length > PSEUDO_HEADING_MAX) return null;
  return text.replace(/\s*:\s*$/, "");
}

function listToHtml(block) {
  const tag = block.format === "ordered" ? "ol" : "ul";
  // Blocks stores a nested list as a sibling of the item it belongs under;
  // in HTML it has to sit inside that item's <li>.
  const items = [];
  for (const item of block.children ?? []) {
    if (item.type === "list") {
      if (items.length) items[items.length - 1] += listToHtml(item);
      else items.push(listToHtml(item));
    } else {
      items.push(inlineToHtml(item.children));
    }
  }
  return `<${tag}>${items.map((inner) => `<li>${inner}</li>`).join("")}</${tag}>`;
}

function imageToHtml(block) {
  const image = block.image ?? {};
  if (!image.url) return "";
  const size =
    image.width && image.height ? ` width="${image.width}" height="${image.height}"` : "";
  const caption = image.caption ? `<figcaption>${escapeText(image.caption)}</figcaption>` : "";
  return (
    `<figure class="image"><img src="${escapeAttr(image.url)}" ` +
    `alt="${escapeAttr(image.alternativeText ?? "")}"${size}>${caption}</figure>`
  );
}

/** Returns { html, counts }, counts being how many of each output element. */
function blocksToHtml(blocks) {
  const counts = {};
  const count = (key) => (counts[key] = (counts[key] ?? 0) + 1);
  if (!Array.isArray(blocks)) return { html: "", counts };

  const parts = blocks.map((block) => {
    switch (block.type) {
      case "paragraph": {
        const heading = pseudoHeadingText(block.children);
        if (heading) {
          count("h2 (from bold paragraph)");
          return `<h2>${escapeText(heading)}</h2>`;
        }
        const inner = inlineToHtml(block.children);
        if (!inner.trim()) {
          count("empty paragraph (dropped)");
          return "";
        }
        count("p");
        return `<p>${inner}</p>`;
      }
      case "heading": {
        const tag = block.level >= 3 ? "h3" : "h2";
        count(tag);
        return `<${tag}>${inlineToHtml(block.children)}</${tag}>`;
      }
      case "list":
        count(block.format === "ordered" ? "ol" : "ul");
        return listToHtml(block);
      case "quote":
        count("blockquote");
        return `<blockquote><p>${inlineToHtml(block.children)}</p></blockquote>`;
      case "code":
        count("pre");
        return `<pre><code>${escapeText(
          (block.children ?? []).map((child) => child.text ?? "").join(""),
        )}</code></pre>`;
      case "image": {
        const html = imageToHtml(block);
        count(html ? "image" : "image without url (dropped)");
        return html;
      }
      default:
        count(`unknown "${block.type}" (dropped)`);
        return "";
    }
  });

  return { html: parts.filter(Boolean).join("\n"), counts };
}

/**
 * True when `body` already contains the text of the first few paragraphs of
 * `content`, i.e. the post was converted (or the text copied across) before.
 * The same test the website uses (bodyRepeatsContent in src/lib/strapi.js).
 */
function bodyIncludesContent(bodyHtml, blocks) {
  const normalise = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
  const decode = (text) =>
    text
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  const bodyText = normalise(decode(bodyHtml.replace(/<[^>]*>/g, " ")));
  const paragraphs = blocks
    // Bold one-liners become <h2> without their trailing colon, so only real
    // paragraphs are compared.
    .filter((block) => block.type === "paragraph" && !pseudoHeadingText(block.children))
    .map((block) => normalise((block.children ?? []).map((child) => child.text ?? "").join("")))
    .filter(Boolean)
    .slice(0, 3);
  return paragraphs.length > 0 && paragraphs.every((text) => bodyText.includes(text));
}

/* ------------------------------------------------------------- runner ---- */

function parseContent(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim()) {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return null;
}

function backupSqlite(app) {
  const client = app.config.get("database.connection.client");
  if (client !== "sqlite" && client !== "better-sqlite3") {
    console.log(`Database client is "${client}": take your own backup before --apply.`);
    return;
  }
  const file = app.config.get("database.connection.connection.filename");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = `${file}.before-blog-html-${stamp}`;
  fs.copyFileSync(file, target);
  console.log(`SQLite backup: ${target}`);
}

async function main() {
  const { createStrapi, compileStrapi } = require("@strapi/strapi");
  const app = await createStrapi(await compileStrapi()).load();
  app.log.level = "error";

  try {
    const rows = await app.db.query("api::blog.blog").findMany({
      select: ["id", "documentId", "slug", "title", "publishedAt", "content", "body"],
      orderBy: [{ documentId: "asc" }, { publishedAt: "asc" }],
    });

    console.log(
      `${APPLY ? "APPLY" : "DRY RUN"}: ${rows.length} blog rows ` +
        `(${new Set(rows.map((r) => r.documentId)).size} posts, draft + published rows).\n`,
    );

    if (APPLY) backupSqlite(app);
    if (PREVIEW_DIR) fs.mkdirSync(PREVIEW_DIR, { recursive: true });

    const summary = { converted: 0, merged: 0, skippedHasBody: 0, skippedNoContent: 0 };

    for (const row of rows) {
      const label = `#${row.id} ${row.publishedAt ? "published" : "draft    "} ${row.slug}`;

      const blocks = parseContent(row.content);
      if (!blocks || !blocks.length) {
        summary.skippedNoContent += 1;
        console.log(`skip  ${label}  (no Blocks content)`);
        continue;
      }

      const existing = row.body && String(row.body).trim() ? String(row.body).trim() : "";
      if (existing && !OVERWRITE && bodyIncludesContent(existing, blocks)) {
        summary.skippedHasBody += 1;
        console.log(`skip  ${label}  (body already contains the content)`);
        continue;
      }

      const converted = blocksToHtml(blocks);
      // A body that holds only additions (e.g. a video added after the text in
      // `content`) is kept, after the converted text: the article reads as it
      // did on the site, where `content` was shown first and `body` below it.
      const html = existing && !OVERWRITE ? `${converted.html}\n${existing}` : converted.html;
      const detail = Object.entries(converted.counts)
        .map(([key, n]) => `${n} ${key}`)
        .join(", ");
      const merged = existing && !OVERWRITE ? `, kept existing body (${existing.length} chars) after it` : "";
      if (merged) summary.merged += 1;
      console.log(
        `${APPLY ? "write" : "would"} ${label}  ${blocks.length} blocks -> ${converted.html.length} chars HTML${merged}  [${detail}]`,
      );

      if (PREVIEW_DIR) {
        const name = `${row.slug}.${row.publishedAt ? "published" : "draft"}.html`;
        fs.writeFileSync(path.join(PREVIEW_DIR, name), `${html}\n`);
      }

      if (APPLY) {
        await app.db.query("api::blog.blog").update({ where: { id: row.id }, data: { body: html } });
      }
      summary.converted += 1;
    }

    console.log(
      `\n${APPLY ? "Converted" : "Would convert"}: ${summary.converted} ` +
        `(of which merged with an existing body: ${summary.merged}), ` +
        `skipped (body already contains the content): ${summary.skippedHasBody}, ` +
        `skipped (no content): ${summary.skippedNoContent}.`,
    );
    if (!APPLY) console.log("Nothing was written. Re-run with --apply to save.");
  } finally {
    await app.destroy();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { blocksToHtml, bodyIncludesContent };
