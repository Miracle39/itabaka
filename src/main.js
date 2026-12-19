import "./styles.css";
import { supabase } from "./lib/supabase.js";
import { escapeHtml, formatRupiah } from "./lib/format.js";

const app = document.querySelector("#app");
const CART_KEY = "itabaka_cart_v2";
const SETTINGS_KEY = "itabaka_settings_v1";

let products = [];
let apparelSizeStocks = [];
let sitePages = [];
let heroSlides = [];
let heroSlideIndex = 0;
let heroSlideTimer = null;
let activeCategory = "ALL";
let cart = readCart();
let settings = {
  site_name: "Itabaka",
  site_title: "Pre-Order CF24",
  site_description: "Pesan merchandise Itabaka untuk CF24.",
  logo_url: null,
  banner_url: null,
  qris_image_url: null,
  bca_account_name: "",
  bca_account_number: "",
  dp_percentage: 50,
  full_payment_enabled: true,
  midtrans_enabled: false,
  primary_color: "#111111",
  accent_color: "#777777"
};
let floatingNoticeTimer = null;
let searchTrackingTimer = null;

const $ = id => document.getElementById(id);
const normalizedCategory = value => String(value || "OTHER").trim().toUpperCase();
const apparelTypeOf = product => {
  const category = normalizedCategory(product?.category);
  const type = String(product?.apparel_type || "").trim().toUpperCase();
  if (type && type !== "APPAREL") return type;
  if (["TSHIRT", "JACKET", "HOODIE"].includes(category)) return category;
  return category === "APPAREL" ? "APPAREL" : null;
};
const isApparel = product => Boolean(apparelTypeOf(product));
const sizeHasExtraPrice = size => !["XS", "S", "M", "L"].includes(String(size || "").trim().toUpperCase());
const apparelExtraPrice = (product, size) => sizeHasExtraPrice(size) ? Number(product?.sizeExtraPrices?.[size] || 0) : 0;
const apparelTypeLabel = type => ({ APPAREL: "Apparel", TSHIRT: "Tshirt", JACKET: "Jacket", HOODIE: "Hoodie" }[type] || (type ? type.charAt(0) + type.slice(1).toLowerCase() : "Apparel"));
const cartTotal = () => cart.reduce((sum, item) => sum + Number(item.price) * item.qty, 0);

