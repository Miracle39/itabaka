import "./styles.css";
import { supabase } from "./lib/supabase.js";
import { escapeHtml, formatDate, formatRupiah } from "./lib/format.js";
import { loadMidtransSnap, launchMidtransSnap, requestMidtransTransaction } from "./lib/midtrans.js";

const app = document.querySelector("#app");
const CART_KEY = "itabaka_cart_v2";
const SETTINGS_KEY = "itabaka_settings_v1";
const DRAFT_KEY = "itabaka_checkout_draft_v1";
const MIDTRANS_PENDING_KEY = "itabaka_midtrans_pending_order_v1";

let cart = readSession(CART_KEY) || [];
let settings = {
  site_name: "Itabaka",
  site_title: "Pre-Order CF24",
  qris_image_url: null,
  bca_account_name: "",
  bca_account_number: "",
  dp_percentage: 50,
  full_payment_enabled: true,
  midtrans_enabled: false
};
let currentStep = 1;
let promoState = { code: "", valid: false, discount_amount: 0, member_name: "" };
let pendingMidtransPayload = readSession(MIDTRANS_PENDING_KEY);
let midtransBusy = false;

const $ = id => document.getElementById(id);
const total = () => cart.reduce((sum, item) => sum + Number(item.price) * item.qty, 0);

function readSession(key) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeSession(key, value) {
  sessionStorage.setItem(key, JSON.stringify(value));
}

