import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fetchSanityWriting, portableTextToHtml } from "./sanity-content.mjs";
import { summarize } from "./summaries.mjs";

const ROOT = process.cwd();
const CONTENT_DIR = join(ROOT, "content", "writing");
const OUTPUT_DIR = join(ROOT, "dist", "writing");
const SITE_URL = "https://raphaelonuku.com";

const escapeHtml = (value = "") => String(value)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#039;");

function decodeScalar(raw = "") {
  const value = raw.trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return null;
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  return value;
}

function parseDocument(source, filename) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) throw new Error(`${filename} is missing YAML frontmatter`);
  const data = {};
  const lines = match[1].split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const field = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!field) continue;
    if (/^[>|][+-]?$/.test(field[2])) {
      const parts = [];
      while (index + 1 < lines.length && /^\s+/.test(lines[index + 1])) {
        parts.push(lines[index + 1].trim());
        index += 1;
      }
      data[field[1]] = field[2].startsWith(">") ? parts.join(" ") : parts.join("\n");
    } else {
      const parts = [field[2]];
      while (index + 1 < lines.length && /^\s+/.test(lines[index + 1])) {
        parts.push(lines[index + 1].trim());
        index += 1;
      }
      data[field[1]] = decodeScalar(parts.join(" "));
    }
  }
  return { data, body: match[2].trim() };
}

function slugify(value) {
  return String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function categoryClass(value) {
  return `category-${slugify(value || "Reflections")}`;
}

function renderInline(text) {
  let value = escapeHtml(text);
  value = value.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/g, (_, alt, src, title) =>
    `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${title ? ` title="${escapeHtml(title)}"` : ""}>`);
  value = value.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/g, (_, label, href, title) =>
    `<a href="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ""}>${label}</a>`);
  value = value.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  value = value.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  value = value.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
  value = value.replace(/(?<!_)_([^_]+)_(?!_)/g, "<em>$1</em>");
  value = value.replace(/`([^`]+)`/g, "<code>$1</code>");
  return value;
}

function markdownToHtml(markdown) {
  const output = [];
  let paragraph = [];
  let listType = null;
  let listItems = [];
  const flushParagraph = () => {
    if (paragraph.length) {
      const content = paragraph.map((line, index) => {
        const hardBreak = / {2,}$/.test(line);
        const separator = hardBreak ? "<br>" : index < paragraph.length - 1 ? " " : "";
        return `${renderInline(line.trim())}${separator}`;
      }).join("");
      output.push(`<p>${content}</p>`);
    }
    paragraph = [];
  };
  const flushList = () => {
    if (!listType) return;
    output.push(`<${listType}>${listItems.map(item => `<li>${renderInline(item)}</li>`).join("")}</${listType}>`);
    listType = null;
    listItems = [];
  };
  for (const line of markdown.replaceAll("\r\n", "\n").split("\n")) {
    const heading = line.match(/^(#{2,4})\s+(.+)$/);
    const unordered = line.match(/^[-*+]\s+(.+)$/);
    const ordered = line.match(/^\d+[.)]\s+(.+)$/);
    const quote = line.match(/^>\s?(.*)$/);
    if (!line.trim()) { flushParagraph(); flushList(); continue; }
    if (heading) { flushParagraph(); flushList(); output.push(`<h${heading[1].length}>${renderInline(heading[2])}</h${heading[1].length}>`); continue; }
    if (unordered || ordered) {
      flushParagraph();
      const nextType = unordered ? "ul" : "ol";
      if (listType && listType !== nextType) flushList();
      listType = nextType;
      listItems.push((unordered || ordered)[1]);
      continue;
    }
    if (quote) { flushParagraph(); flushList(); output.push(`<blockquote><p>${renderInline(quote[1])}</p></blockquote>`); continue; }
    paragraph.push(line.trimStart());
  }
  flushParagraph();
  flushList();
  if (output.length && output.at(-1).startsWith("<p>")) {
    output[output.length - 1] = output.at(-1).replace("<p>", '<p class="article-closing">');
  }
  return output.join("\n        ");
}

function readingTime(body) {
  return Math.max(1, Math.ceil(body.trim().split(/\s+/).filter(Boolean).length / 220));
}

function formatDate(value) {
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

function publicationSortKey(date, filename) {
  const timestamp = basename(filename, ".md").match(/^\d{4}-\d{2}-\d{2}-(\d{2})-(\d{2})-(\d{2})-/);
  const time = timestamp ? `${timestamp[1]}:${timestamp[2]}:${timestamp[3]}` : "00:00:00";
  return `${date}T${time}`;
}

function titleFromFilename(filename) {
  const cleaned = basename(filename, ".md")
    .replace(/^\d{4}-\d{2}-\d{2}(?:-\d{2}-\d{2}-\d{2})?-/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return cleaned ? cleaned.replace(/\b\w/g, letter => letter.toUpperCase()) : "Untitled writing";
}

function plainText(markdown) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_`~-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeArticle(data, body, file) {
  const text = plainText(body);
  const title = String(data.title || "").trim() || titleFromFilename(file);
  const date = String(data.date || "").trim() || new Date().toISOString().slice(0, 10);
  const rawSeries = String(data.series || "").trim();
  const partLabel = rawSeries.match(/\bPart\s+\d+\b/i)?.[0] || "";
  const series = partLabel || rawSeries;
  const slugTitle = partLabel && !title.toLowerCase().includes(partLabel.toLowerCase())
    ? `${title} ${partLabel}`
    : title;
  return {
    ...data,
    title,
    subtitle: String(data.subtitle || "").trim(),
    category: String(data.category || "").trim() || "Reflections",
    series,
    date,
    sortKey: publicationSortKey(date, file),
    summary: String(data.summary || "").trim() || summarize(text) || "A new entry from Raphael Onuku.",
    image: String(data.image || "").trim(),
    image_alt: String(data.image_alt || "").trim(),
    social_image: String(data.social_image || "").trim(),
    body: body.trim(),
    slug: slugify(slugTitle),
    minutes: readingTime(body)
  };
}

