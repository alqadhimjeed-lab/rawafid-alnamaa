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

const ld = (graph) => `<!--ld--><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c")}</script><!--/ld-->`;
const webp = (p, w) => p.image.replace(/([^/]+)\.\w+$/, `webp/$1-${w}.webp`);
const place = (p) => p.seoTitle || p.name;

// وصف قوقل من بيانات المشروع نفسها، بحد 155 حرفاً تقريباً
function describe(p) {
  let d = `${place(p)}. ${[p.price, "المساحة " + p.area, p.rooms].filter(Boolean).join("، ")}.`;
  const extra = p.seo ? p.seo.split("، ") : p.features || [];
  let first = true;
  for (const f of extra) { if (d.length + f.length > 153) break; d += (first ? " " : "، ") + f; first = false; }
  return d;
}

function orgGraph(site) {
  return [
    { "@type": "Organization", "@id": site.siteUrl + "/#org", name: site.brand, url: site.siteUrl + "/", logo: site.siteUrl + "/assets/logo.png",
      telephone: "+" + site.whatsapp, email: site.email, areaServed: { "@type": "City", name: "جدة" },
      identifier: { "@type": "PropertyValue", name: "رخصة فال", value: site.falLicense }, sameAs: Object.values(site.social).filter(Boolean) },
    { "@type": "WebSite", "@id": site.siteUrl + "/#site", name: site.brand, url: site.siteUrl + "/", inLanguage: "ar", publisher: { "@id": site.siteUrl + "/#org" } },
  ];
}

// البيانات المنظمة لصفحة المشروع — كل قيمة من الوحدات الظاهرة في الصفحة
function projectGraph(p, site, url) {
  const U = p.units || [];
  const offers = U.map((u) => ({
    "@type": "Offer", priceCurrency: "SAR",
    ...(u.pmax ? { priceSpecification: { "@type": "PriceSpecification", priceCurrency: "SAR", minPrice: u.p, maxPrice: u.pmax } } : { price: u.p }),
    itemOffered: { "@type": "Apartment", name: [u.b, u.m && "نموذج " + u.m, u.t].filter(Boolean).join(" · "),
      floorSize: { "@type": "QuantitativeValue", value: u.a, unitCode: "MTK" }, ...(u.r ? { numberOfRooms: u.r } : {}) },
  }));
  return [
    ...orgGraph(site),
    { "@type": "RealEstateListing", "@id": url + "#listing", url, name: place(p), description: p.about || describe(p), inLanguage: "ar",
      isPartOf: { "@id": site.siteUrl + "/#site" }, provider: { "@id": site.siteUrl + "/#org" },
      ...(p.image ? { image: `${site.siteUrl}/${p.image}` } : {}),
      about: { "@type": "ApartmentComplex", name: p.name, address: { "@type": "PostalAddress", streetAddress: p.district, addressLocality: p.city, addressCountry: "SA" },
        ...(p.features ? { amenityFeature: p.features.map((f) => ({ "@type": "LocationFeatureSpecification", name: f, value: true })) } : {}) },
      ...(U.length ? { offers: { "@type": "AggregateOffer", priceCurrency: "SAR", lowPrice: Math.min(...U.map((u) => u.p)), highPrice: Math.max(...U.map((u) => u.pmax || u.p)), offerCount: U.length, offers } } : {}) },
    { "@type": "BreadcrumbList", itemListElement: [["الرئيسية", site.siteUrl + "/"], [place(p), url]].map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) },
  ];
}

function related(p, all) {                             // 4 مشاريع تالية بالدور: كل مشروع يأخذ 4 روابط داخلية
  const i = all.indexOf(p), list = [1, 2, 3, 4].map((k) => all[(i + k) % all.length]).filter((x) => x !== p);
  return `<section class="rel"><div class="wrap"><h2>مشاريع أخرى في جدة</h2><div class="rel-g">${list.map((x) =>
    `<a href="/p/${x.id}/">${x.image ? `<img loading="lazy" src="/${webp(x, 640)}" alt="${attr(place(x))}">` : ""}<b>${attr(place(x))}</b><span>${attr(x.price)}</span></a>`).join("")}</div><a class="rel-all" href="../../#projects">شوف كل المشاريع المتاحة</a></div></section>`;
}

