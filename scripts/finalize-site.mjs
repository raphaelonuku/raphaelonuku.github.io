import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const origin = 'https://raphaelonuku.com';
const defaultShareImage = `${origin}/assets/social-preview-raphael-onuku.jpg`;
const defaultShareAlt = 'Raphael Onuku, medicinal chemistry and antimalarial discovery, with a portrait and botanical molecular artwork.';
const copyrightYear = new Date().getUTCFullYear();
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const unescape = value => value.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#039;', "'");
async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === 'studio') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { await visit(path); continue; }
    if (!entry.name.endsWith('.html') || entry.name === '404.html') continue;
    let html = await readFile(path, 'utf8');
    html = html.replace('<span data-year></span>', `<span data-year>${copyrightYear}</span>`);
    html = html.replace(/styles\.css(?:\?v=[^"']*)?/g, 'styles.css?v=pastel20261208brands');
    const title = unescape(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || 'Raphael Onuku');
    const description = unescape(html.match(/<meta name="description" content="([^"]*)"/i)?.[1] || 'Peptides for anti-infective drug discovery.');
    const page = relative('dist', path).replaceAll('\\', '/').replace(/index\.html$/, '');
    html = html.replace(/<a class="brand" href="([^"]+)"[^>]*>[\s\S]*?<\/a>/, (_match, href) =>
      `<a class="brand site-wordmark" href="${href}" aria-label="Raphael Onuku home"><span class="wordmark-initial" aria-hidden="true">R</span><span class="wordmark-rest" aria-hidden="true"><span>aphael </span></span><span class="wordmark-initial surname" aria-hidden="true">O</span><span class="wordmark-rest surname" aria-hidden="true"><span>nuku</span></span></a>`);
    if (html.includes('class="brand site-wordmark"')) {
      html = html.replace('</head>', '<link rel="stylesheet" href="/assets/wordmark.css?v=2">\n</head>')
        .replace('</body>', '<script defer src="/assets/wordmark.js?v=2"></script></body>');
    }
    const canonical = `${origin}/${page}`;
    const pageImage = html.match(/<meta property="og:image" content="([^"]*)"/i)?.[1];
    const image = pageImage ? unescape(pageImage) : defaultShareImage;
    const isDefaultShareImage = image === defaultShareImage;
    const pageImageAlt = html.match(/<meta property="og:image:alt" content="([^"]*)"/i)?.[1];
    const imageAlt = isDefaultShareImage ? defaultShareAlt : unescape(pageImageAlt || escape(title));
    const type = page.startsWith('writing/') && page !== 'writing/' ? 'article' : 'website';
    html = html.replace(/<meta\b[^>]*(?:property="og:[^"]*"|name="twitter:[^"]*")[^>]*>\s*/gi, '')
      .replace(/<link\b[^>]*rel="(?:canonical|icon|apple-touch-icon)"[^>]*>\s*/gi, '');
    const tags = [
      `<link rel="canonical" href="${canonical}">`,
      `<meta property="og:type" content="${type}">`,
      '<meta property="og:site_name" content="Raphael Onuku">',
      `<meta property="og:title" content="${escape(title)}">`,
      `<meta property="og:description" content="${escape(description)}">`,
      `<meta property="og:url" content="${canonical}">`,
      `<meta property="og:image" content="${escape(image)}">`,
      `<meta property="og:image:alt" content="${escape(imageAlt)}">`,
      '<meta name="twitter:card" content="summary_large_image">',
      `<meta name="twitter:title" content="${escape(title)}">`,
      `<meta name="twitter:description" content="${escape(description)}">`,
      `<meta name="twitter:image" content="${escape(image)}">`,
      `<meta name="twitter:image:alt" content="${escape(imageAlt)}">`,
      '<link rel="icon" href="/favicon.ico?v=4" sizes="16x16 32x32 48x48">',
      '<link rel="icon" href="/assets/favicon.svg?v=4" type="image/svg+xml">',
      '<link rel="icon" href="/assets/favicon-32.png?v=4" type="image/png" sizes="32x32">',
      '<link rel="icon" href="/assets/favicon-96.png?v=4" type="image/png" sizes="96x96">',
      '<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png?v=4" sizes="180x180">'
    ];
    if (isDefaultShareImage) tags.push('<meta property="og:image:type" content="image/jpeg">', '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">');
    await writeFile(path, html.replace('</head>', `${tags.join('\n')}\n</head>`));
  }
}
await visit('dist');