function showNotice(message, type = "") {
  $("notice").innerHTML = `<div class="notice ${type}">${escapeHtml(message)}</div>`;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function finalTotal() {
  return Math.max(0, total() - Number(promoState.discount_amount || 0));
}

function showPromoPopup(message, type = "success") {
  const root = $("promoPopupRoot");
  if (!root) return;
  root.innerHTML = `<div class="promo-popup-backdrop"><section class="promo-popup-card ${type}" role="dialog" aria-modal="true" aria-labelledby="promoPopupTitle"><h3 id="promoPopupTitle">${type === "success" ? "Promo berhasil" : "Promo tidak dapat digunakan"}</h3><p>${escapeHtml(message)}</p><button class="primary" id="closePromoPopup" type="button">Mengerti</button></section></div>`;
  const close = () => root.replaceChildren();
  $("closePromoPopup").onclick = close;
  root.querySelector(".promo-popup-backdrop").addEventListener("click", event => { if (event.target.classList.contains("promo-popup-backdrop")) close(); });
}

function paymentDue() {
  const totalAmount = finalTotal();
  return totalAmount;
}

function loadSettingsFromSession() {
  const cached = readSession(SETTINGS_KEY);
  if (cached) settings = { ...settings, ...cached };
}

async function refreshSettings() {
  const { data, error } = await supabase
    .from("site_settings")
    .select("site_name,site_title,qris_image_url,bca_account_name,bca_account_number,dp_percentage,full_payment_enabled,midtrans_enabled")
    .eq("id", 1)
    .maybeSingle();

  if (!error && data) {
    settings = { ...settings, ...data };
    writeSession(SETTINGS_KEY, settings);
  }
}

function renderShell() {
  app.innerHTML = `
  <style>
    .field-feedback{display:block;color:#b91c1c;font-size:12px;font-weight:600;line-height:1.4;margin:5px 0 0}
    .field-feedback.hidden{display:none!important}
    .shipping-address-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    .shipping-address-fields label:last-child{grid-column:1 / -1;max-width:220px}
    @media(max-width:600px){.shipping-address-fields{grid-template-columns:1fr}.shipping-address-fields label:last-child{grid-column:auto;max-width:none}}
    .promo-entry-card{border:1px solid #e6e6e6;border-radius:14px;padding:16px;margin:16px 0;background:#fcfcfc}
    .promo-entry-card h3{margin:0 0 5px;font-size:15px}
    .promo-entry-row{display:flex;gap:9px;margin-top:10px}
    .promo-entry-row input{flex:1;min-width:0;text-transform:uppercase}
    .promo-feedback{font-size:12px;margin-top:8px;color:#666}
    .promo-feedback.success{color:#16713a;font-weight:700}
    .promo-feedback.error{color:#b42318;font-weight:700}
    @media(max-width:520px){.promo-entry-row{flex-direction:column}.promo-entry-row button{width:100%}}
    .promo-popup-backdrop{position:fixed;inset:0;background:rgba(15,15,15,.48);display:grid;place-items:center;padding:18px;z-index:9999}
    .promo-popup-card{width:min(390px,100%);background:#fff;border-radius:18px;padding:23px;box-shadow:0 25px 80px rgba(0,0,0,.22)}
    .promo-popup-card h3{margin:0 0 8px;font-size:18px}.promo-popup-card p{color:#555;line-height:1.55;margin:0 0 18px}.promo-popup-card.success h3{color:#16713a}.promo-popup-card.error h3{color:#b42318}
    .promo-popup-card button{width:100%}
  </style>
  <header class="topbar">
    <a class="brand-link" href="index.html">← Kembali ke Produk</a>
    <div class="checkout-brand">
      <strong>${escapeHtml(settings.site_name || "Itabaka")}</strong>
      <span class="muted">Checkout</span>
    </div>
  </header>

  <main>
    <section class="checkout-page container">
      <div class="checkout-page-head">
        <div>
          <p class="eyebrow">CHECKOUT</p>
          <h1>Selesaikan Pesanan</h1>
          <p class="muted">Isi data pemesan terlebih dahulu, kemudian lanjut ke pembayaran.</p>
        </div>
      </div>

      <div id="notice"></div>
      <div id="promoPopupRoot"></div>

      <div class="stepper">
        <div class="step active" data-step-indicator="1"><span>1</span><strong>Data Pemesan</strong></div>
        <div class="step-line"></div>
        <div class="step" data-step-indicator="2"><span>2</span><strong>Pembayaran</strong></div>
      </div>

      <div class="checkout-page-grid">
        <form id="checkoutForm" class="card form-card" novalidate>
          <section class="checkout-step-panel" data-panel="1">
            <div class="panel-title">
              <span class="panel-number">1</span>
              <div><h2>Data Pemesan</h2><p class="muted small">Data ini dipakai untuk konfirmasi dan invoice.</p></div>
            </div>

            <label>Nama
              <input id="customerName" type="text" required maxlength="120" autocomplete="name" placeholder="Nama lengkap" aria-describedby="customerNameFeedback">
              <small id="customerNameFeedback" class="field-feedback hidden" role="alert" aria-live="polite">Nama hanya boleh berisi huruf dan spasi.</small>
            </label>
            <label>Email<input id="customerEmail" type="email" maxlength="160" autocomplete="email" placeholder="nama@email.com"></label>
            <label>Nomor HP
              <input id="customerPhone" type="tel" inputmode="numeric" pattern="[0-9]{8,15}" required maxlength="15" autocomplete="tel" placeholder="08xxxxxxxxxx" aria-describedby="customerPhoneFeedback">
              <small id="customerPhoneFeedback" class="field-feedback hidden" role="alert" aria-live="polite">Nomor HP hanya boleh berisi angka.</small>
            </label>
            <label>
              Pilihan Pengambilan / Pengiriman
              <select id="deliveryMethod">
                <option value="BOOTH_CF24">Ambil di Booth CF24</option>
                <option value="SHIP_TO_ADDRESS">Dikirim ke Alamat</option>
              </select>
            </label>

            <div id="addressFieldWrap" class="hidden">
              <label>Alamat Lengkap
                <textarea id="customerAddress" maxlength="300" rows="4" autocomplete="street-address" placeholder="Nama jalan, nomor rumah, RT/RW, kelurahan, kecamatan, patokan"></textarea>
              </label>
              <div class="shipping-address-fields">
                <label>Kota / Kabupaten
                  <input id="customerCity" type="text" maxlength="60" autocomplete="address-level2" placeholder="Contoh: Bandung">
                </label>
                <label>Provinsi
                  <input id="customerProvince" type="text" maxlength="60" autocomplete="address-level1" placeholder="Contoh: Jawa Barat">
                </label>
                <label>Kode Pos
                  <input id="customerPostalCode" type="text" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="postal-code" placeholder="5 digit kode pos">
                </label>
              </div>
            </div>

            <div class="step-actions end">
              <button class="primary" id="toPayment" type="button">Lanjut ke Pembayaran →</button>
            </div>
          </section>

          <section class="checkout-step-panel hidden" data-panel="2">
            <div class="panel-title">
              <span class="panel-number">2</span>
              <div><h2>Pembayaran</h2><p id="paymentPanelDescription" class="muted small">Bayar sesuai nominal, lalu upload bukti pembayaran.</p></div>
            </div>

            <input id="paymentPlan" type="hidden" value="FULL">
            <div id="fullPaymentUnavailable" class="notice error hidden">Pilihan Full Payment sedang dinonaktifkan oleh admin. Silakan hubungi admin untuk informasi pembayaran.</div>

            <label id="manualPaymentMethodWrap">
              Metode Pembayaran
              <select id="paymentMethod">
                <option value="QRIS">QRIS</option>
                <option value="BCA_TRANSFER">Transfer Bank blu by BCA Digital</option>
              </select>
            </label>

            <section id="promoEntryCard" class="promo-entry-card" aria-labelledby="promoHeading">
              <h3 id="promoHeading">Voucher</h3>
              <div class="promo-entry-row">
                <input id="promoCode" type="text" maxlength="20" autocomplete="off" placeholder="Voucher Dari Akane" aria-label="Kode promo member">
                <button id="applyPromo" class="secondary" type="button">Gunakan Kode</button>
              </div>
              <div id="promoFeedback" class="promo-feedback" aria-live="polite"></div>
            </section>

            <div id="paymentInfo" class="payment-box"></div>

            <div id="manualProofWrap">
              <label>Bukti Pembayaran
                <input id="paymentProofFile" type="file" accept="image/png,image/jpeg,image/webp,application/pdf">
              </label>
              <p class="muted small">PNG, JPG/JPEG, WEBP, atau PDF. Maksimal 2 MB.</p>
              <div id="paymentProofPreview" class="file-preview"></div>
            </div>

            <div class="step-actions between">
              <button class="secondary" id="backToData" type="button">← Kembali ke Data</button>
              <button class="primary" id="submitButton" type="submit">Konfirmasi & Buat PO</button>
            </div>
          </section>
        </form>

        <aside id="checkoutSummary" class="card summary-card checkout-summary-card hidden">
          <div class="summary-header"><h3>Ringkasan Pesanan</h3></div>
          <div id="summaryItems"></div>
          <div class="total-row"><span>Subtotal</span><strong id="subtotalAmount">Rp0</strong></div>
          <div class="total-row" id="promoDiscountRow" hidden><span>Voucher</span><strong id="promoDiscountAmount">-Rp0</strong></div>
          <div class="total-row"><span>Total Akhir</span><strong id="grandTotal">Rp0</strong></div>
          <div class="total-row"><span>Bayar sekarang</span><strong id="paymentDue">Rp0</strong></div>
          <p class="muted small">Pembayaran dilakukan secara Full Payment.</p>
        </aside>
      </div>
    </section>
  </main>

  <footer class="footer">Itabaka Devs Team · ©2026</footer>
  `;

  restoreDraft();
  syncDeliveryMethod();
  renderSummary();
  renderPaymentInfo();
}

function restoreDraft() {
  const draft = readSession(DRAFT_KEY);
  if (!draft) return;

  $("customerName").value = draft.customerName || "";
  $("customerEmail").value = draft.customerEmail || "";
  $("customerPhone").value = draft.customerPhone || "";
  $("deliveryMethod").value = draft.deliveryMethod || "BOOTH_CF24";
  $("customerAddress").value = draft.customerAddress || "";
  $("customerCity").value = draft.customerCity || "";
  $("customerProvince").value = draft.customerProvince || "";
  $("customerPostalCode").value = draft.customerPostalCode || "";
  $("paymentPlan").value = "FULL";
  $("paymentMethod").value = draft.paymentMethod || "QRIS";
  $("promoCode").value = draft.promoCode || "";
}

function saveDraft() {
  writeSession(DRAFT_KEY, {
    customerName: $("customerName").value,
    customerEmail: $("customerEmail").value,
    customerPhone: $("customerPhone").value,
    deliveryMethod: $("deliveryMethod").value,
    customerAddress: $("customerAddress").value,
    customerCity: $("customerCity").value,
    customerProvince: $("customerProvince").value,
    customerPostalCode: $("customerPostalCode").value,
    paymentPlan: "FULL",
    paymentMethod: $("paymentMethod").value,
    promoCode: $("promoCode")?.value || ""
  });
}

function renderSummary() {
  $("subtotalAmount").textContent = formatRupiah(total());
  $("grandTotal").textContent = formatRupiah(finalTotal());
  $("paymentDue").textContent = formatRupiah(paymentDue());
  const discountRow = $("promoDiscountRow");
const showVoucher = promoState.valid && promoState.discount_amount > 0;

if (discountRow) {
  discountRow.hidden = !showVoucher;
  discountRow.style.display = showVoucher ? "flex" : "none";
}
  if (discountRow) discountRow.hidden = !(promoState.valid && promoState.discount_amount > 0);
  if ($("promoDiscountAmount")) $("promoDiscountAmount").textContent = `-${formatRupiah(promoState.discount_amount)}`;

  $("summaryItems").innerHTML = cart.length
    ? cart.map(item => `
      <div class="summary-line">
        <div>
          <strong>${escapeHtml(item.name)}</strong>
          ${item.size ? `<div class="muted small">Ukuran: ${escapeHtml(item.size)}</div>` : ""}
          <div class="muted small">${item.qty} × ${formatRupiah(item.price)}</div>
        </div>
        <strong>${formatRupiah(item.price * item.qty)}</strong>
      </div>
    `).join("")
    : `<p class="muted">Keranjang kosong.</p>`;
}

function setStep(step) {
  currentStep = step;

  document.querySelectorAll("[data-panel]").forEach(panel => {
    panel.classList.toggle("hidden", Number(panel.dataset.panel) !== step);
  });

  document.querySelectorAll("[data-step-indicator]").forEach(indicator => {
    const number = Number(indicator.dataset.stepIndicator);
    indicator.classList.toggle("active", number === step);
    indicator.classList.toggle("done", number < step);
  });

  const checkoutSummary = $("checkoutSummary");
  if (checkoutSummary) {
    checkoutSummary.classList.toggle("hidden", step !== 2);
  }

  if (step === 2) {
    renderPaymentInfo();
    const disabled = settings.full_payment_enabled === false;
    $("fullPaymentUnavailable")?.classList.toggle("hidden", !disabled);
    $("submitButton").disabled = disabled;
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function setFieldFeedback(id, message) {
  const feedback = $(id);
  if (!feedback) return;
  feedback.textContent = message;
  feedback.classList.toggle("hidden", !message);
}

function validateCustomerData() {
  const name = $("customerName").value.trim();
  const email = $("customerEmail").value.trim();
  const phone = $("customerPhone").value.trim();
  const method = $("deliveryMethod").value;
  const address = $("customerAddress").value.trim();
  const city = $("customerCity").value.trim();
  const province = $("customerProvince").value.trim();
  const postalCode = $("customerPostalCode").value.trim();

  if (!name) {
    setFieldFeedback("customerNameFeedback", "Nama wajib diisi.");
    return "Nama wajib diisi.";
  }
  if (!/^[\p{L}\p{M} ]+$/u.test(name)) {
    setFieldFeedback("customerNameFeedback", "Nama hanya boleh berisi huruf dan spasi.");
    return "Nama hanya boleh berisi huruf dan spasi.";
  }
  setFieldFeedback("customerNameFeedback", "");

  if (!email) return "Email wajib diisi.";
  if (!/^\S+@\S+\.\S+$/.test(email)) return "Format email belum benar.";
  if (!phone) {
    setFieldFeedback("customerPhoneFeedback", "Nomor HP wajib diisi.");
    return "Nomor HP wajib diisi.";
  }
  if (!/^[0-9]{8,15}$/.test(phone)) {
    setFieldFeedback("customerPhoneFeedback", "Nomor HP harus 8–15 digit angka.");
    return "Nomor HP harus 8–15 digit angka.";
  }
  setFieldFeedback("customerPhoneFeedback", "");
  if (method === "SHIP_TO_ADDRESS") {
    if (!address) return "Alamat lengkap wajib diisi.";
    if (!city) return "Kota atau Kabupaten wajib diisi.";
    if (!province) return "Provinsi wajib diisi.";
    if (!/^[0-9]{5}$/.test(postalCode)) return "Kode Pos harus terdiri dari 5 digit angka.";
  }
  return "";
}

function syncPaymentProviderControls() {
  const useMidtrans = settings.midtrans_enabled === true;
  $("manualPaymentMethodWrap")?.classList.toggle("hidden", useMidtrans);
  $("manualProofWrap")?.classList.toggle("hidden", useMidtrans);
  const description = $("paymentPanelDescription");
  if (description) description.textContent = useMidtrans
    ? "Pilih pembayaran melalui Midtrans setelah invoice dibuat."
    : "Bayar sesuai nominal, lalu upload bukti pembayaran.";
}

function renderPaymentInfo() {
  const due = paymentDue();
  const payableTotal = finalTotal();
  const planLabel = "Full Payment";

  if (settings.midtrans_enabled === true) {
    $("paymentInfo").innerHTML = `
      <strong>${escapeHtml(planLabel)} melalui Midtrans</strong>
      <p class="small">Total setelah diskon: <strong>${formatRupiah(payableTotal)}</strong></p>
      <p class="small">Bayar sekarang: <strong>${formatRupiah(due)}</strong></p>
      <p class="small">Setelah pesanan dibuat, kamu akan masuk ke invoice Itabaka. Tekan tombol pembayaran untuk memilih QRIS, Virtual Account, atau e-wallet yang tersedia di Midtrans.</p>
      <p class="small muted">Pembayaran akan dinyatakan lunas setelah dikonfirmasi oleh Midtrans.</p>
    `;
    return;
  }

  if ($("paymentMethod").value === "QRIS") {
    $("paymentInfo").innerHTML = `
      <strong>${escapeHtml(planLabel)}</strong>
      <p class="small">Total setelah diskon: <strong>${formatRupiah(payableTotal)}</strong></p>
      <p class="small">Bayar sekarang: <strong>${formatRupiah(due)}</strong></p>
      ${settings.qris_image_url
        ? `<img src="${escapeHtml(settings.qris_image_url)}" alt="QRIS">`
        : `<p class="muted small">QRIS belum diatur admin.</p>`}
      <p class="small">Setelah membayar, upload bukti pembayaran di bawah.</p>
    `;
  } else {
    $("paymentInfo").innerHTML = `
      <strong>${escapeHtml(planLabel)}</strong>
      <p class="small">Total setelah diskon: <strong>${formatRupiah(payableTotal)}</strong></p>
      <p class="small">Bayar sekarang: <strong>${formatRupiah(due)}</strong></p>
      <p class="small">
        Bank: <strong>blu by BCA Digital</strong><br>
        Atas nama: <strong>${escapeHtml(settings.bca_account_name || "Belum diatur")}</strong><br>
        No. rekening: <strong>${escapeHtml(settings.bca_account_number || "Belum diatur")}</strong>
      </p>
      <p class="small">Setelah transfer, upload bukti pembayaran di bawah.</p>
    `;
  }
}

function syncDeliveryMethod() {
  const shipping = $("deliveryMethod").value === "SHIP_TO_ADDRESS";
  $("addressFieldWrap").classList.toggle("hidden", !shipping);
  ["customerAddress", "customerCity", "customerProvince", "customerPostalCode"].forEach(id => {
    $(id).required = shipping;
    if (!shipping) $(id).value = "";
  });
}

function previewProof() {
  const file = $("paymentProofFile").files?.[0];
  if (!file) {
    $("paymentProofPreview").innerHTML = "";
    return;
  }

  if (file.size > 2 * 1024 * 1024) {
    $("paymentProofPreview").innerHTML = `<div class="notice error">Ukuran file maksimal 2 MB.</div>`;
    $("paymentProofFile").value = "";
    return;
  }

  if (file.type.startsWith("image/")) {
    const url = URL.createObjectURL(file);
    $("paymentProofPreview").innerHTML = `<img src="${url}" alt="Preview bukti pembayaran">`;
  } else {
    $("paymentProofPreview").innerHTML =
      `<div class="notice">Siap diupload: <strong>${escapeHtml(file.name)}</strong></div>`;
  }
}

async function uploadProof(orderId, proofToken, file) {
  const allowed = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
  if (!allowed.includes(file.type)) throw new Error("Format bukti pembayaran tidak didukung.");
  if (file.size > 2 * 1024 * 1024) throw new Error("Ukuran bukti pembayaran maksimal 2 MB.");

  const ext =
    file.type === "application/pdf" ? "pdf" :
    file.type === "image/png" ? "png" :
    file.type === "image/webp" ? "webp" : "jpg";

  const path = `orders/${orderId}/${proofToken}.${ext}`;
  const { error } = await supabase.storage
    .from("payment-proofs")
    .upload(path, file, {
      upsert: false,
      cacheControl: "3600",
      contentType: file.type
    });

  if (error) throw error;
  return path;
}

async function applyPromoCode() {
  const input = $("promoCode");
  const button = $("applyPromo");
  const code = (input?.value || "").trim().toUpperCase().replace(/\s+/g, " ");
  promoState = { code: "", valid: false, discount_amount: 0, member_name: "" };
  if (!code) {
    $("promoFeedback").textContent = "Masukkan surat cinta dari akane terlebih dahulu.";
    $("promoFeedback").className = "promo-feedback error";
    renderSummary(); renderPaymentInfo(); saveDraft();
    return;
  }
  button.disabled = true;
  button.textContent = "Memeriksa...";
  try {
    const { data, error } = await supabase.rpc("preview_public_promo", {
      p_code: code,
      p_items: cart.map(item => ({
        product_id: item.id,
        quantity: item.qty,
        size: item.size || null
      }))
    });
    if (error) throw error;
    if (!data?.valid) {
      $("promoFeedback").textContent = data?.message || "Kode promo tidak valid atau sudah digunakan.";
      $("promoFeedback").className = "promo-feedback error";
      showPromoPopup(data?.message || "Kode promo tidak valid atau sudah digunakan.", "error");
    } else {
      promoState = {
        code: data.code || code,
        valid: true,
        discount_amount: Math.min(total(), Math.max(0, Number(data.discount_amount || 0))),
        member_name: data.member_name || ""
      };
      input.value = promoState.code;
      $("promoFeedback").textContent = `Promo berhasil digunakan${promoState.member_name ? ` untuk ${promoState.member_name}` : ""}. Diskon ${formatRupiah(promoState.discount_amount)}.`;
      $("promoFeedback").className = "promo-feedback success";
      showPromoPopup(`Diskon ${formatRupiah(promoState.discount_amount)} berhasil diterapkan pada pesanan.`, "success");
    }
  } catch (error) {
    $("promoFeedback").textContent = `Gagal memeriksa promo: ${error.message}`;
    $("promoFeedback").className = "promo-feedback error";
    showPromoPopup(`Gagal memeriksa promo: ${error.message}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Gunakan Kode";
    renderSummary();
    renderPaymentInfo();
    saveDraft();
  }
}


function ensureMidtransCheckoutStyles() {
  if (document.getElementById("itabakaMidtransCheckoutStyles")) return;
  const style = document.createElement("style");
  style.id = "itabakaMidtransCheckoutStyles";
  style.textContent = `
    .itabaka-midtrans-backdrop{position:fixed;inset:0;z-index:9998;background:rgba(15,18,24,.68);display:grid;place-items:center;padding:18px;overflow:auto}
    .itabaka-midtrans-card{width:min(520px,100%);max-height:min(92vh,820px);overflow:auto;background:#fff;border-radius:20px;padding:24px;box-shadow:0 24px 80px rgba(0,0,0,.28);color:#171717}
    .itabaka-midtrans-card h2{font-size:22px;line-height:1.25;margin:0 0 8px}
    .itabaka-midtrans-card p{color:#60646c;line-height:1.55;margin:8px 0}
    .itabaka-midtrans-meta{background:#f7f7f8;border:1px solid #e8e8eb;border-radius:12px;padding:12px 14px;margin:16px 0}
    .itabaka-midtrans-meta div{display:flex;justify-content:space-between;gap:12px;padding:5px 0;font-size:14px}
    .itabaka-midtrans-meta strong{text-align:right}
    .itabaka-midtrans-actions{display:grid;gap:9px;margin-top:18px}
    .itabaka-midtrans-actions button{width:100%;min-height:46px}
    .itabaka-midtrans-status{padding:11px 12px;border-radius:10px;background:#f3f4f6;color:#454950;font-size:13px;line-height:1.5;margin-top:12px}
    .itabaka-midtrans-status.error{background:#fff1f0;color:#a32118}
    .itabaka-midtrans-status.success{background:#edf8f0;color:#176534}
    .itabaka-midtrans-card .muted{font-size:13px}
    @media(max-width:520px){.itabaka-midtrans-card{padding:20px;border-radius:16px}.itabaka-midtrans-card h2{font-size:20px}}
    .itabaka-invoice-preparing-backdrop{position:fixed;inset:0;z-index:10020;display:grid;place-items:center;padding:20px;background:rgba(14,16,21,.72);backdrop-filter:blur(7px);animation:itabakaInvoiceFadeIn .35s ease both}
    .itabaka-invoice-preparing-card{width:min(440px,100%);padding:34px 28px 30px;border:1px solid rgba(255,255,255,.72);border-radius:22px;background:#fff;text-align:center;box-shadow:0 28px 90px rgba(0,0,0,.3);color:#17191e;animation:itabakaInvoiceCardIn .45s cubic-bezier(.2,.8,.2,1) both}
    .itabaka-invoice-document-icon{width:66px;height:66px;margin:0 auto 18px;border-radius:50%;display:grid;place-items:center;background:#f1f2f4;color:#242832}
    .itabaka-invoice-document-icon svg{width:34px;height:34px;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
    .itabaka-invoice-preparing-eyebrow{margin:0 0 8px!important;color:#777d87!important;font-size:10px!important;font-weight:800;letter-spacing:.19em}
    .itabaka-invoice-preparing-card h2{margin:0 0 10px;font-size:clamp(19px,4vw,23px);letter-spacing:.045em;line-height:1.2}
    .itabaka-invoice-preparing-card>p:not(.itabaka-invoice-preparing-eyebrow){margin:0 auto 22px;max-width:330px;color:#626873;font-size:13px;line-height:1.65}
    .itabaka-invoice-progress{height:5px;overflow:hidden;border-radius:99px;background:#e9eaed}
    .itabaka-invoice-progress span{display:block;width:38%;height:100%;border-radius:99px;background:#252a33;animation:itabakaInvoiceProgress 1.65s ease-in-out infinite}
    .itabaka-invoice-loading{display:flex;align-items:center;justify-content:center;gap:9px;margin-top:15px;color:#343943;font-size:12px;font-weight:700;letter-spacing:.025em}
    .itabaka-invoice-loading i{width:13px;height:13px;border:2px solid #d7d9de;border-top-color:#272c35;border-radius:50%;animation:itabakaInvoiceSpin .7s linear infinite}
    .itabaka-invoice-preparing-card small{display:block;margin-top:18px;color:#9297a0;font-size:10px;line-height:1.5}
    @keyframes itabakaInvoiceFadeIn{from{opacity:0}to{opacity:1}}
    @keyframes itabakaInvoiceCardIn{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
    @keyframes itabakaInvoiceProgress{0%{transform:translateX(-110%)}100%{transform:translateX(280%)}}
    @keyframes itabakaInvoiceSpin{to{transform:rotate(360deg)}}
    @media(prefers-reduced-motion:reduce){.itabaka-invoice-preparing-backdrop,.itabaka-invoice-preparing-card,.itabaka-invoice-progress span,.itabaka-invoice-loading i{animation:none!important}}
    @media(max-width:520px){.itabaka-invoice-preparing-card{padding:30px 22px 26px;border-radius:18px}}
  `;
  document.head.append(style);
}

function persistPendingMidtransPayload() {
  if (pendingMidtransPayload) writeSession(MIDTRANS_PENDING_KEY, pendingMidtransPayload);
}

function isVerifiedMidtransOrder(order) {
  const status = String(order?.payment_gateway_status || "").toUpperCase();
  return order?.payment_status === "LUNAS"
    || order?.customer_payment_status === "LUNAS"
    || status === "SETTLEMENT"
    || status === "CAPTURE";
}

let invoiceRedirectInProgress = false;

async function redirectToPaidInvoice() {
  if (!pendingMidtransPayload?.order || invoiceRedirectInProgress) return;
  invoiceRedirectInProgress = true;

  // Give the closed payment window a brief moment before showing invoice preparation.
  await new Promise(resolve => window.setTimeout(resolve, 850));

  const root = document.getElementById("itabakaInvoicePreparingRoot") || document.createElement("div");
  root.id = "itabakaInvoicePreparingRoot";
  root.innerHTML = `
    <div class="itabaka-invoice-preparing-backdrop" role="status" aria-live="polite">
      <section class="itabaka-invoice-preparing-card">
        <div class="itabaka-invoice-document-icon" aria-hidden="true">
          <svg viewBox="0 0 48 48" fill="none"><path d="M14 5.5h14l8 8V40a2.5 2.5 0 0 1-2.5 2.5h-19A2.5 2.5 0 0 1 12 40V8a2.5 2.5 0 0 1 2-2.5Z"/><path d="M28 6v9h8M18 24h12M18 30h12M18 36h8"/></svg>
        </div>
        <p class="itabaka-invoice-preparing-eyebrow">PAYMENT CONFIRMED</p>
        <h2>PREPARING YOUR INVOICE</h2>
        <p>Pembayaran berhasil dikonfirmasi. Kami sedang menyiapkan invoice pesanan kamu.</p>
        <div class="itabaka-invoice-progress"><span></span></div>
        <div class="itabaka-invoice-loading"><i></i> Preparing invoice...</div>
        <small>Mohon tunggu sebentar dan jangan tutup halaman ini.</small>
      </section>
    </div>`;
  document.body.append(root);

  // Keep the preparation state visible briefly before opening the invoice page.
  await new Promise(resolve => window.setTimeout(resolve, 1900));
  writeSession("itabaka_last_order_v1", pendingMidtransPayload);
  sessionStorage.removeItem(MIDTRANS_PENDING_KEY);
  sessionStorage.removeItem("itabaka_invoice_warning_v1");
  window.location.replace("invoice.html");
}

function renderPendingMidtransPanel(message = "Pesanan sudah tercatat. Selesaikan pembayaran untuk mendapatkan invoice lunas.", type = "") {
  if (!pendingMidtransPayload?.order) return;
  ensureMidtransCheckoutStyles();
  let root = document.getElementById("itabakaMidtransCheckoutRoot");
  if (!root) {
    root = document.createElement("div");
    root.id = "itabakaMidtransCheckoutRoot";
    document.body.append(root);
  }
  const order = pendingMidtransPayload.order;
  const invoiceNo = order.invoice_no || order.order_number || "-";
  const amount = Number(order.total_amount || order.payment_amount_due || 0);
  root.innerHTML = `
    <div class="itabaka-midtrans-backdrop">
      <section class="itabaka-midtrans-card" role="dialog" aria-modal="true" aria-labelledby="itabakaMidtransTitle">
        <p class="eyebrow">PESANAN BERHASIL DIBUAT</p>
        <h2 id="itabakaMidtransTitle">Selesaikan pembayaran</h2>
        <p>Pesanan kamu sudah masuk. Admin dapat melihat status <strong>MENUNGGU PEMBAYARAN</strong>. Invoice final akan ditampilkan setelah pembayaran dikonfirmasi oleh Midtrans dan Supabase.</p>
        <div class="itabaka-midtrans-meta">
          <div><span>Nomor PO</span><strong>${escapeHtml(invoiceNo)}</strong></div>
          <div><span>Total pembayaran</span><strong>${formatRupiah(amount)}</strong></div>
          <div><span>Status</span><strong>MENUNGGU PEMBAYARAN</strong></div>
        </div>
        <div id="itabakaMidtransStatus" class="itabaka-midtrans-status ${type}">${escapeHtml(message)}</div>
        <div class="itabaka-midtrans-actions">
          <button id="itabakaMidtransPay" class="primary" type="button">${midtransBusy ? "Menyiapkan pembayaran..." : "Bayar / Lanjutkan Pembayaran"}</button>
          <button id="itabakaMidtransCheck" class="secondary" type="button">Periksa Status Pembayaran</button>
        </div>
        <p class="muted">Jika popup pembayaran ditutup atau pembayaran belum selesai, kamu bisa melanjutkan dari sini tanpa mengisi checkout ulang.</p>
      </section>
    </div>`;
  const payButton = document.getElementById("itabakaMidtransPay");
  const checkButton = document.getElementById("itabakaMidtransCheck");
  payButton.disabled = midtransBusy;
  checkButton.disabled = midtransBusy;
  payButton.addEventListener("click", startPendingMidtransPayment);
  checkButton.addEventListener("click", () => checkPendingMidtransStatus(true));
}

function updatePendingMidtransNotice(message, type = "") {
  const notice = document.getElementById("itabakaMidtransStatus");
  if (notice) {
    notice.textContent = message;
    notice.className = `itabaka-midtrans-status ${type}`;
  }
}

async function checkPendingMidtransStatus(showMessage = false) {
  if (!pendingMidtransPayload?.order?.id || !pendingMidtransPayload?.order?.proof_token) return false;
  try {
    if (showMessage) updatePendingMidtransNotice("Memeriksa status pembayaran ke Supabase...");
    const { data, error } = await supabase.functions.invoke("get-midtrans-payment-status", {
      body: {
        order_id: pendingMidtransPayload.order.id,
        proof_token: pendingMidtransPayload.order.proof_token
      }
    });
    if (error) throw error;
    if (!data?.order) throw new Error("Status pesanan belum dapat dibaca.");
    pendingMidtransPayload = {
      ...pendingMidtransPayload,
      order: {
        ...pendingMidtransPayload.order,
        ...data.order,
        proof_token: pendingMidtransPayload.order.proof_token,
        ...(data.transaction ? {
          midtrans_snap_token: data.transaction.snap_token || pendingMidtransPayload.order.midtrans_snap_token,
          midtrans_redirect_url: data.transaction.redirect_url || pendingMidtransPayload.order.midtrans_redirect_url,
          payment_gateway_payment_type: data.transaction.payment_type || data.order.payment_gateway_payment_type,
          payment_gateway_bank: data.transaction.bank || data.order.payment_gateway_bank,
          payment_gateway_transaction_id: data.transaction.transaction_id || data.order.payment_gateway_transaction_id,
          payment_gateway_transaction_time: data.transaction.transaction_time || data.order.payment_gateway_transaction_time,
          payment_gateway_settlement_time: data.transaction.settlement_time || data.order.payment_gateway_settlement_time
        } : {})
      }
    };
    persistPendingMidtransPayload();
    if (isVerifiedMidtransOrder(pendingMidtransPayload.order)) {
      redirectToPaidInvoice();
      return true;
    }
    if (showMessage) updatePendingMidtransNotice("Pembayaran belum terkonfirmasi. Jika kamu sudah membayar, tunggu sebentar lalu periksa kembali.", "");
    return false;
  } catch (error) {
    console.warn("Could not check Midtrans payment status:", error);
    if (showMessage) updatePendingMidtransNotice(error?.message || "Belum dapat memeriksa status pembayaran. Coba lagi sebentar.", "error");
    return false;
  }
}

async function pollPendingMidtransStatus() {
  updatePendingMidtransNotice("Pembayaran diterima Midtrans. Menunggu konfirmasi resmi dari Supabase...");
  for (let attempt = 0; attempt < 15; attempt += 1) {
    await new Promise(resolve => window.setTimeout(resolve, 2000));
    if (await checkPendingMidtransStatus(false)) return true;
  }
  updatePendingMidtransNotice("Pembayaran sedang menunggu konfirmasi. Kamu bisa menekan Periksa Status Pembayaran beberapa saat lagi.");
  return false;
}

async function startPendingMidtransPayment() {
  if (midtransBusy || !pendingMidtransPayload?.order) return;
  midtransBusy = true;
  renderPendingMidtransPanel("Menyiapkan halaman pembayaran Midtrans...");
  try {
    const order = pendingMidtransPayload.order;
    const transaction = await requestMidtransTransaction(supabase, order.id, order.proof_token);
    if (transaction.already_paid) {
      await checkPendingMidtransStatus(true);
      if (!isVerifiedMidtransOrder(pendingMidtransPayload?.order)) {
        updatePendingMidtransNotice("Midtrans menyatakan transaksi sudah dibayar. Menunggu pembaruan status dari Supabase.");
      }
      return;
    }
    pendingMidtransPayload.order = {
      ...pendingMidtransPayload.order,
      payment_provider: "MIDTRANS",
      payment_gateway_status: "PENDING",
      midtrans_snap_token: transaction.snap_token,
      midtrans_redirect_url: transaction.redirect_url || pendingMidtransPayload.order.midtrans_redirect_url
    };
    persistPendingMidtransPayload();
    const snap = await loadMidtransSnap();
    updatePendingMidtransNotice("Silakan selesaikan pembayaran pada popup Midtrans.");
    launchMidtransSnap(snap, transaction.snap_token, {
      onSuccess: async () => {
        await pollPendingMidtransStatus();
      },
      onPending: async () => {
        updatePendingMidtransNotice("Pembayaran masih pending. Selesaikan instruksi pembayaran, lalu periksa status kembali.");
        await checkPendingMidtransStatus(false);
      },
      onError: async () => {
        updatePendingMidtransNotice("Pembayaran belum berhasil. Kamu bisa mencoba kembali tanpa mengisi checkout ulang.", "error");
        await checkPendingMidtransStatus(false);
      },
      onClose: async () => {
        updatePendingMidtransNotice("Popup pembayaran ditutup. Pesanan tetap tersimpan dan masih menunggu pembayaran.");
        await checkPendingMidtransStatus(false);
      }
    });
  } catch (error) {
    console.error("Midtrans checkout failed:", error);
    updatePendingMidtransNotice(error?.message || "Pembayaran belum dapat disiapkan. Coba lagi.", "error");
  } finally {
    midtransBusy = false;
    const payButton = document.getElementById("itabakaMidtransPay");
    const checkButton = document.getElementById("itabakaMidtransCheck");
    if (payButton) {
      payButton.disabled = false;
      payButton.textContent = "Bayar / Lanjutkan Pembayaran";
    }
    if (checkButton) checkButton.disabled = false;
  }
}

async function submitOrder(event) {
  event.preventDefault();
  if (currentStep !== 2) return;

  if (settings.full_payment_enabled === false) {
    showNotice("Full Payment sedang dinonaktifkan admin. Pesanan belum dapat dibuat.", "error");
    return;
  }

  if (!cart.length) {
    showNotice("Keranjang kosong.", "error");
    return;
  }

  const customerError = validateCustomerData();
  if (customerError) {
    setStep(1);
    showNotice(customerError, "error");
    return;
  }

  const useMidtrans = settings.midtrans_enabled === true;
  const proof = $("paymentProofFile").files?.[0];
  if (!useMidtrans) {
    if (!proof) {
      showNotice("Bukti pembayaran wajib diunggah.", "error");
      return;
    }

    const allowedProofTypes = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
    if (!allowedProofTypes.includes(proof.type)) {
      showNotice("Format bukti pembayaran harus PNG, JPG/JPEG, WEBP, atau PDF.", "error");
      return;
    }
    if (proof.size > 2 * 1024 * 1024) {
      showNotice("Ukuran bukti pembayaran maksimal 2 MB. Pilih file yang lebih kecil.", "error");
      $("paymentProofFile").value = "";
      $("paymentProofPreview").innerHTML = "";
      return;
    }
  }

  if ($("promoCode").value.trim() && !promoState.valid) {
    await applyPromoCode();
    if (!promoState.valid) {
      showNotice("Kode promo belum berhasil diterapkan. Periksa kembali kode member.", "error");
      return;
    }
  }

  $("submitButton").disabled = true;
  showNotice(useMidtrans ? "Membuat PO dan menyiapkan pembayaran Midtrans..." : "Membuat PO dan mengunggah bukti pembayaran...");

  const deliveryMethod = $("deliveryMethod").value;
  const address = $("customerAddress").value.trim();
  const city = $("customerCity").value.trim();
  const province = $("customerProvince").value.trim();
  const postalCode = $("customerPostalCode").value.trim();
  // Keep the complete shipping address in the existing orders.customer_address field.
  // The combined value stays below the database's 500-character limit.
  const fullShippingAddress = deliveryMethod === "SHIP_TO_ADDRESS"
    ? `Alamat: ${address} | Kota/Kabupaten: ${city} | Provinsi: ${province} | Kode Pos: ${postalCode}`
    : null;

  let data;
  try {
    const result = await supabase.rpc("create_public_order", {
      p_customer_name: $("customerName").value.trim(),
      p_customer_email: $("customerEmail").value.trim(),
      p_customer_address: fullShippingAddress,
      p_customer_phone: $("customerPhone").value.trim(),
      p_delivery_method: deliveryMethod,
      p_payment_plan: "FULL",
      // The current public-order RPC only accepts the existing manual method codes.
      // Midtrans's actual payment method is selected later inside Snap.
      p_payment_method: useMidtrans ? "QRIS" : $("paymentMethod").value,
      p_promo_code: promoState.valid ? promoState.code : null,
      p_items: cart.map(item => ({
        product_id: item.id,
        quantity: item.qty,
        size: item.size || null
      }))
    });
    if (result.error) throw result.error;
    data = result.data;
    if (!data?.id || !data?.proof_token) {
      throw new Error("Respons server tidak lengkap (ID pesanan atau token bukti tidak ditemukan). Pesanan belum dapat dilanjutkan.");
    }
  } catch (error) {
    console.error("create_public_order failed:", error);
    $("submitButton").disabled = false;
    showNotice("PO gagal dibuat: " + (error?.message || "Terjadi kesalahan koneksi."), "error");
    return;
  }

  if (useMidtrans) {
    pendingMidtransPayload = {
      order: {
        ...data,
        payment_provider: "MIDTRANS",
        payment_gateway_status: "PENDING",
        customer_payment_status: "DP",
        payment_status: "DP",
        paid_amount: 0,
        proof_token: data.proof_token
      },
      items: cart.map(item => ({ ...item }))
    };
    persistPendingMidtransPayload();
    sessionStorage.removeItem(CART_KEY);
    sessionStorage.removeItem(DRAFT_KEY);
    cart = [];
    renderPendingMidtransPanel("Pesanan berhasil dibuat. Menyiapkan popup pembayaran...");
    await startPendingMidtransPayment();
    return;
  }

  let proofUploaded = false;
  let proofPath = null;

  try {
    proofPath = await uploadProof(data.id, data.proof_token, proof);
    const { error: attachError } = await supabase.rpc("attach_payment_proof", {
      p_order_id: data.id,
      p_proof_token: data.proof_token,
      p_proof_path: proofPath
    });
    if (attachError) throw attachError;
    proofUploaded = true;
  } catch (proofError) {
    console.error(proofError);
  }

  const invoicePayload = {
    order: { ...data, proof_uploaded: proofUploaded, proof_path: proofPath },
    items: cart
  };

  writeSession("itabaka_last_order_v1", invoicePayload);
  sessionStorage.removeItem(CART_KEY);
  sessionStorage.removeItem(DRAFT_KEY);

  if (proofUploaded) {
    window.location.href = "invoice.html";
  } else {
    sessionStorage.setItem(
      "itabaka_invoice_warning_v1",
      "PO berhasil dibuat, tetapi bukti pembayaran belum berhasil diunggah. Simpan invoice dan hubungi admin untuk pengecekan."
    );
    window.location.href = "invoice.html";
  }
}

function bindEvents() {
  $("checkoutForm").addEventListener("submit", submitOrder);
  $("deliveryMethod").addEventListener("change", () => { syncDeliveryMethod(); saveDraft(); });
  $("paymentMethod").addEventListener("change", () => { saveDraft(); renderPaymentInfo(); });
  $("paymentProofFile").addEventListener("change", previewProof);
  $("applyPromo").addEventListener("click", applyPromoCode);
  $("promoCode").addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); applyPromoCode(); }
  });
  $("promoCode").addEventListener("input", () => {
    if (promoState.valid && $("promoCode").value.trim().toUpperCase() !== promoState.code) {
      promoState = { code: "", valid: false, discount_amount: 0, member_name: "" };
      $("promoFeedback").textContent = "Kode berubah. Gunakan kembali kode untuk menerapkan diskon.";
      $("promoFeedback").className = "promo-feedback";
      renderSummary(); renderPaymentInfo();
    }
    saveDraft();
  });

  ["customerEmail", "customerAddress", "customerCity", "customerProvince"].forEach(id => {
    $(id).addEventListener("input", saveDraft);
  });

  $("customerPostalCode").addEventListener("input", () => {
    const input = $("customerPostalCode");
    input.value = input.value.replace(/[^0-9]/g, "").slice(0, 5);
    saveDraft();
  });

  $("customerName").addEventListener("input", () => {
    const input = $("customerName");
    const original = input.value;
    // Allow Unicode letters and spaces only; keep non-Latin names valid too.
    const lettersAndSpaces = original.replace(/[^\p{L}\p{M} ]/gu, "");
    if (original !== lettersAndSpaces) {
      input.value = lettersAndSpaces;
      setFieldFeedback("customerNameFeedback", "Nama hanya boleh berisi huruf dan spasi.");
    } else {
      setFieldFeedback("customerNameFeedback", "");
    }
    saveDraft();
  });

  $("customerName").addEventListener("blur", () => {
    const name = $("customerName").value.trim();
    if (!name) setFieldFeedback("customerNameFeedback", "Nama wajib diisi.");
    else if (!/^[\p{L}\p{M} ]+$/u.test(name)) {
      setFieldFeedback("customerNameFeedback", "Nama hanya boleh berisi huruf dan spasi.");
    }
  });

  $("customerPhone").addEventListener("input", () => {
    // Strip invalid characters but tell customers exactly why their input changed.
    const input = $("customerPhone");
    const original = input.value;
    const digitsOnly = original.replace(/[^0-9]/g, "").slice(0, 15);
    if (original !== digitsOnly) {
      input.value = digitsOnly;
      setFieldFeedback("customerPhoneFeedback", "Nomor HP hanya boleh berisi angka.");
    } else {
      setFieldFeedback("customerPhoneFeedback", "");
    }
    saveDraft();
  });

  $("customerPhone").addEventListener("blur", () => {
    const phone = $("customerPhone").value.trim();
    if (!phone) setFieldFeedback("customerPhoneFeedback", "Nomor HP wajib diisi.");
    else if (!/^[0-9]{8,15}$/.test(phone)) {
      setFieldFeedback("customerPhoneFeedback", "Nomor HP harus 8–15 digit angka.");
    }
  });

  $("toPayment").addEventListener("click", () => {
    const error = validateCustomerData();
    if (error) {
      showNotice(error, "error");
      return;
    }
    saveDraft();
    setStep(2);
  });

  $("backToData").addEventListener("click", () => setStep(1));

  // Re-run validators for values restored from an older checkout draft.
  $("customerName").dispatchEvent(new Event("input", { bubbles: true }));
  $("customerPhone").dispatchEvent(new Event("input", { bubbles: true }));
}

loadSettingsFromSession();
renderShell();
bindEvents();
await refreshSettings();
syncPaymentProviderControls();
const fullPaymentUnavailable = settings.full_payment_enabled === false;
$("fullPaymentUnavailable")?.classList.toggle("hidden", !fullPaymentUnavailable);
$("submitButton").disabled = fullPaymentUnavailable;
renderSummary();
renderPaymentInfo();

if (pendingMidtransPayload?.order?.id && pendingMidtransPayload?.order?.proof_token) {
  renderPendingMidtransPanel("Pesanan kamu masih menunggu pembayaran. Lanjutkan pembayaran atau periksa statusnya.");
  await checkPendingMidtransStatus(false);
} else if (!cart.length) {
  showNotice("Keranjang kosong. Kembali ke produk untuk menambahkan pesanan.", "error");
  $("toPayment").disabled = true;
  $("submitButton").disabled = true;
}