function projectPage(home, p, site) {
  const url = `${site.siteUrl}/p/${p.id}/`, title = attr(`${place(p)} | ${site.brand}`);
  const desc = attr(describe(p));
  let h = home;
  h = sub(h, /<!--pre-->[\s\S]*?<!--\/pre-->/, "");
  h = sub(h, /<title>[^<]*<\/title>/, `<title>${title}</title>`);
  h = sub(h, /(<meta name="description" content=")[^"]*/, (_, a) => a + desc);
  h = sub(h, /(<meta property="og:title" content=")[^"]*/, (_, a) => a + title);
  h = sub(h, /(<meta property="og:description" content=")[^"]*/, (_, a) => a + desc);
  if (p.image) h = sub(h, /(<meta property="og:image" content=")[^"]*/, (_, a) => a + `${site.siteUrl}/${p.image}`);
  h = sub(h, /(<meta property="og:url" content=")[^"]*/, (_, a) => a + url);
  h = sub(h, /(<link rel="canonical" href=")[^"]*/, (_, a) => a + url);
  h = sub(h, /<!--ld-->[\s\S]*?<!--\/ld-->/, () => ld(projectGraph(p, site, url)));
  h = sub(h, /<link rel="preload" as="image"[^>]*>\n/, "");
  h = h.replace(/(["(])assets\//g, "$1../../assets/");
  h = h.replace(/href="#" class="logo"/g, 'href="../../" class="logo"').replace(/href="#(projects|offers)"/g, 'href="../../#$1"');
  // عنوان H1 واحد: اسم المشروع بدل عنوان الواجهة
  h = sub(h, /<h1>([\s\S]*?)<\/h1>/, (_, t) => `<p>${t}</p>`);
  h = sub(h, /<h3 id="mName"><\/h3>/, '<h1 id="mName"></h1>');
  h = sub(h, /<a class="back-all"[^>]*>[^<]*<\/a>/, `<nav class="crumbs" aria-label="مسار الصفحة"><a href="../../">الرئيسية</a> ‹ <a href="../../#projects">المشاريع</a> ‹ <span>${attr(p.district)}</span></nav>`);
  if (p.about) h = sub(h, /<div class="modal-specs">/, `<p class="about">${attr(p.about)}</p>\n      <div class="modal-specs">`);
  h = sub(h, /<b (id="mUnitsTitle"[^>]*)><\/b>/, (_, a) => `<h2 ${a}></h2>`);
  h = sub(h, /<b (id="mHlTitle"[^>]*)>([^<]*)<\/b>/, (_, a, t) => `<h2 ${a}>${t}</h2>`);
  if ((p.features || []).length) h = sub(h, /<ul class="feat" id="mFeat">/, '<h2>مميزات المشروع</h2>\n      <ul class="feat" id="mFeat">');
  h = sub(h, /<div class="lb" id="lb"/, `<div class="bar"><a class="btn btn-wa" data-wa data-source="الشريط السفلي"><svg><use href="#i-wa"/></svg>اسأل عن المشروع</a><a class="btn btn-outline" href="/book/?p=${p.id}">📅 احجز معاينة</a></div>\n\n<div class="lb" id="lb"`);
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
      return { site: { siteUrl: SITE.siteUrl, brand: SITE.brand, whatsapp: SITE.whatsapp, email: SITE.email, falLicense: SITE.falLicense, social: SITE.social }, projects: SITE.projects, grid: t("#grid"), tagline: t("[data-tagline]"),
        st: ["stProjects", "stUnits", "stFrom"].map((i) => [i, t("#" + i)]),
        foot: ["brand", "fal", "email", "phone"].map((k) => [k, (document.querySelector(`footer [data-${k}]`) || {}).innerHTML || ""]) };
    });
    await pg.close();
    home = sub(home, /(<p data-tagline[^>]*>)[^<]*/, (_, a) => a + d.tagline);
    for (const [id, v] of d.st) home = sub(home, new RegExp(`(id="${id}">)[^<]*`), (_, a) => a + v);
    for (const [k, v] of d.foot) home = sub(home, new RegExp(`(<(?:span|a) data-${k}(?: dir="ltr")?>)[^<]*`), (_, a) => a + v);
    home = sub(home, /<!--pre-->[\s\S]*?<!--\/pre-->/, `<!--pre-->${d.grid}<!--/pre-->`);

    home = sub(home, /<!--ld-->[\s\S]*?<!--\/ld-->/, () => ld([...orgGraph(d.site),
      { "@type": "ItemList", name: "المشاريع المتاحة", itemListElement: d.projects.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: place(p), url: `${d.site.siteUrl}/p/${p.id}/` })) }]));

    const out = { "index.html": home };

    // صور الغلاف WebP
    pg = await ctx.newPage();
    for (const p of d.projects.filter((x) => x.image)) {
      const src = `data:image/${/png$/.test(p.image) ? "png" : "jpeg"};base64,` + fs.readFileSync(file(p.image)).toString("base64");
      const res = await pg.evaluate(async (src) => {
        const im = new Image(); im.src = src; await im.decode();
        return [640, 1000].map((w) => {
          const c = document.createElement("canvas"); c.width = Math.min(w, im.naturalWidth); c.height = Math.round(c.width * im.naturalHeight / im.naturalWidth);
          const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(im, 0, 0, c.width, c.height);
          return c.toDataURL("image/webp", 0.76).split(",")[1];
        });
      }, src);
      [640, 1000].forEach((w, i) => { out[webp(p, w)] = Buffer.from(res[i], "base64"); });
    }
    await pg.close();

    for (const p of d.projects) {
      const key = `/p/${p.id}/`;
      let h = (pages[key] = projectPage(home, p, d.site));
      pg = await open(key);
      const modal = await pg.evaluate(() => { const m = document.querySelector("#modal"); m.removeAttribute("aria-modal"); m.removeAttribute("role"); return m.outerHTML; });
      await pg.close();
      h = sub(h, /<div class="modal" id="modal"[\s\S]*?(?=\n\n<script>)/, "");
      h = sub(h, /<\/header>\n/, `</header>\n${modal}\n${related(p, d.projects)}\n`);
      out[`p/${p.id}/index.html`] = sub(h, /<body>/, '<body class="focus">');
    }
    // صفحات العملاء o/ ولوحة المواعيد لا تُذكر هنا عمداً
    const urls = ["/", ...d.projects.map((p) => `/p/${p.id}/`), "/book/"].map((u) => {
      const p = d.projects.find((x) => u === `/p/${x.id}/`);
      return `  <url><loc>${d.site.siteUrl}${u}</loc>${p && p.image ? `<image:image><image:loc>${d.site.siteUrl}/${p.image}</image:loc></image:image>` : ""}</url>`;
    });
    out["sitemap.xml"] = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join("\n")}\n</urlset>\n`;
    out["robots.txt"] = `User-agent: *\nAllow: /\n\nSitemap: ${d.site.siteUrl}/sitemap.xml\n`;
    for (const f in out) { fs.mkdirSync(path.dirname(file(f)), { recursive: true }); fs.writeFileSync(file(f), out[f]); }
    const ids = d.projects.map((p) => p.id), stale = fs.readdirSync(file("p")).filter((x) => !ids.includes(x));
    if (stale.length) console.warn("صفحات لمشاريع محذوفة — احذفها يدوياً: " + stale.join(", "));
    console.log(`تم: ${ids.length} مشروع`);
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
