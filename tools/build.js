// يولّد صفحات المشاريع p/<id>/ وخريطة الموقع من index.html، ويكتب المحتوى كنص مباشر داخل HTML.
// التشغيل: node tools/build.js   (يحتاج playwright)
const fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, ".."), ORIGIN = "http://build.local";
const file = (p) => path.join(ROOT, p);
const attr = (t) => String(t).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// استبدال موضع واحد بالضبط، ويتوقف البناء إذا تغيّر القالب
function sub(html, re, to) {
  const n = (html.match(new RegExp(re.source, re.flags + "g")) || []).length;
  if (n !== 1) throw new Error(`expected 1 match, got ${n}: ${re}`);
  return html.replace(re, (...m) => (typeof to === "function" ? to(...m) : to));
}

function projectPage(home, p, site) {
  const url = `${site.siteUrl}/p/${p.id}/`, title = attr(`${p.name} | ${site.brand}`);
  const desc = attr([p.price, p.seo || (p.features || []).slice(0, 4).join("، ")].filter(Boolean).join(" — "));
  let h = home;
  h = sub(h, /<!--pre-->[\s\S]*?<!--\/pre-->/, "");
  h = sub(h, /<title>[^<]*<\/title>/, `<title>${p.seoTitle ? attr(`${p.seoTitle} | ${site.brand}`) : title}</title>`);
  h = sub(h, /(<meta name="description" content=")[^"]*/, (_, a) => a + desc);
  h = sub(h, /(<meta property="og:title" content=")[^"]*/, (_, a) => a + title);
  h = sub(h, /(<meta property="og:description" content=")[^"]*/, (_, a) => a + desc);
  if (p.image) h = sub(h, /(<meta property="og:image" content=")[^"]*/, (_, a) => a + `${site.siteUrl}/${p.image}`);
  h = sub(h, /(<meta property="og:url" content=")[^"]*/, (_, a) => a + url);
  h = sub(h, /(<link rel="canonical" href=")[^"]*/, (_, a) => a + url);
  h = h.replace(/(["(])assets\//g, "$1../../assets/");
  h = h.replace(/href="#" class="logo"/g, 'href="../../" class="logo"').replace(/href="#(projects|offers)"/g, 'href="../../#$1"');
  // عنوان H1 واحد: اسم المشروع بدل عنوان الواجهة
  h = sub(h, /<h1>([\s\S]*?)<\/h1>/, (_, t) => `<p>${t}</p>`);
  h = sub(h, /<h3 id="mName"><\/h3>/, '<h1 id="mName"></h1>');
  return sub(h, /<!-- TikTok Pixel -->/, `<script>window.SITE.focus = "${p.id}";</script>\n\n<!-- TikTok Pixel -->`);
}

(async () => {
  const pages = {};                                   // الصفحات قبل الحفظ
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    await ctx.route("**/*", (r) => {
      const u = new URL(r.request().url());
      return u.origin === ORIGIN && pages[u.pathname]
        ? r.fulfill({ contentType: "text/html; charset=utf-8", body: pages[u.pathname] }) : r.abort();
    });
    const open = async (p) => {
      const pg = await ctx.newPage(), errs = [];
      pg.on("pageerror", (e) => errs.push(e.message));
      await pg.goto(ORIGIN + p, { waitUntil: "domcontentloaded" });
      if (errs.length) throw new Error(`${p}: ${errs.join(" | ")}`);
      return pg;
    };

    let home = fs.readFileSync(file("index.html"), "utf8");
    pages["/"] = home;
    let pg = await open("/");
    const d = await pg.evaluate(() => {
      const t = (s) => document.querySelector(s).innerHTML;
      return { site: { siteUrl: SITE.siteUrl, brand: SITE.brand }, projects: SITE.projects, grid: t("#grid"), tagline: t("[data-tagline]"),
        st: ["stProjects", "stUnits", "stFrom"].map((i) => [i, t("#" + i)]),
        foot: ["brand", "fal", "email", "phone"].map((k) => [k, (document.querySelector(`footer [data-${k}]`) || {}).innerHTML || ""]) };
    });
    await pg.close();
    home = sub(home, /(<p data-tagline[^>]*>)[^<]*/, (_, a) => a + d.tagline);
    for (const [id, v] of d.st) home = sub(home, new RegExp(`(id="${id}">)[^<]*`), (_, a) => a + v);
    for (const [k, v] of d.foot) home = sub(home, new RegExp(`(<(?:span|a) data-${k}(?: dir="ltr")?>)[^<]*`), (_, a) => a + v);
    home = sub(home, /<!--pre-->[\s\S]*?<!--\/pre-->/, `<!--pre-->${d.grid}<!--/pre-->`);

    const out = { "index.html": home };
    for (const p of d.projects) {
      const key = `/p/${p.id}/`;
      let h = (pages[key] = projectPage(home, p, d.site));
      pg = await open(key);
      const modal = await pg.evaluate(() => { const m = document.querySelector("#modal"); m.removeAttribute("aria-modal"); m.removeAttribute("role"); return m.outerHTML; });
      await pg.close();
      h = sub(h, /<div class="modal" id="modal"[\s\S]*?(?=\n\n<script>)/, "");
      h = sub(h, /<\/header>\n/, `</header>\n${modal}\n`);
      out[`p/${p.id}/index.html`] = sub(h, /<body>/, '<body class="focus">');
    }
    // صفحات العملاء o/ ولوحة المواعيد لا تُذكر هنا عمداً
    const urls = ["/", ...d.projects.map((p) => `/p/${p.id}/`), "/book/"].map((u) => `  <url><loc>${d.site.siteUrl}${u}</loc></url>`);
    out["sitemap.xml"] = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
    out["robots.txt"] = `User-agent: *\nAllow: /\n\nSitemap: ${d.site.siteUrl}/sitemap.xml\n`;
    for (const f in out) { fs.mkdirSync(path.dirname(file(f)), { recursive: true }); fs.writeFileSync(file(f), out[f]); }
    const ids = d.projects.map((p) => p.id), stale = fs.readdirSync(file("p")).filter((x) => !ids.includes(x));
    if (stale.length) console.warn("صفحات لمشاريع محذوفة — احذفها يدوياً: " + stale.join(", "));
    console.log(`تم: ${ids.length} مشروع`);
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