function portableTextPlainText(blocks = []) {
  return (blocks || [])
    .filter(block => block?._type === "block")
    .map(block => (block.children || []).map(child => child.text || "").join(""))
    .join("\n\n")
    .trim();
}

function normalizeSanityArticle(document) {
  const title = String(document.title || "").trim() || "Untitled writing";
  const series = String(document.series || "").trim();
  const body = portableTextPlainText(document.body);
  const publishedAt = String(document.publishedAt || document._createdAt || new Date().toISOString());
  const slugTitle = series && !title.toLowerCase().includes(series.toLowerCase()) ? `${title} ${series}` : title;
  return {
    title,
    subtitle: String(document.subtitle || "").trim(),
    category: String(document.category || "").trim() || "Reflections",
    series,
    date: publishedAt.slice(0, 10),
    sortKey: publishedAt,
    summary: String(document.summary || "").trim() || summarize(body) || "A new entry from Raphael Onuku.",
    image: String(document.image || "").trim(),
    image_alt: String(document.image_alt || "").trim(),
    social_image: String(document.social_image || "").trim(),
    body,
    contentHtml: portableTextToHtml(document.body),
    slug: String(document.slug?.current || "").trim() || slugify(slugTitle),
    minutes: readingTime(body)
  };
}

function publicAssetUrl(path, fallback = "/assets/social-preview-ro-20260910.png") {
  const value = String(path || fallback);
  return /^https?:\/\//i.test(value) ? value : `${SITE_URL}${value.startsWith("/") ? "" : "/"}${value}`;
}

