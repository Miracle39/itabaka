import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, jsonResponse, parseJsonBody } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method tidak didukung." }, 405);
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
    return jsonResponse({ error: "Konfigurasi Supabase Edge Function belum lengkap." }, 500);
  }

  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) {
      return jsonResponse({ error: "Admin harus login terlebih dahulu." }, 401);
    }

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return jsonResponse({ error: "Sesi admin tidak valid. Silakan login kembali." }, 401);
    }
    const { data: isAdmin, error: adminError } = await userClient.rpc("is_admin");
    if (adminError || isAdmin !== true) {
      return jsonResponse({ error: "Akses hanya untuk admin Itabaka." }, 403);
    }

    const body = await parseJsonBody(req);
    const orderId = text(body?.order_id);
    if (!orderId) return jsonResponse({ error: "ID pesanan tidak ditemukan." }, 400);

    const adminDb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: order, error: orderError } = await adminDb
      .from("orders")
      .select("id,invoice_no,payment_status,customer_payment_status,payment_provider,payment_gateway_status,payment_gateway_transaction_id,paid_amount,total_amount")
      .eq("id", orderId)
      .maybeSingle();
    if (orderError || !order) {
      console.error("[cancel-midtrans-transaction] order lookup failed", orderError?.message || "not found");
      return jsonResponse({ error: orderError?.message || "Pesanan tidak ditemukan." }, 404);
    }

    if (order.payment_provider !== "MIDTRANS") {
      return jsonResponse({ error: "Pesanan ini bukan transaksi Midtrans." }, 409);
    }
    if (
      order.payment_status === "LUNAS" ||
      order.customer_payment_status === "LUNAS" ||
      Number(order.paid_amount || 0) >= Number(order.total_amount || 0)
    ) {
      return jsonResponse({ error: "Pesanan sudah lunas dan tidak dapat dibatalkan." }, 409);
    }

    const { data: transaction, error: transactionError } = await adminDb
      .from("midtrans_transactions")
      .select("id,midtrans_order_id,transaction_status,transaction_id")
      .eq("order_id", order.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (transactionError) {
      console.error("[cancel-midtrans-transaction] transaction lookup failed", transactionError.message);
      return jsonResponse({ error: `Riwayat transaksi Midtrans tidak dapat dibaca: ${transactionError.message}` }, 500);
    }

    // Aturan tetap Itabaka: jika Midtrans sudah memberikan transaction_id,
    // pembatalan manual dari admin tidak diperbolehkan.
    const hasTransactionId = Boolean(text(transaction?.transaction_id) || text(order.payment_gateway_transaction_id));
    if (hasTransactionId) {
      return jsonResponse({
        error: "Pesanan tidak dapat dibatalkan manual karena sudah memiliki Transaction ID Midtrans.",
      }, 409);
    }

    // Tidak memanggil API Midtrans. Tanpa Transaction ID, transaksi gateway
    // belum terbentuk/teridentifikasi; pembatalan hanya dicatat di Itabaka.
    const now = new Date().toISOString();
    if (transaction) {
      const { error: txUpdateError } = await adminDb
        .from("midtrans_transactions")
        .update({ transaction_status: "CANCELLED_LOCAL", updated_at: now })
        .eq("id", transaction.id);
      if (txUpdateError) {
        console.error("[cancel-midtrans-transaction] local transaction update failed", txUpdateError.message);
        return jsonResponse({ error: `Pesanan belum dibatalkan karena riwayat transaksi gagal diperbarui: ${txUpdateError.message}` }, 500);
      }
    }

    const { error: updateError } = await adminDb
      .from("orders")
      .update({
        payment_gateway_status: "CANCEL",
        payment_status: "DP",
        customer_payment_status: "DP",
        paid_amount: 0,
        payment_verified_at: null,
      })
      .eq("id", order.id);
    if (updateError) {
      console.error("[cancel-midtrans-transaction] order update failed", updateError.message);
      return jsonResponse({ error: `Riwayat transaksi sudah ditandai, tetapi status pesanan gagal diperbarui: ${updateError.message}` }, 500);
    }

    console.info("[cancel-midtrans-transaction] local cancellation completed", {
      order_id: order.id,
      invoice_no: order.invoice_no,
      had_transaction_record: Boolean(transaction),
    });
    return jsonResponse({ ok: true, invoice_no: order.invoice_no, status: "CANCEL", local_only: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cancel-midtrans-transaction] unhandled error", {
      message,
      name: error instanceof Error ? error.name : "UnknownError",
      stack: error instanceof Error ? error.stack : undefined,
    });
    return jsonResponse({ error: `Pembatalan gagal diproses: ${message}` }, 500);
  }
});