function readCart() {
  try {
    const raw = sessionStorage.getItem(CART_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCart() {
  sessionStorage.setItem(CART_KEY, JSON.stringify(cart));
}

function saveSettings() {
  sessionStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function showNotice(message, type = "") {
  const box = $("notice");
  if (!box) return;
  box.innerHTML = `<div class="notice ${type}">${escapeHtml(message)}</div>`;
}

function showFloatingNotice(message, type = "success") {
  const toast = $("floatingNotice");
  if (!toast) return showNotice(message, type);

  window.clearTimeout(floatingNoticeTimer);
  toast.textContent = message;
  toast.className = `floating-notice ${type} is-visible`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  floatingNoticeTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

function applySettings() {
  const siteName = $("siteName");
  const siteTitle = $("siteTitle");
  const heroTitle = $("heroTitle");
  const heroDescription = $("heroDescription");
  const hero = $("home");

  if (siteName) {
    siteName.innerHTML = settings.logo_url
      ? `<img class="site-logo-image" src="${escapeHtml(settings.logo_url)}" alt="${escapeHtml(settings.site_name || "Itabaka")}">`
      : escapeHtml(settings.site_name || "Itabaka");
  }
  if (siteTitle) siteTitle.textContent = settings.site_title || "Pre-Order";
  if (heroTitle) heroTitle.textContent = settings.site_title || "Pre-Order CF24";
  if (heroDescription) {
    heroDescription.textContent = settings.site_description || "Pilih produk, masukkan ke keranjang, lalu checkout saat sudah siap.";
  }
  if (hero && settings.banner_url) {
    hero.style.backgroundImage = `linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)),url("${String(settings.banner_url).replaceAll('"','%22')}")`;
    hero.style.backgroundSize = "cover";
    hero.style.backgroundPosition = "center";
  }
}

async function loadSettings() {
  const { data, error } = await supabase
    .from("site_settings")
    .select("site_name,site_title,site_description,logo_url,banner_url,qris_image_url,bca_account_name,bca_account_number,dp_percentage,full_payment_enabled,midtrans_enabled,primary_color,accent_color")
    .eq("id", 1)
    .maybeSingle();

  if (!error && data) {
    settings = { ...settings, ...data };
    saveSettings();
    applySettings();
  }
}

async function loadHeroSlides() {
  const { data, error } = await supabase.from("site_hero_slides")
    .select("id,image_url,title,subtitle,button_text,button_url,sort_order,is_active")
    .eq("is_active", true).order("sort_order").order("created_at");
  if (error) {
    console.warn("Hero slider belum tersedia:", error.message);
    heroSlides = [];
  } else heroSlides = data || [];
  renderHeroSlider();
}

function renderHeroSlider() {
  const hero = $("home");
  if (!hero) return;
  if (heroSlideTimer) clearInterval(heroSlideTimer);
  const content = hero.querySelector(".hero-store-content");
  const index = hero.querySelector(".hero-store-index");
  const layers = [...hero.querySelectorAll(".hero-store-bg")];
  const setBackground = (url) => {
    if (!layers.length) {
      hero.style.backgroundImage = `linear-gradient(90deg,rgba(0,0,0,.68),rgba(0,0,0,.16)),url("${String(url).replaceAll('"','%22')}")`;
      hero.style.backgroundSize = "cover";
      hero.style.backgroundPosition = "center";
      return;
    }
    const current = layers.findIndex(layer => layer.classList.contains("is-visible"));
    const next = current === 0 ? 1 : 0;
    const target = layers[next];
    target.style.backgroundImage = `linear-gradient(90deg,rgba(0,0,0,.68),rgba(0,0,0,.16)),url("${String(url).replaceAll('"','%22')}")`;
    target.classList.add("is-visible");
    if (current >= 0) layers[current].classList.remove("is-visible");
  };
  if (!heroSlides.length) {
    if (settings.banner_url) setBackground(settings.banner_url);
    if (index) index.innerHTML = `<span>01</span><span>COLLECTION</span>`;
    return;
  }
  const show = (nextIndex) => {
    heroSlideIndex = (nextIndex + heroSlides.length) % heroSlides.length;
    const slide = heroSlides[heroSlideIndex];
    setBackground(slide.image_url);
    if (content) {
      const title = content.querySelector("h1");
      const description = content.querySelector(".muted");
      const button = content.querySelector(".hero-button");
      if (title) title.textContent = slide.title || settings.site_title || "Merchandise untuk setiap cerita.";
      if (description) description.textContent = slide.subtitle || settings.site_description || "Temukan koleksi pilihan dari Itabaka.";
      if (button) {
        button.textContent = slide.button_text || "Explore Products ↗";
        button.href = slide.button_url || "#products";
        button.classList.toggle("hidden", !slide.button_text && !slide.button_url);
      }
      content.classList.remove("hero-slide-content-change");
      void content.offsetWidth;
      content.classList.add("hero-slide-content-change");
    }
    if (index) index.innerHTML = `<span>${String(heroSlideIndex + 1).padStart(2,"0")}</span><span>${String(heroSlides.length).padStart(2,"0")} COLLECTION</span>`;
  };
  // First render starts from a clean state; subsequent changes crossfade between two layers.
  if (!layers.some(layer => layer.classList.contains("is-visible"))) {
    layers.forEach(layer => { layer.classList.remove("is-visible"); layer.style.backgroundImage = "none"; });
  }
  show(0);
  if (heroSlides.length > 1) heroSlideTimer = setInterval(() => show(heroSlideIndex + 1), 6000);
}

async function loadProducts() {
  const { data, error } = await supabase
    .from("products")
    .select("id,code,name,description,detail_description,gallery_images,price,image_url,stock,category,apparel_type,available_sizes,featured,created_at")
    .eq("active", true)
    .order("sort_order")
    .order("name");

  if (error) {
    showNotice("Produk gagal dimuat: " + error.message, "error");
    return;
  }

  products = data || [];
  const [stockResult, priceResult] = await Promise.all([
    supabase.from("apparel_size_stocks").select("product_id,size,stock"),
    supabase.from("apparel_size_prices").select("product_id,size,extra_price")
  ]);
  if (stockResult.error) { showNotice("Stok ukuran gagal dimuat: " + stockResult.error.message, "error"); return; }
  if (priceResult.error) { showNotice("Harga tambahan ukuran gagal dimuat: " + priceResult.error.message, "error"); return; }
  apparelSizeStocks = stockResult.data || [];
  const sizePrices = priceResult.data || [];
  products.forEach(product => {
    product.sizeStocks = Object.fromEntries(apparelSizeStocks.filter(row => row.product_id === product.id).map(row => [row.size, Number(row.stock)]));
    product.sizeExtraPrices = Object.fromEntries(sizePrices.filter(row => row.product_id === product.id && sizeHasExtraPrice(row.size)).map(row => [row.size, Number(row.extra_price)]));
  });
  // Reprice any cart items already saved in this browser session using the selected size.
  cart = cart.map(item => {
    const product = products.find(entry => entry.id === item.id);
    if (!product || !isApparel(product) || !item.size) return item;
    const extra = apparelExtraPrice(product, item.size);
    return { ...item, price: Number(product.price || 0) + extra, basePrice: Number(product.price || 0), sizeExtraPrice: extra };
  });
  saveCart();
  renderCart();
  renderHomeSections();
  renderProducts();
}

async function loadSitePages() {
  const { data, error } = await supabase.from("site_pages")
    .select("slug,title,content,content_blocks,sort_order")
    .eq("active", true).order("sort_order");
  if (error) {
    console.warn("Halaman informasi belum tersedia:", error.message);
    sitePages = [];
  } else sitePages = data || [];
  renderSitePages();
}

function renderRoute() {
  const hash = decodeURIComponent(location.hash.replace(/^#/, ""));
  const infoId = hash.startsWith("page-") ? hash : null;
  const productMatch = hash.match(/^product\/(.+)$/);
  const productId = productMatch ? productMatch[1] : null;
  const route = infoId ? "info" : productId ? "detail" : (hash === "products" ? "products" : "home");
  document.querySelectorAll("main > [data-route]").forEach(section => {
    const show = section.dataset.route === route && (route !== "info" || section.id === infoId);
    section.classList.toggle("route-hidden", !show);
  });
  document.querySelectorAll("#informationPages .route-info-page").forEach(section => {
    section.classList.toggle("route-hidden", !(route === "info" && section.id === infoId));
  });
  if (route === "detail") renderProductDetail(productId);
  window.scrollTo({ top: 0, behavior: "auto" });
  refreshRevealObserver();
}

let revealObserver;
function refreshRevealObserver() {
  if (revealObserver) revealObserver.disconnect();
  if (!("IntersectionObserver" in window)) return;
  revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      entry.target.classList.toggle("is-in-view", entry.isIntersecting);
    });
  }, { threshold: 0.12, rootMargin: "-4% 0px -4% 0px" });
  document.querySelectorAll("[data-reveal], .home-section, .info-page-section, .service-promo, .catalog-group, .info-page-content > *").forEach(el => {
    if (!el.classList.contains("route-hidden")) revealObserver.observe(el);
  });
}

function productCategoryEntries() {
  const entries = new Map();
  for (const product of products) {
    const raw = normalizedCategory(product.category);
    const apparelType = apparelTypeOf(product);
    if (apparelType) {
      const key = `APPAREL:${apparelType}`;
      if (!entries.has(key)) entries.set(key, { key, label: apparelTypeLabel(apparelType), count: 0 });
      entries.get(key).count += 1;
    } else {
      const label = raw === "MERCHANDISE" ? "Merchandise" : apparelTypeLabel(raw);
      const key = `CATEGORY:${raw}`;
      if (!entries.has(key)) entries.set(key, { key, label, count: 0 });
      entries.get(key).count += 1;
    }
  }
  return [...entries.values()];
}

function renderHomeSections() {
  const featured = products.filter(p => p.featured).slice(0, 6);
  const newest = [...products].sort((a,b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0, 12);
  const categories = productCategoryEntries();
  const featuredSection = $("featuredSection");
  if (featuredSection) {
    featuredSection.classList.toggle("hidden", featured.length === 0);
    $("featuredGrid").innerHTML = featured.map(productCard).join("");
  }
  if ($("newArrivalsTrack")) $("newArrivalsTrack").innerHTML = newest.map(productCard).join("");
  if ($("homeCategories")) {
    $("homeCategories").innerHTML = categories.map((item, index) => {
      const list = products.filter(product => {
        const raw = String(product.category || "OTHER").toUpperCase();
        const label = (raw === "APPAREL" || raw === "TSHIRT" || raw === "JACKET")
          ? (product.apparel_type || (raw === "APPAREL" ? "Apparel" : raw)) : (raw === "MERCHANDISE" ? "Merchandise" : raw);
        const key = (raw === "APPAREL" || raw === "TSHIRT" || raw === "JACKET") ? `APPAREL:${label}` : `CATEGORY:${raw}`;
        return key === item.key;
      });
      return `<section class="category-showcase" data-reveal>
        <div class="section-head"><div><p class="eyebrow">EXPLORE COLLECTION</p><h3>${escapeHtml(item.label)}</h3><small class="muted">${list.length} produk</small></div>
        <div class="carousel-controls"><button type="button" class="secondary carousel-arrow" data-slide="prev" data-target="category-track-${index}" aria-label="Produk sebelumnya">←</button><button type="button" class="secondary carousel-arrow" data-slide="next" data-target="category-track-${index}" aria-label="Produk berikutnya">→</button><a class="text-link" href="#products" data-category-link="${escapeHtml(item.key)}">Lihat Semua ↗</a></div></div>
        <div class="product-carousel-track" id="category-track-${index}">${list.map(productCard).join("")}</div>
      </section>`;
    }).join("");
  }
  refreshRevealObserver();
}

function safeMediaUrl(value) {
  try { const url=new URL(String(value||''),location.origin); return ['http:','https:'].includes(url.protocol)?url.href:''; } catch { return ''; }
}
function renderPageBlock(block) {
  const text=escapeHtml(block.text||'').replace(/\n/g,'<br>');
  const heading=block.heading?`<h3>${escapeHtml(block.heading)}</h3>`:'';
  const url=safeMediaUrl(block.url);
  if(block.type==='text') return `<div class="info-block info-block-text">${heading}<div>${text}</div></div>`;
  if(block.type==='image' || block.type==='banner') return url?`<figure class="info-block info-block-${block.type}"><img src="${escapeHtml(url)}" alt="${escapeHtml(block.alt||'')}">${block.caption?`<figcaption>${escapeHtml(block.caption)}</figcaption>`:''}</figure>`:'';
  if(block.type==='image_text') return url?`<div class="info-block info-block-image-text ${block.position==='right'?'image-right':''}"><img src="${escapeHtml(url)}" alt="${escapeHtml(block.alt||'')}"><div>${heading}<p>${text}</p></div></div>`:'';
  if(block.type==='gallery') return `<div class="info-block info-block-gallery" style="--gallery-columns:${Math.min(4,Math.max(2,Number(block.columns)||3))}">${(block.images||[]).map(src=>{const safe=safeMediaUrl(src);return safe?`<img src="${escapeHtml(safe)}" alt="Dokumentasi Itabaka" loading="lazy">`:''}).join('')}</div>`;
  if(block.type==='video') {let embed='';try{const u=new URL(block.url);let id=u.hostname.includes('youtu.be')?u.pathname.slice(1):u.searchParams.get('v');if(id && /^[a-zA-Z0-9_-]{6,20}$/.test(id))embed=`https://www.youtube-nocookie.com/embed/${id}`;}catch{}return embed?`<div class="info-block info-block-video"><iframe src="${embed}" title="${escapeHtml(block.caption||'Video Itabaka')}" loading="lazy" allowfullscreen></iframe>${block.caption?`<p>${escapeHtml(block.caption)}</p>`:''}</div>`:'';}
  return '';
}
function renderSitePages() {
  const host = $("informationPages");
  if (!host) return;
  host.innerHTML = sitePages.map(page => {
    const blocks=Array.isArray(page.content_blocks)&&page.content_blocks.length?page.content_blocks:[{type:'text',text:page.content||'Informasi akan segera hadir.'}];
    return `<section class="info-page-section container route-info-page" data-route="info" id="page-${escapeHtml(page.slug)}"><p class="eyebrow">ITABAKA INFORMATION</p><h2>${escapeHtml(page.title)}</h2><div class="info-page-content">${blocks.map(renderPageBlock).join('')}</div></section>`;
  }).join("");
  refreshRevealObserver();
}

function productCard(product) {
  const apparel = isApparel(product);
  const sizes = product.available_sizes || [];
  const noApparelSizes = apparel && !sizes.length;
  const firstAvailable = sizes.find(size => Number(product.sizeStocks?.[size] || 0) > 0) || sizes[0] || "";
  const selectedSize = product.selectedSize || firstAvailable;
  const selectedStock = Number(product.sizeStocks?.[selectedSize] || 0);
  const selectedPrice = Number(product.price || 0) + apparelExtraPrice(product, selectedSize);
  const outOfStock = apparel ? selectedStock <= 0 : product.stock === 0;
  return `
    <article class="product-card" data-product-id="${escapeHtml(product.id)}">
      <a class="product-image product-image-link" href="#product/${encodeURIComponent(product.id)}" data-product-detail-link aria-label="Lihat detail ${escapeHtml(product.name)}">
        ${product.image_url ? `<img src="${escapeHtml(product.image_url)}" alt="${escapeHtml(product.name)}" loading="lazy">` : "IMAGE"}
      </a>
      <div class="product-body">
        <h3><a class="product-title-link" href="#product/${encodeURIComponent(product.id)}" data-product-detail-link>${escapeHtml(product.name)}</a></h3>
        ${product.description ? `<p class="muted">${escapeHtml(product.description)}</p>` : ""}
        <div class="price" data-size-price="${escapeHtml(product.id)}">${formatRupiah(selectedPrice)}</div>
        ${apparel ? `
          <div class="size-picker"><span class="size-picker-label">Ukuran</span>
            <div class="size-options">${sizes.map(size => { const stock=Number(product.sizeStocks?.[size]||0); return `<button type="button" class="size-option ${size===selectedSize?'selected':''}" data-size-option="${escapeHtml(product.id)}" data-size-value="${escapeHtml(size)}" ${stock<=0?'disabled':''}>${escapeHtml(size)}</button>`; }).join("") || `<span class="muted">Belum ada ukuran</span>`}</div>
            <p class="size-stock-info" data-size-stock="${escapeHtml(product.id)}">${selectedSize ? `Stok ${escapeHtml(selectedSize)}: ${selectedStock} pcs` : "Pilih ukuran"}</p>
          </div>` : `<p class="muted">${outOfStock ? "Stok habis" : product.stock === null ? "Stok tidak dibatasi" : `Stok: ${product.stock}`}</p>`}
        <button class="primary full ${outOfStock ? "out-of-stock-button" : ""}" type="button" data-add="${product.id}" ${noApparelSizes || outOfStock ? "disabled" : ""}>${outOfStock ? "Stok Habis" : "Tambah ke Keranjang"}</button>
      </div>
    </article>`;
}

function productAvailableStock(product, size = null) {
  return isApparel(product) ? Number(product.sizeStocks?.[size] || 0) : product.stock;
}

function renderProductDetail(productId) {
  const host = $("productDetailPage");
  if (!host) return;
  const product = products.find(item => String(item.id) === String(productId));
  if (!product) {
    host.innerHTML = `<div class="product-detail-not-found"><p class="eyebrow">PRODUCT DETAIL</p><h1>Produk tidak ditemukan</h1><p class="muted">Produk mungkin sudah tidak aktif atau tautannya tidak tersedia.</p><a class="primary" href="#products">Kembali ke Produk</a></div>`;
    return;
  }

  const apparel = isApparel(product);
  const sizes = apparel ? (product.available_sizes || []) : [];
  const firstAvailable = sizes.find(size => Number(product.sizeStocks?.[size] || 0) > 0) || sizes[0] || "";
  const selectedSize = apparel ? (sizes.includes(product.selectedSize) ? product.selectedSize : firstAvailable) : null;
  if (apparel) product.selectedSize = selectedSize;
  const availableStock = productAvailableStock(product, selectedSize);
  const selectedPrice = Number(product.price || 0) + (apparel ? apparelExtraPrice(product, selectedSize) : 0);
  const unavailable = apparel ? (!sizes.length || availableStock <= 0) : product.stock === 0;
  const gallery = [product.image_url, ...(Array.isArray(product.gallery_images) ? product.gallery_images : [])]
    .map(safeMediaUrl).filter(Boolean);
  const detailText = String(product.detail_description || product.description || "Informasi detail produk akan segera ditambahkan.");
  const stockText = apparel
    ? (selectedSize ? `Stok ukuran ${escapeHtml(selectedSize)}: ${availableStock} pcs` : "Pilih ukuran terlebih dahulu")
    : (product.stock === null || product.stock === undefined ? "Stok tidak dibatasi" : `Stok tersedia: ${product.stock} pcs`);
  const maxAttr = availableStock === null || availableStock === undefined ? "" : `max="${Math.max(0, Number(availableStock))}"`;

  host.innerHTML = `
    <div class="product-detail-toolbar"><a class="product-detail-back" href="#products">← Kembali ke Produk</a><span class="eyebrow">ITABAKA COLLECTION</span></div>
    <div class="product-detail-layout">
      <div class="product-detail-gallery">
        <div class="product-detail-main-image" id="productDetailMainImageWrap">
          ${gallery[0] ? `<img id="productDetailMainImage" src="${escapeHtml(gallery[0])}" alt="${escapeHtml(product.name)}">` : `<div class="product-detail-image-placeholder">IMAGE</div>`}
        </div>
        ${gallery.length > 1 ? `<div class="product-detail-thumbnails">${gallery.map((url, index) => `<button type="button" class="product-detail-thumb ${index === 0 ? "selected" : ""}" data-detail-thumb="${index}" aria-label="Lihat foto ${index + 1}"><img src="${escapeHtml(url)}" alt="${escapeHtml(product.name)} – foto ${index + 1}" loading="lazy"></button>`).join("")}</div>` : ""}
      </div>
      <section class="product-detail-info">
        <h1>${escapeHtml(product.name)}</h1>
        <div class="product-detail-price" data-detail-price>${formatRupiah(selectedPrice)}</div>
        <p class="product-detail-stock" data-detail-stock>${stockText}</p>
        ${apparel ? `<div class="product-detail-size-picker"><strong>Pilih Ukuran</strong><div class="product-detail-size-options">${sizes.map(size => { const stock = Number(product.sizeStocks?.[size] || 0); return `<button type="button" class="product-detail-size ${size === selectedSize ? "selected" : ""}" data-detail-size="${escapeHtml(size)}" ${stock <= 0 ? "disabled" : ""}>${escapeHtml(size)}</button>`; }).join("") || `<span class="muted">Ukuran belum tersedia.</span>`}</div></div>` : ""}
        <div class="product-detail-quantity-wrap"><strong>Jumlah</strong><div class="product-detail-quantity"><button type="button" data-detail-quantity="-1" aria-label="Kurangi jumlah" ${unavailable ? "disabled" : ""}>−</button><input id="productDetailQuantity" type="number" min="1" ${maxAttr} step="1" value="1" inputmode="numeric" ${unavailable ? "disabled" : ""}><button type="button" data-detail-quantity="1" aria-label="Tambah jumlah" ${unavailable ? "disabled" : ""}>+</button></div></div>
        <div class="product-detail-actions"><button class="secondary" type="button" data-detail-add ${unavailable ? "disabled" : ""}>Tambah ke Keranjang</button><button class="primary" type="button" data-detail-buy ${unavailable ? "disabled" : ""}>Beli Sekarang</button></div>
        ${unavailable ? `<p class="product-detail-unavailable">${apparel && !sizes.length ? "Ukuran produk belum diatur." : "Stok produk sedang habis."}</p>` : ""}
        <div class="product-detail-description"><h2>Detail Produk</h2><div>${escapeHtml(detailText).replace(/\n/g, "<br>")}</div></div>
      </section>
    </div>`;
}

function renderProducts() {
  const merchandiseGrid = $("merchandiseGrid");
  const apparelGrid = $("apparelGrid");
  const query = ($("productSearch")?.value || "").trim().toLocaleLowerCase("id");
  const matches = products.filter(product => {
    const searchable = [product.name, product.description, product.code, product.category, product.apparel_type]
      .filter(Boolean).join(" ").toLocaleLowerCase("id");
    let categoryMatch = activeCategory === "ALL";
    if (!categoryMatch && activeCategory.startsWith("APPAREL:")) {
      const selectedType = activeCategory.slice("APPAREL:".length);
      categoryMatch = isApparel(product) && apparelTypeOf(product) === selectedType;
    } else if (!categoryMatch && activeCategory.startsWith("CATEGORY:")) {
      const selectedCategory = activeCategory.slice("CATEGORY:".length);
      categoryMatch = !isApparel(product) && normalizedCategory(product.category) === selectedCategory;
    }
    return searchable.includes(query) && categoryMatch;
  });
  const merchandise = matches.filter(product => !isApparel(product));
  const apparel = matches.filter(product => isApparel(product));
  if (merchandiseGrid) merchandiseGrid.innerHTML = merchandise.map(productCard).join("");
  if (apparelGrid) apparelGrid.innerHTML = apparel.map(productCard).join("");
  $("merchandiseSection")?.classList.toggle("hidden", merchandise.length === 0);
  $("apparelSection")?.classList.toggle("hidden", apparel.length === 0);
  $("noProductResults")?.classList.toggle("hidden", matches.length > 0);
  if ($("noProductResults")) $("noProductResults").textContent = query
    ? `Produk dengan kata kunci "${$("productSearch").value.trim()}" tidak ditemukan.`
    : "Belum ada produk pada kategori ini.";
  const filterHost = $("categoryFilters");
  if (filterHost) {
    const categories = productCategoryEntries();
    filterHost.innerHTML = `<button type="button" class="category-chip ${activeCategory === "ALL" ? "active" : ""}" data-category="ALL">Semua Produk</button>` +
      categories.map(item => `<button type="button" class="category-chip ${activeCategory === item.key ? "active" : ""}" data-category="${escapeHtml(item.key)}">${escapeHtml(item.label)}</button>`).join("");
    filterHost.querySelectorAll("[data-category]").forEach(button => button.addEventListener("click", () => {
      activeCategory = button.dataset.category;
      renderProducts();
    }));
  }
}

function addToCart(product, size = null, quantity = 1, options = {}) {
  if (!product) return false;
  if (isApparel(product) && !size) {
    if (options.notify !== false) showFloatingNotice("Pilih ukuran terlebih dahulu.", "error");
    return false;
  }
  const amount = Math.max(1, Math.floor(Number(quantity) || 1));
  const availableStock = productAvailableStock(product, size);
  if (availableStock === 0) {
    if (options.notify !== false) showFloatingNotice("Maaf, stok produk ini sedang habis.", "error");
    return false;
  }

  const cartKey = `${product.id}__${size || ""}`;
  const existing = cart.find(item => item.cartKey === cartKey);
  const nextQty = (existing?.qty || 0) + amount;

  if (availableStock !== null && availableStock !== undefined && nextQty > availableStock) {
    if (options.notify !== false) showFloatingNotice("Jumlah di keranjang sudah mencapai batas stok.", "error");
    return false;
  }

  const itemPrice = Number(product.price || 0) + (isApparel(product) ? apparelExtraPrice(product, size) : 0);
  if (existing) existing.qty = nextQty;
  else cart.push({ ...product, price: itemPrice, basePrice: Number(product.price || 0), sizeExtraPrice: itemPrice - Number(product.price || 0), qty: amount, size, cartKey });

  saveCart();
  renderCart(cartKey);
  if (options.notify !== false) showFloatingNotice(`${product.name}${size ? ` (${size})` : ""} berhasil ditambahkan ke keranjang.`, "success");
  return true;
}

function changeQty(cartKey, delta) {
  const item = cart.find(entry => entry.cartKey === cartKey);
  if (!item) return;

  item.qty += delta;
  if (item.qty <= 0) {
    cart = cart.filter(entry => entry.cartKey !== cartKey);
  } else {
    const product = products.find(entry => entry.id === item.id);
    const availableStock = product && isApparel(product) ? Number(product.sizeStocks?.[item.size] || 0) : product?.stock;
    if (availableStock !== null && availableStock !== undefined && item.qty > availableStock) item.qty = availableStock;
  }
  saveCart();
  renderCart();
}

function removeFromCart(cartKey) {
  cart = cart.filter(item => item.cartKey !== cartKey);
  saveCart();
  renderCart();
}

function openCart() {
  renderCart();
  const modal = $("cartModal");
  modal?.classList.remove("hidden");
  modal?.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  const panel = modal?.querySelector(".cart-modal-card");
  if (panel) {
    panel.classList.remove("cart-modal-opening");
    void panel.offsetWidth;
    panel.classList.add("cart-modal-opening");
  }
}

function closeCart() {
  $("cartModal")?.classList.add("hidden");
  $("cartModal")?.setAttribute("aria-hidden", "true");
  document.body.classList.remove("modal-open");
}

function renderCart(addedCartKey = null) {
  const count = cart.reduce((sum, item) => sum + item.qty, 0);
  const countBadge = $("cartCount");
  countBadge.textContent = String(count);
  countBadge.classList.remove("cart-count-bump");
  if (count > 0) {
    void countBadge.offsetWidth;
    countBadge.classList.add("cart-count-bump");
  }

  $("cartTotal").textContent = formatRupiah(cartTotal());
  $("checkoutButton").disabled = !cart.length;
  $("cartItems").innerHTML = cart.length
    ? cart.map(item => `
      <div class="cart-line ${addedCartKey === item.cartKey ? "cart-line-added" : ""}">
        <div class="cart-line-main">
          <div class="cart-line-image">${item.image_url ? `<img src="${escapeHtml(item.image_url)}" alt="">` : ""}</div>
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            ${item.size ? `<div class="muted small">Ukuran: ${escapeHtml(item.size)}</div>` : ""}
            <div class="muted small">${formatRupiah(item.price)} / item</div>
          </div>
        </div>
        <div class="cart-line-side">
          <strong>${formatRupiah(item.price * item.qty)}</strong>
          <div class="quantity-controls">
            <button type="button" data-minus="${encodeURIComponent(item.cartKey)}">−</button>
            <span>${item.qty}</span>
            <button type="button" data-plus="${encodeURIComponent(item.cartKey)}">+</button>
            <button class="remove" type="button" data-remove="${encodeURIComponent(item.cartKey)}">Hapus</button>
          </div>
        </div>
      </div>`).join("")
    : `<div class="empty-cart"><strong>Keranjang masih kosong.</strong><p class="muted">Pilih produk terlebih dahulu, lalu buka keranjang untuk checkout.</p><button class="primary" type="button" id="emptyCartBrowse">Lihat Produk</button></div>`;

  document.querySelectorAll("[data-minus]").forEach(button => {
    button.onclick = () => changeQty(decodeURIComponent(button.dataset.minus), -1);
  });
  document.querySelectorAll("[data-plus]").forEach(button => {
    button.onclick = () => changeQty(decodeURIComponent(button.dataset.plus), 1);
  });
  document.querySelectorAll("[data-remove]").forEach(button => {
    button.onclick = () => removeFromCart(decodeURIComponent(button.dataset.remove));
  });
  $("emptyCartBrowse")?.addEventListener("click", () => {
    closeCart();
    if (location.hash !== "#products") {
      window.location.hash = "products";
    } else {
      renderRoute();
    }
  });
}

function goToCheckout() {
  if (!cart.length) return showFloatingNotice("Keranjang masih kosong. Tambahkan produk terlebih dahulu.", "error");
  saveCart();
  saveSettings();
  window.location.href = "checkout.html";
}

app.innerHTML = `
<header class="topbar">
  <div class="brand-wrap">
    <a class="brand-menu-button" href="#home" aria-label="Itabaka — Home">
      <span class="brand-menu-logo"><span class="brand" id="siteName">ITABAKA</span></span>
      <span class="brand-menu-caption"><span class="muted brand-subtitle" id="siteTitle">Pre-Order CF24</span></span>
    </a>
    <button class="mobile-nav-trigger" id="menuToggle" type="button" aria-label="Buka menu navigasi" aria-expanded="false" title="Buka menu navigasi">
      <span aria-hidden="true"><i></i><i></i><i></i></span>
    </button>
  </div>
  <nav class="top-nav-links" aria-label="Navigasi utama">
    <a class="top-nav-link" href="#home">Home</a>
    <div class="top-nav-products">
      <a class="top-nav-link top-nav-products-link" href="#products" aria-haspopup="true">Products</a>
      <div class="top-nav-dropdown" id="topNavCategories" aria-label="Kategori produk"></div>
    </div>
    <a class="top-nav-link" href="#page-itazaki-akane-info">Itazaki Akane Info</a>
    <a class="top-nav-link" href="#page-itasha-faqs">Itasha FAQs</a>
    <a class="top-nav-link" href="#page-about-us">Tentang Kami</a>
  </nav>
  <div class="catalog-header-actions"><button class="secondary cart-trigger" id="cartButton" type="button">Keranjang <span id="cartCount">0</span></button></div>
</header>
<div class="nav-drawer-backdrop hidden" id="navBackdrop"></div>
<aside class="nav-drawer" id="navDrawer" aria-hidden="true" aria-label="Menu navigasi">
  <div class="nav-drawer-head"><strong>MENU</strong><button class="icon-button" id="menuClose" type="button" aria-label="Tutup menu">×</button></div>
  <nav class="nav-drawer-links">
    <a href="#home" data-nav-close>Home</a>
    <div class="nav-products-group">
      <div class="nav-products-heading"><a href="#products" data-nav-close>Products</a><button class="nav-products-toggle" id="drawerProductsToggle" type="button" aria-label="Tampilkan kategori produk" aria-expanded="false"><span aria-hidden="true">⌄</span></button></div>
      <div id="drawerCategories" class="nav-subcategories" hidden></div>
    </div>
    <a href="#page-itazaki-akane-info" data-nav-close>Itazaki Akane Info</a>
    <a href="#page-itasha-faqs" data-nav-close>Itasha FAQs</a>
    <a href="#page-about-us" data-nav-close>Tentang Kami</a>
  </nav>
  <p class="nav-drawer-foot">Itabaka · Official Store</p>
</aside>
<main>
  <section class="hero hero-store route-home" id="home" data-route="home" data-reveal>
    <div class="hero-store-bg is-visible" aria-hidden="true"></div><div class="hero-store-bg" aria-hidden="true"></div>
    <div class="hero-store-content"><p class="eyebrow">ITABAKA OFFICIAL STORE</p>
      <h1 id="heroTitle">Merchandise untuk setiap cerita.</h1>
      <p class="muted" id="heroDescription">Temukan koleksi dan merchandise pilihan dari Itabaka.</p>
      <a class="primary hero-button" href="#products">Explore Products <span aria-hidden="true">↗</span></a>
    </div>
    <div class="hero-store-index"><span>01</span><span>COLLECTION</span></div>
  </section>
  <section class="section container home-section route-home" id="featuredSection" data-route="home">
    <div class="section-head"><div><p class="eyebrow">CURATED FOR YOU</p><h2>Featured Products</h2></div><a class="text-link" href="#products">View all ↗</a></div>
    <div id="featuredGrid" class="grid home-product-grid"></div>
  </section>
  <section class="section container home-section route-home arrivals-section" data-route="home" data-reveal>
    <div class="section-head"><div><p class="eyebrow">FRESH FROM ITABAKA</p><h2>New Arrivals</h2></div><div class="carousel-controls"><button type="button" class="secondary carousel-arrow" data-slide="prev" data-target="newArrivalsTrack" aria-label="Produk sebelumnya">←</button><button type="button" class="secondary carousel-arrow" data-slide="next" data-target="newArrivalsTrack" aria-label="Produk berikutnya">→</button><a class="text-link" href="#products">Explore all ↗</a></div></div>
    <div id="newArrivalsTrack" class="product-carousel-track arrivals-track"></div>
  </section>
  <section class="section container home-section route-home categories-section" data-route="home" data-reveal>
    <div class="section-head"><div><p class="eyebrow">FIND YOUR FAVORITE</p><h2>Explore Categories</h2></div></div>
    <div id="homeCategories" class="category-showcases"></div>
  </section>
  <section class="section container route-products" id="products" data-route="products" data-reveal>
    <div class="section-head"><div><p class="eyebrow">THE COLLECTION</p><h2>Products</h2><p class="muted">Jelajahi semua koleksi Itabaka.</p></div></div>
    <div id="notice"></div>
    <label class="product-search-wrap" for="productSearch"><span>Cari Produk</span>
      <input id="productSearch" class="product-search" type="search" placeholder="Cari nama produk, deskripsi, atau kode..." autocomplete="off">
    </label>
    <div id="categoryFilters" class="category-filters"></div>
    <section class="catalog-group" id="merchandiseSection"><h3 class="catalog-group-title">Merchandise</h3><div id="merchandiseGrid" class="grid"></div></section>
    <section class="catalog-group" id="apparelSection"><h3 class="catalog-group-title">Apparel</h3><div id="apparelGrid" class="grid"></div></section>
    <div id="noProductResults" class="card form-card hidden"></div>
  </section>
  <section class="service-promo container route-home" data-route="home" data-reveal>
    <div><p class="eyebrow">BEYOND MERCHANDISE</p><h2>Design, Print & Wrap Services</h2><p>Wujudkan ide visualmu bersama layanan kreatif Itabaka.</p></div>
    <a class="secondary" href="#page-design-print-and-wrap-services">Discover Services ↗</a>
  </section>
  <section class="section container route-home about-home service-promo" data-route="home" data-reveal><div><p class="eyebrow">ITABAKA</p><h2>About Itabaka</h2><p>Kenali Itabaka dan cerita di balik setiap koleksi kami.</p></div><a class="secondary" href="#page-about-us">Discover Our Story ↗</a></section>
  <section id="productDetailPage" class="product-detail-page route-hidden" data-route="detail" data-reveal aria-live="polite"></section>
  <div id="informationPages" class="route-information"></div>
</main>
<div id="floatingNotice" class="floating-notice" role="status" aria-live="polite"></div>
<div class="modal hidden" id="cartModal" aria-hidden="true">
  <div class="modal-backdrop" data-close-cart="true"></div>
  <div class="cart-modal-card" role="dialog" aria-modal="true" aria-labelledby="cartTitle">
    <div class="modal-header"><div><p class="eyebrow">CART</p><h2 id="cartTitle">Keranjang</h2></div><button class="icon-button" id="closeCart" type="button" aria-label="Tutup">×</button></div>
    <div id="cartItems" class="cart-items"></div><div class="cart-total"><span>Total</span><strong id="cartTotal">Rp0</strong></div>
    <div class="cart-actions"><button class="secondary" id="continueShopping" type="button">Lanjut Belanja</button><button class="primary" id="checkoutButton" type="button">Checkout →</button></div>
  </div>
</div>
<footer class="footer">Itabaka Devs Team · ©2026</footer>
`;

$("productSearch").addEventListener("input", () => {
  renderProducts();
  window.clearTimeout(searchTrackingTimer);
  const term = $("productSearch").value.trim();
  if (term.length >= 2) searchTrackingTimer = window.setTimeout(async () => {
    await supabase.from("product_search_events").insert({ search_term: term.slice(0, 120) });
  }, 650);
});
document.addEventListener("click", async event => {
  const sizeButton = event.target.closest("[data-size-option]");
  if (sizeButton) {
    const product = products.find(item => item.id === sizeButton.dataset.sizeOption);
    if (product) {
      product.selectedSize = sizeButton.dataset.sizeValue;
      const card = sizeButton.closest(".product-card");
      card?.querySelectorAll("[data-size-option]").forEach(button => button.classList.toggle("selected", button === sizeButton));
      const stock = Number(product.sizeStocks?.[product.selectedSize] || 0);
      const selectedPrice = Number(product.price || 0) + apparelExtraPrice(product, product.selectedSize);
      const priceInfo = card?.querySelector(`[data-size-price="${product.id}"]`);
      if (priceInfo) priceInfo.textContent = formatRupiah(selectedPrice);
      const info = card?.querySelector(`[data-size-stock="${product.id}"]`);
      if (info) info.textContent = `Stok ${product.selectedSize}: ${stock} pcs`;
      const add = card?.querySelector(`[data-add="${product.id}"]`);
      if (add) { add.disabled = stock <= 0; add.textContent = stock <= 0 ? "Stok Habis" : "Tambah ke Keranjang"; add.classList.toggle("out-of-stock-button", stock <= 0); }
    }
    return;
  }
  const addButton = event.target.closest("[data-add]");
  if (addButton) {
    const product = products.find(item => item.id === addButton.dataset.add);
    const size = isApparel(product)
      ? product?.selectedSize || product?.available_sizes?.find(value => Number(product.sizeStocks?.[value] || 0) > 0) || null
      : null;
    addToCart(product, size);
  }

  const detailLink = event.target.closest("[data-product-detail-link]");
  if (detailLink) {
    const detailCard = detailLink.closest(".product-card[data-product-id]");
    const productId = detailCard?.dataset.productId || decodeURIComponent(detailLink.getAttribute("href")?.replace(/^#product\//, "") || "");
    if (productId) supabase.from("product_view_events").insert({ product_id: productId, search_term: ($("productSearch")?.value || "").trim().slice(0, 120) || null });
  }

  const detailSize = event.target.closest("[data-detail-size]");
  if (detailSize) {
    const product = products.find(item => String(item.id) === String(decodeURIComponent(location.hash.replace(/^#product\//, ""))));
    if (product) { product.selectedSize = detailSize.dataset.detailSize; renderProductDetail(product.id); }
    return;
  }

  const detailThumb = event.target.closest("[data-detail-thumb]");
  if (detailThumb) {
    const galleryProductId = decodeURIComponent(location.hash.replace(/^#product\//, ""));
    const product = products.find(item => String(item.id) === String(galleryProductId));
    const gallery = product ? [product.image_url, ...(Array.isArray(product.gallery_images) ? product.gallery_images : [])].map(safeMediaUrl).filter(Boolean) : [];
    const image = $("productDetailMainImage");
    const index = Number(detailThumb.dataset.detailThumb);
    if (image && gallery[index]) image.src = gallery[index];
    detailThumb.parentElement?.querySelectorAll("[data-detail-thumb]").forEach(button => button.classList.toggle("selected", button === detailThumb));
    return;
  }

  const detailQtyButton = event.target.closest("[data-detail-quantity]");
  if (detailQtyButton) {
    const input = $("productDetailQuantity");
    if (!input || input.disabled) return;
    const max = input.max ? Number(input.max) : Infinity;
    input.value = String(Math.min(max, Math.max(1, (Number(input.value) || 1) + Number(detailQtyButton.dataset.detailQuantity))));
    return;
  }

  const detailAction = event.target.closest("[data-detail-add], [data-detail-buy]");
  if (detailAction) {
    const productId = decodeURIComponent(location.hash.replace(/^#product\//, ""));
    const product = products.find(item => String(item.id) === String(productId));
    if (!product) return;
    const size = isApparel(product) ? product.selectedSize || null : null;
    const quantityInput = $("productDetailQuantity");
    const quantity = Math.max(1, Math.floor(Number(quantityInput?.value) || 1));
    if (detailAction.hasAttribute("data-detail-buy")) {
      const added = addToCart(product, size, quantity, { notify: false });
      if (added) goToCheckout();
      else showFloatingNotice("Periksa kembali ukuran, jumlah, dan stok sebelum melanjutkan.", "error");
    } else {
      addToCart(product, size, quantity);
    }
    return;
  }

  const card = event.target.closest(".product-card[data-product-id]");
  if (card && !event.target.closest("select,button,input,a")) {
    const product = products.find(item => String(item.id) === String(card.dataset.productId));
    if (product) location.hash = `product/${encodeURIComponent(product.id)}`;
    await supabase.from("product_view_events").insert({ product_id: card.dataset.productId, search_term: ($("productSearch")?.value || "").trim().slice(0, 120) || null });
  }
});
const openMenu = () => {
  $("navDrawer").classList.add("is-open");
  $("navBackdrop").classList.remove("hidden");
  $("menuToggle").setAttribute("aria-expanded", "true");
  $("navDrawer").setAttribute("aria-hidden", "false");
  document.body.classList.add("nav-open");
};
const closeMenu = () => {
  $("navDrawer").classList.remove("is-open");
  $("navBackdrop").classList.add("hidden");
  $("menuToggle").setAttribute("aria-expanded", "false");
  $("navDrawer").setAttribute("aria-hidden", "true");
  document.body.classList.remove("nav-open");
};
$("menuToggle").addEventListener("click", openMenu);
$("menuClose").addEventListener("click", closeMenu);
$("navBackdrop").addEventListener("click", closeMenu);
document.querySelectorAll("[data-nav-close]").forEach(link => link.addEventListener("click", closeMenu));
window.addEventListener("hashchange", renderRoute);
$("homeCategories").addEventListener("click", event => {
  const link = event.target.closest("[data-category-link]");
  if (!link) return;
  activeCategory = link.dataset.categoryLink;
  renderProducts();
  window.location.hash = "products";
});
document.addEventListener("click", event => {
  const arrow = event.target.closest("[data-slide][data-target]");
  if (!arrow) return;
  const track = $(arrow.dataset.target);
  if (!track) return;
  const card = track.querySelector(".product-card");
  const step = card ? card.getBoundingClientRect().width + 14 : track.clientWidth * .8;
  track.scrollBy({ left: (arrow.dataset.slide === "next" ? 1 : -1) * step, behavior: "smooth" });
});
$("drawerProductsToggle").addEventListener("click", () => {
  const categories = $("drawerCategories");
  const toggle = $("drawerProductsToggle");
  const expanded = toggle.getAttribute("aria-expanded") === "true";
  toggle.setAttribute("aria-expanded", String(!expanded));
  toggle.setAttribute("aria-label", expanded ? "Tampilkan kategori produk" : "Sembunyikan kategori produk");
  categories.hidden = expanded;
});
$("drawerCategories").addEventListener("click", event => {
  const button = event.target.closest("[data-drawer-category]");
  if (!button) return;
  activeCategory = button.dataset.drawerCategory;
  renderProducts(); closeMenu();
  window.location.hash = "products";
});
$("cartButton").addEventListener("click", openCart);
$("closeCart").addEventListener("click", closeCart);
$("continueShopping").addEventListener("click", closeCart);
$("checkoutButton").addEventListener("click", goToCheckout);
$("cartModal").addEventListener("click", event => {
  if (event.target.dataset.closeCart === "true") closeCart();
});
$("cartModal").querySelector(".cart-modal-card")?.addEventListener("animationend", event => {
  if (event.animationName === "cartPanelEnter") event.currentTarget.classList.remove("cart-modal-opening");
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !$("cartModal").classList.contains("hidden")) closeCart();
  if (event.key === "Escape" && $("navDrawer").classList.contains("is-open")) closeMenu();
});

await Promise.all([loadSettings(), loadProducts(), loadSitePages(), loadHeroSlides()]);
renderHeroSlider();
renderRoute();
refreshRevealObserver();
renderCart();
const drawerCategories = $("drawerCategories");
if (drawerCategories) drawerCategories.innerHTML = productCategoryEntries().map(item => `<button type="button" data-drawer-category="${escapeHtml(item.key)}">${escapeHtml(item.label)}</button>`).join("");
const topNavCategories = $("topNavCategories");
if (topNavCategories) {
  topNavCategories.innerHTML = productCategoryEntries().map(item => `<button type="button" data-topnav-category="${escapeHtml(item.key)}"><span>${escapeHtml(item.label)}</span><small>${Number(item.count || 0)}</small></button>`).join("");
  topNavCategories.addEventListener("click", event => {
    const button = event.target.closest("[data-topnav-category]");
    if (!button) return;
    activeCategory = button.dataset.topnavCategory;
    renderProducts();
    window.location.hash = "products";
  });
}

// Keep the customer navigation comfortable on narrow screens.
const headerStyle = document.createElement("style");
headerStyle.textContent = `.catalog-header-actions{display:flex;align-items:center;gap:9px}@media(max-width:520px){.catalog-header-actions{gap:6px}.cart-trigger{padding:9px 10px;font-size:12px}}`;
document.head.append(headerStyle);