function nav(prefix) {
  const links = [["Home", prefix], ["Research", `${prefix}research/`], ["Publications", `${prefix}publications/`], ["Writing", `${prefix}writing/`], ["About", `${prefix}about/`], ["Impact", `${prefix}impact/`], ["Media", `${prefix}media/`], ["Contact", `${prefix}contact/`]];
  return `<header class="site-header"><nav class="nav-shell" aria-label="Main navigation"><a class="brand" href="${prefix}"><img class="brand-mark" src="${prefix}assets/favicon.svg" alt=""><span>Raphael Onuku</span></a><button class="menu-toggle" type="button" aria-expanded="false" aria-controls="main-menu">Menu</button><div class="nav-links" id="main-menu">${links.map(([label, href]) => `<a href="${href}"${label === "Writing" ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</div></nav></header>`;
}

function socials(prefix) {
  return `<div class="social-links" aria-label="Professional profiles"><a href="https://www.linkedin.com/in/raphaelonuku/" aria-label="LinkedIn"><img src="${prefix}assets/icons/linkedin.svg" alt=""></a><a href="https://scholar.google.com/citations?user=BeNWFb0AAAAJ&amp;hl=en" aria-label="Google Scholar"><img src="${prefix}assets/icons/scholar.svg" alt=""></a><a href="https://www.researchgate.net/profile/Raphael-Onuku" aria-label="ResearchGate"><img src="${prefix}assets/icons/researchgate.svg" alt=""></a><a href="https://orcid.org/0000-0003-2564-2109" aria-label="ORCID"><img src="${prefix}assets/icons/orcid.svg" alt=""></a><a href="https://x.com/RaphaelOnuku" aria-label="X"><img src="${prefix}assets/icons/x.svg" alt=""></a></div>`;
}

function articlePage(article) {
  const prefix = "../../";
  const title = escapeHtml(article.title);
  const subtitle = escapeHtml(article.subtitle);
  const summary = escapeHtml(article.summary);
  const category = escapeHtml(article.category);
  const categoryStyle = categoryClass(article.category);
  const series = article.series ? ` · ${escapeHtml(article.series)}` : "";
  const socialImage = publicAssetUrl(article.social_image || article.image);
  const cover = article.image ? `<figure class="article-cover"><img src="${escapeHtml(article.image)}" alt="${escapeHtml(article.image_alt || "")}"></figure>` : "";
  const articleContent = article.contentHtml || (article.body ? markdownToHtml(article.body) : "<p>This entry has no article text yet.</p>");
  const articleSchema = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.subtitle || article.summary,
    image: socialImage,
    datePublished: article.date,
    dateModified: article.date,
    mainEntityOfPage: `${SITE_URL}/writing/${article.slug}/`,
    author: { "@type": "Person", name: "Raphael Onuku", url: SITE_URL }
  }).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="${summary}"><link rel="canonical" href="${SITE_URL}/writing/${article.slug}/"><meta property="og:type" content="article"><meta property="og:title" content="${title}"><meta property="og:description" content="${subtitle || summary}"><meta property="og:url" content="${SITE_URL}/writing/${article.slug}/"><meta property="og:image" content="${socialImage}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="article:published_time" content="${escapeHtml(article.date)}"><meta property="article:author" content="Raphael Onuku"><meta property="article:section" content="${category}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${subtitle || summary}"><meta name="twitter:image" content="${socialImage}"><meta name="theme-color" content="#07111f"><title>${title} | Raphael Onuku</title><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/assets/favicon.svg?v=2" type="image/svg+xml"><link rel="icon" href="/assets/favicon-32.png?v=2" type="image/png" sizes="32x32"><link rel="apple-touch-icon" href="/assets/apple-touch-icon.png?v=2"><link rel="stylesheet" href="${prefix}assets/styles.css?v=20261015"><script type="application/ld+json">${articleSchema}</script></head>
<body class="writing-entry ${categoryStyle}"><a class="skip-link" href="#main">Skip to content</a>${nav(prefix)}<main id="main"><header class="page-hero article-hero"><div class="article-hero-inner"><p class="eyebrow">${category}${series}</p><h1>${title}</h1>${subtitle ? `<p class="article-deck">${subtitle}</p>` : ""}<div class="article-meta"><span>By Raphael Onuku</span><time datetime="${escapeHtml(article.date)}">${escapeHtml(formatDate(article.date))}</time><span>${article.minutes} minute read</span></div></div></header>${cover}<div class="article-shell"><aside class="article-aside"><p>${category}</p><a href="../">← All writing</a></aside><article class="article-body">${articleContent}</article></div><section class="section article-next"><p class="kicker">More writing</p><h2>Ideas, experiences, and practical guidance.</h2><p>Return to the Writing collection for more reflections, mentorship, science, community, and announcements.</p><a class="button primary" href="../">Return to Writing <span class="arrow">↗</span></a></section></main><footer class="footer"><div class="footer-meta"><span>Raphael Onuku</span>${socials(prefix)}<span>© <span data-year></span></span></div></footer><script src="${prefix}assets/site.js?v=20261015"></script></body></html>`;
}

function card(article, featured = false) {
  const link = `${article.slug}/`;
  const style = categoryClass(article.category);
  if (featured) return `<article class="writing-feature ${style}" data-writing-category="${style}"><div class="writing-feature-meta"><span>${escapeHtml(article.category)}</span><span>${escapeHtml(formatDate(article.date))}</span><span>${article.minutes} minute read</span></div><div class="writing-feature-body"><h2><a href="${link}">${escapeHtml(article.title)}</a></h2><p>${escapeHtml([article.series, article.subtitle].filter(Boolean).join(". "))}</p><p>${escapeHtml(article.summary)}</p><a class="button primary" href="${link}">Continue reading <span class="arrow">↗</span></a></div></article>`;
  return `<article class="writing-card ${style}" data-writing-category="${style}"><p class="writing-card-meta">${escapeHtml(article.category)} · ${escapeHtml(formatDate(article.date))}</p><h3><a href="${link}">${escapeHtml(article.title)}</a></h3><p>${escapeHtml(article.summary)}</p><a class="text-link" href="${link}">Read <span aria-hidden="true">↗</span></a></article>`;
}

function writingArchive(articles) {
  if (!articles.length) return "";
  const pageSize = 5;
  const pages = [];
  for (let index = 0; index < articles.length; index += pageSize) {
    pages.push(articles.slice(index, index + pageSize));
  }
  const pageGroups = pages.map((items, index) =>
    `<div class="writing-card-grid" data-writing-page="${index + 1}"${index ? " hidden" : ""}>${items.map(item => card(item)).join("")}</div>`
  ).join("");
  const pagination = pages.length > 1
    ? `<nav class="writing-pagination" data-writing-pagination aria-label="Writing archive pages"><button type="button" data-writing-prev disabled>Newer</button><div class="writing-page-numbers">${pages.map((_, index) => `<button type="button" data-writing-page-button="${index + 1}"${index === 0 ? ' aria-current="page"' : ""}>${index + 1}</button>`).join("")}</div><button type="button" data-writing-next>Older</button><p class="writing-page-status" data-writing-status aria-live="polite">Page 1 of ${pages.length}</p></nav>`
    : "";
  return `<section class="section writing-archive"><div class="section-head"><p class="kicker">Latest writing</p><div><h2>More from the notebook.</h2><p class="section-lede">Essays, reflections, practical guidance, and announcements.</p></div></div>${pageGroups}${pagination}</section>`;
}

function writingIndex(articles) {
  const featured = articles[0];
  const archive = writingArchive(articles.slice(1));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Essays, reflections, mentorship guidance, and announcements from Raphael Onuku."><link rel="canonical" href="${SITE_URL}/writing/"><meta property="og:type" content="website"><meta property="og:title" content="Writing | Raphael Onuku"><meta property="og:description" content="Ideas worth sharing on opportunity, mentorship, science, community, and life."><meta property="og:url" content="${SITE_URL}/writing/"><meta property="og:image" content="${SITE_URL}/assets/social-preview-ro-20260910.png"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="Writing | Raphael Onuku"><meta name="twitter:description" content="Ideas worth sharing on opportunity, mentorship, science, community, and life."><meta name="twitter:image" content="${SITE_URL}/assets/social-preview-ro-20260910.png"><meta name="theme-color" content="#07111f"><title>Writing | Raphael Onuku</title><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/assets/favicon.svg?v=2" type="image/svg+xml"><link rel="icon" href="/assets/favicon-32.png?v=2" type="image/png" sizes="32x32"><link rel="apple-touch-icon" href="/assets/apple-touch-icon.png?v=2"><link rel="stylesheet" href="../assets/styles.css?v=20261015"></head>
<body class="writing-index"><a class="skip-link" href="#main">Skip to content</a>${nav("../")}<main id="main"><header class="page-hero writing-hero"><div class="writing-intro"><p class="eyebrow">Writing</p><h1>Ideas worth sharing.</h1><p class="intro">Reflections on opportunity, mentorship, science, community, and the experiences that shape a life. This is also where I share announcements that may help others move forward.</p></div></header>${featured ? `<section class="section"><p class="kicker">Featured writing</p>${card(featured, true)}</section>` : ""}${archive}<section class="section blue"><div class="section-head"><p class="kicker">The notebook</p><div><h2>Experience becomes useful when it is shared.</h2><p class="section-lede">This collection will grow across personal reflections, mentorship, science and society, community work, and timely announcements.</p><div class="writing-categories" aria-label="Writing categories"><span>Reflections</span><span>Experiences</span><span>Mentorship</span><span>Science and Society</span><span>Community</span><span>Announcements</span></div></div></div></section></main><footer class="footer"><div class="footer-call"><h2>Words can become <span>direction.</span></h2><a class="button primary" href="../contact/">Start a conversation <span class="arrow">↗</span></a></div><div class="footer-meta"><span>Raphael Onuku</span>${socials("../")}<span>© <span data-year></span></span></div></footer><script src="../assets/site.js?v=20261015"></script></body></html>`;
}

async function updateHomepage(articles) {
  const homepagePath = join(ROOT, "dist", "index.html");
  let homepage = await readFile(homepagePath, "utf8");
  const start = "<!-- WRITING_FEATURE_START -->";
  const end = "<!-- WRITING_FEATURE_END -->";
  const rows = articles.slice(0, 3).map(article => `<a class="item" href="writing/${article.slug}/"><div><span>${escapeHtml(article.category)}</span><h3>${escapeHtml(article.title)}</h3><span>Read more</span></div></a>`).join("");
  const block = `${start}<h2 style="font:40px Georgia;margin:8px 0 25px">Writing</h2>${rows}<a class="plain" href="writing/">All writing</a>${end}`;
  const pattern = new RegExp(`${start}[\\s\\S]*?${end}`);
  if (!pattern.test(homepage)) throw new Error("Homepage writing markers are missing");
  homepage = homepage.replace(pattern, block);
  const publicationPage = await readFile(join(ROOT, "publications", "index.html"), "utf8");
  const entries = [...publicationPage.matchAll(/<a class="pub"[^>]*href="([^"]+)"><span class="year">([^<]+)<\/span><div><h3>([\s\S]*?)<\/h3><p>([\s\S]*?)<\/p>/g)].slice(0, 5);
  if (entries.length < 4) throw new Error("Could not read the latest publications");
  const publicationRows = entries.map(([, href, year, title, authors]) => {
    const journal = authors.match(/<i>([\s\S]*?)<\/i>/)?.[1] || "Publication";
    return `<a class="item" href="${href}"><div><span>${year} · ${journal}</span><h3>${title}</h3><span>Read the publication</span></div></a>`;
  }).join("");
  const publicationPattern = /<!-- SELECTED_PUBLICATIONS_START -->[\s\S]*?<!-- SELECTED_PUBLICATIONS_END -->/;
  if (!publicationPattern.test(homepage)) throw new Error("Homepage publication markers are missing");
  homepage = homepage.replace(publicationPattern, `<!-- SELECTED_PUBLICATIONS_START -->${publicationRows}<!-- SELECTED_PUBLICATIONS_END -->`);
  await writeFile(homepagePath, homepage);
}

async function writeSearchFiles(articles) {
  const staticPages = ["", "research/", "publications/", "writing/", "about/", "impact/", "media/", "contact/"];
  const urls = [
    ...staticPages.map(path => ({ loc: `${SITE_URL}/${path}`, lastmod: new Date().toISOString().slice(0, 10) })),
    ...articles.map(article => ({ loc: `${SITE_URL}/writing/${article.slug}/`, lastmod: article.date }))
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(item => `  <url><loc>${item.loc}</loc><lastmod>${item.lastmod}</lastmod></url>`).join("\n")}\n</urlset>\n`;
  const robots = `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;
  await writeFile(join(ROOT, "dist", "sitemap.xml"), sitemap);
  await writeFile(join(ROOT, "dist", "robots.txt"), robots);
}

async function main() {
  const files = (await readdir(CONTENT_DIR)).filter(file => file.endsWith(".md"));
  const markdownArticles = [];
  for (const file of files) {
    const { data, body } = parseDocument(await readFile(join(CONTENT_DIR, file), "utf8"), file);
    if (data.published !== true) continue;
    markdownArticles.push(normalizeArticle(data, body, file));
  }
  let sanityArticles = [];
  try {
    sanityArticles = (await fetchSanityWriting()).map(normalizeSanityArticle);
  } catch (error) {
    if (process.env.ALLOW_CONTENT_FALLBACK !== 'true') throw new Error(`Publishing stopped to preserve the live archive. ${error.message}`);
    console.warn(`Explicit offline preview using Markdown backups. ${error.message}`);
  }
  const articlesBySlug = new Map((process.env.ALLOW_CONTENT_FALLBACK === 'true' && !sanityArticles.length ? markdownArticles : []).map(article => [article.slug, article]));
  for (const article of sanityArticles) articlesBySlug.set(article.slug, article);
  const articles = [...articlesBySlug.values()];
  articles.sort((a, b) => String(b.sortKey).localeCompare(String(a.sortKey)));
  await mkdir(OUTPUT_DIR, { recursive: true });
  for (const article of articles) {
    const articleDir = join(OUTPUT_DIR, article.slug);
    await mkdir(articleDir, { recursive: true });
    await writeFile(join(articleDir, "index.html"), articlePage(article));
  }
  await writeFile(join(OUTPUT_DIR, "index.html"), writingIndex(articles));
  await updateHomepage(articles);
  await writeSearchFiles(articles);
  await writeFile(join(ROOT, 'dist', 'build-info.json'), JSON.stringify({ builtAt: new Date().toISOString(), commit: process.env.GITHUB_SHA || 'local', articleCount: articles.length, slugs: articles.map(article => article.slug) }, null, 2));
  console.log(`Built ${articles.length} published writing entr${articles.length === 1 ? "y" : "ies"}`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
