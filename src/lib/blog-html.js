/**
 * Turns a blog post's CKEditor HTML (the Strapi `body` field) into safe,
 * site-styled HTML for the post page. Server-only: runs DOMPurify on jsdom.
 *
 * Beyond sanitising, it reshapes a few things so src/styles/blog.css can
 * style them consistently:
 *
 *  - Videos: only YouTube and Vimeo. Every iframe (and any leftover <oembed>)
 *    is re-created from the video ID parsed out of its URL, so nothing but a
 *    known player URL can ever be embedded. Output:
 *      <figure class="post-embed"><div class="post-embed-frame"><iframe>
 *  - Tables: wrapped so wide tables scroll sideways instead of breaking the
 *    page on phones:
 *      <figure class="post-table"><div class="post-table-scroll"><table>
 *  - Images: Strapi upload URLs are pointed at this site's /cms-media proxy
 *    (as featured images already are), lazy-loaded, and keep their width and
 *    height attributes so the page does not jump while they load.
 *  - Inline styles are dropped, except an image's resize width.
 *  - External links open in a new tab with rel="noreferrer", as before.
 */

import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import { asset } from "./asset";

const { window } = new JSDOM("");
const DOMPurify = createDOMPurify(window);

/* ------------------------------------------------------------- videos ---- */

const YOUTUBE_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d+$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const YOUTUBE_NOCOOKIE_HOSTS = new Set(["youtube-nocookie.com", "www.youtube-nocookie.com"]);

/** "90", "1m30s", "1h2m3s" -> seconds, or null. */
function parseStart(value) {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!match || !match[0]) return null;
  const [, h = 0, m = 0, s = 0] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/**
 * The embeddable player URL for a YouTube or Vimeo link in any of its usual
 * forms (watch page, short link, Shorts, existing embed URL), or null when the
 * link is not a supported video. The result is rebuilt from the parsed ID, so
 * no other part of the original URL is carried over.
 */
