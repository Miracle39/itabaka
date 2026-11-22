const CLIENT_KEY = String(import.meta.env.VITE_MIDTRANS_CLIENT_KEY || "").trim();
const ENVIRONMENT = String(import.meta.env.VITE_MIDTRANS_ENV || "sandbox").trim().toLowerCase();
const SNAP_BASE = ENVIRONMENT === "production"
  ? "https://app.midtrans.com"
  : "https://app.sandbox.midtrans.com";

let snapLoadingPromise = null;

export function isMidtransClientConfigured() {
  return Boolean(CLIENT_KEY);
}

export async function loadMidtransSnap() {
  if (!CLIENT_KEY) {
    throw new Error("Client Key Midtrans belum dipasang di environment Vercel/local.");
  }
  if (window.snap?.pay) return window.snap;
  if (snapLoadingPromise) return snapLoadingPromise;

  snapLoadingPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-itabaka-midtrans="true"]');
    if (existing) {
      if (window.snap?.pay) { resolve(window.snap); return; }
      if (existing.dataset.loaded === "true") { reject(new Error("Snap Midtrans belum siap. Muat ulang halaman dan coba lagi.")); return; }
      if (existing.dataset.failed === "true") { reject(new Error("Script Midtrans gagal dimuat. Muat ulang halaman dan coba lagi.")); return; }
      existing.addEventListener("load", () => window.snap?.pay ? resolve(window.snap) : reject(new Error("Snap Midtrans gagal dimuat.")), { once: true });
      existing.addEventListener("error", () => reject(new Error("Script Midtrans gagal dimuat.")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = `${SNAP_BASE}/snap/snap.js`;
    script.dataset.clientKey = CLIENT_KEY;
    script.dataset.itabakaMidtrans = "true";
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      if (window.snap?.pay) resolve(window.snap);
      else reject(new Error("Snap Midtrans dimuat, tetapi fungsi pembayaran tidak tersedia."));
    };
    script.onerror = () => {
      script.dataset.failed = "true";
      reject(new Error("Tidak dapat memuat halaman pembayaran Midtrans. Periksa koneksi internet atau Client Key."));
    };
    document.head.appendChild(script);
  }).catch(error => {
    snapLoadingPromise = null;
    throw error;
  });

  return snapLoadingPromise;
}

export async function requestMidtransTransaction(supabase, orderId, proofToken) {
  const { data, error } = await supabase.functions.invoke("create-midtrans-transaction", {
    body: { order_id: orderId, proof_token: proofToken },
  });
  if (error) throw new Error(error.message || "Gagal menyiapkan transaksi Midtrans.");
  if (data?.error) throw new Error(data.error);
  if (data?.already_paid) return data;
  if (!data?.snap_token) throw new Error("Token pembayaran Midtrans tidak diterima.");
  return data;
}

export function launchMidtransSnap(snap, token, callbacks = {}) {
  snap.pay(token, {
    onSuccess: result => callbacks.onSuccess?.(result),
    onPending: result => callbacks.onPending?.(result),
    onError: result => callbacks.onError?.(result),
    onClose: () => callbacks.onClose?.(),
  });
}