export function toEmbedUrl(raw) {
  let url;
  try {
    url = new URL(String(raw ?? "").trim(), "https://invalid.invalid");
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  let youtubeId = null;
  let nocookie = false;
  if (YOUTUBE_HOSTS.has(host)) {
    if (parts[0] === "watch") youtubeId = url.searchParams.get("v");
    else if (["embed", "shorts", "live", "v"].includes(parts[0])) youtubeId = parts[1];
  } else if (YOUTUBE_NOCOOKIE_HOSTS.has(host) && parts[0] === "embed") {
    youtubeId = parts[1];
    nocookie = true;
  } else if (host === "youtu.be") {
    youtubeId = parts[0];
  }

  if (youtubeId) {
    if (!YOUTUBE_ID.test(youtubeId)) return null;
    const embed = new URL(
      `https://www.${nocookie ? "youtube-nocookie" : "youtube"}.com/embed/${youtubeId}`,
    );
    const start = parseStart(url.searchParams.get("start") ?? url.searchParams.get("t"));
    if (start) embed.searchParams.set("start", String(start));
    return embed.toString();
  }

  let vimeoId = null;
  let vimeoHash = url.searchParams.get("h");
  if (host === "player.vimeo.com" && parts[0] === "video") {
    vimeoId = parts[1];
  } else if (host === "vimeo.com" || host === "www.vimeo.com") {
    // vimeo.com/123, vimeo.com/123/abcdef (unlisted), vimeo.com/channels/x/123
    const index = parts.findIndex((part) => VIMEO_ID.test(part));
    if (index >= 0) {
      vimeoId = parts[index];
      if (!vimeoHash && /^[\da-f]+$/i.test(parts[index + 1] ?? "")) vimeoHash = parts[index + 1];
    }
  }

  if (vimeoId) {
    if (!VIMEO_ID.test(vimeoId)) return null;
    const embed = new URL(`https://player.vimeo.com/video/${vimeoId}`);
    if (vimeoHash && /^[\da-f]+$/i.test(vimeoHash)) embed.searchParams.set("h", vimeoHash);
    return embed.toString();
  }

  return null;
}

function createEmbed(document, src, title) {
  const figure = document.createElement("figure");
  figure.className = "post-embed";
  const frame = document.createElement("div");
  frame.className = "post-embed-frame";
  const iframe = document.createElement("iframe");
  iframe.setAttribute("src", src);
  iframe.setAttribute("title", title || "Embedded video");
  iframe.setAttribute("loading", "lazy");
  iframe.setAttribute(
    "allow",
    "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen",
  );
  iframe.setAttribute("allowfullscreen", "");
  // YouTube refuses to play embeds that send no referrer at all.
  iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
  frame.append(iframe);
  figure.append(frame);
  return figure;
}

/** Replaces each iframe/oembed with a clean player, or removes it. */
function rebuildEmbeds(root) {
  const document = root.ownerDocument;
  for (const element of [...root.querySelectorAll("iframe, oembed")]) {
    const source =
      element.tagName === "OEMBED" ? element.getAttribute("url") : element.getAttribute("src");
    const embedUrl = toEmbedUrl(source);
    // CKEditor wraps a video in <figure class="media"><div data-oembed-url>…
    const wrapper = element.closest("figure.media") ?? element;

    if (!embedUrl) {
      wrapper.remove();
      continue;
    }
    wrapper.replaceWith(createEmbed(document, embedUrl, element.getAttribute("title")));
  }
}

/* -------------------------------------------------------------- media ---- */

const STRAPI_ORIGIN = (() => {
  try {
    return new URL(process.env.STRAPI_URL).origin;
  } catch {
    return null;
  }
})();
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Strapi upload URL -> this site's /cms-media proxy. CKEditor stores images
 * with the CMS address it was opened on (e.g. http://localhost:1337/uploads/…),
 * which visitors may not be able to reach. Other URLs pass through unchanged.
 */
function cmsMediaUrl(src) {
  if (!src) return src;
  let pathname = null;
  if (src.startsWith("/uploads/")) {
    pathname = src;
  } else {
    try {
      const url = new URL(src);
      if (url.origin === STRAPI_ORIGIN || LOCAL_HOSTS.has(url.hostname)) pathname = url.pathname;
    } catch {
      return src;
    }
  }
  return pathname?.startsWith("/uploads/")
    ? asset(`/cms-media/${pathname.slice("/uploads/".length)}`)
    : src;
}

function rewriteSrcset(srcset) {
  return srcset
    .split(",")
    .map((candidate) => candidate.trim())
    .filter(Boolean)
    .map((candidate) => {
      const [url, ...descriptor] = candidate.split(/\s+/);
      return [cmsMediaUrl(url), ...descriptor].join(" ");
    })
    .join(", ");
}

function prepareImages(root) {
  for (const img of root.querySelectorAll("img")) {
    img.setAttribute("src", cmsMediaUrl(img.getAttribute("src")));
    if (img.hasAttribute("srcset")) {
      img.setAttribute("srcset", rewriteSrcset(img.getAttribute("srcset")));
      // Matches the article column: full width on phones, 780px at most.
      if (!img.hasAttribute("sizes")) img.setAttribute("sizes", "(max-width: 860px) 100vw, 780px");
    }
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
    if (!img.hasAttribute("alt")) img.setAttribute("alt", "");
  }
}

/* ------------------------------------------------------------- tables ---- */

function wrapTables(root) {
  const document = root.ownerDocument;
  for (const table of [...root.querySelectorAll("table")]) {
    // CKEditor: <figure class="table"><table>…</table><figcaption>…
    let figure = table.parentElement?.matches("figure.table") ? table.parentElement : null;
    if (!figure) {
      figure = document.createElement("figure");
      table.replaceWith(figure);
      figure.append(table);
    }
    figure.className = "post-table";

    const scroll = document.createElement("div");
    scroll.className = "post-table-scroll";
    // Focusable and labelled so keyboard users can scroll a wide table too.
    scroll.setAttribute("tabindex", "0");
    scroll.setAttribute("role", "region");
    const caption = figure.querySelector("figcaption")?.textContent.trim();
    scroll.setAttribute("aria-label", caption || "Table");
    table.replaceWith(scroll);
    scroll.append(table);
  }
}

/* ------------------------------------------------------------- styles ---- */

const RESIZE_WIDTH = /(?:^|;)\s*width\s*:\s*(\d{1,3}(?:\.\d+)?)%\s*(?:;|$)/i;

/** Drops every inline style except a resized image's percentage width. */
function stripStyles(root) {
  for (const element of root.querySelectorAll("[style]")) {
    const width = RESIZE_WIDTH.exec(element.getAttribute("style"))?.[1];
    const keep =
      width && Number(width) > 0 && Number(width) <= 100 && element.matches("figure.image, img");
    if (keep) element.setAttribute("style", `width:${Number(width)}%`);
    else element.removeAttribute("style");
  }
}

/* -------------------------------------------------------------- links ---- */

function prepareLinks(root) {
  for (const link of root.querySelectorAll("a[href]")) {
    if (/^https?:\/\//i.test(link.getAttribute("href"))) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noreferrer");
    } else {
      link.removeAttribute("target");
    }
  }
}

/* --------------------------------------------------------------- main ---- */

const PURIFY_CONFIG = {
  USE_PROFILES: { html: true },
  // iframes and <oembed> survive sanitising only to be rebuilt or removed by
  // rebuildEmbeds(); nothing from their original attributes is kept.
  ADD_TAGS: ["iframe", "oembed"],
  ADD_ATTR: ["url", "target", "allowfullscreen"],
  FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "object", "embed"],
  RETURN_DOM: true,
};

/**
 * Returns { html, text, fullText } for a post's CKEditor HTML: `html` safe to
 * render with dangerouslySetInnerHTML, `text` the opening paragraph's plain
 * text (used for the search description when a post has none of its own), and
 * `fullText` all of its text (used to tell whether `body` already repeats the
 * old `content`).
 */
export function renderBlogHtml(raw) {
  const root = DOMPurify.sanitize(String(raw ?? ""), PURIFY_CONFIG);

  rebuildEmbeds(root);
  wrapTables(root);
  prepareImages(root);
  stripStyles(root);
  prepareLinks(root);

  const firstParagraph = [...root.querySelectorAll("p")].find(
    (p) => !p.closest("table, blockquote, figure") && p.textContent.trim(),
  );

  return {
    html: root.innerHTML.trim(),
    text: firstParagraph?.textContent.replace(/\s+/g, " ").trim() ?? "",
    fullText: root.textContent.replace(/\s+/g, " ").trim(),
  };
}
