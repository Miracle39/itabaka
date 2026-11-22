import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, jsonResponse, parseJsonBody } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SERVER_KEY = Deno.env.get("MIDTRANS_SERVER_KEY") ?? "";
const ENVIRONMENT = (Deno.env.get("MIDTRANS_ENVIRONMENT") ?? "sandbox").toLowerCase();
const MIDTRANS_API = ENVIRONMENT === "production"
  ? "https://app.midtrans.com"
  : "https://app.sandbox.midtrans.com";

function asText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function safeMessage(value: unknown) {
  if (typeof value === "string" && value.trim()) return value.slice(0, 500);
  if (Array.isArray(value)) return value.map(item => String(item)).join("; ").slice(0, 500);
  return "Midtrans tidak dapat membuat transaksi.";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method tidak didukung." }, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return jsonResponse({ error: "Konfigurasi Supabase Edge Function belum lengkap." }, 500);
  }

  const body = await parseJsonBody(req);
  const orderId = asText(body?.order_id);
  const proofToken = asText(body?.proof_token);
  if (!orderId || !proofToken) return jsonResponse({ error: "Data order tidak lengkap." }, 400);

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: settings, error: settingsError } = await supabase
    .from("site_settings")
    .select("midtrans_enabled,full_payment_enabled")
    .eq("id", 1)
    .maybeSingle();
  if (settingsError || !settings) return jsonResponse({ error: "Pengaturan pembayaran tidak dapat dibaca." }, 500);
  if (settings.midtrans_enabled !== true) return jsonResponse({ error: "Pembayaran Midtrans sedang dinonaktifkan admin." }, 403);
  if (settings.full_payment_enabled === false) return jsonResponse({ error: "Full Payment sedang dinonaktifkan admin." }, 403);

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id,invoice_no,customer_name,customer_email,customer_phone,total_amount,payment_amount_due,payment_plan,payment_status,customer_payment_status,proof_token,payment_provider,payment_gateway_status")
    .eq("id", orderId)
    .eq("proof_token", proofToken)
    .maybeSingle();
  if (orderError || !order) return jsonResponse({ error: "Pesanan tidak ditemukan atau token tidak valid." }, 404);
  if (order.payment_plan !== "FULL") return jsonResponse({ error: "Midtrans saat ini hanya mendukung Full Payment." }, 400);

  const amount = Number(order.payment_amount_due ?? order.total_amount);
  const total = Number(order.total_amount);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount !== total) {
    return jsonResponse({ error: "Nominal Full Payment pada pesanan tidak valid." }, 409);
  }
  if (order.payment_status === "LUNAS" || order.payment_gateway_status === "SETTLEMENT" || order.payment_gateway_status === "CAPTURE") {
    return jsonResponse({ already_paid: true, payment_status: "LUNAS" });
  }

  // A FULL order created by the existing Itabaka RPC is initially marked as
  // customer-reported LUNAS. Once gateway checkout is selected, reset it to
  // pending until a valid Midtrans notification confirms settlement.
  const { error: markPendingError } = await supabase.from("orders").update({
    payment_provider: "MIDTRANS",
    payment_status: "DP",
    customer_payment_status: "DP",
    paid_amount: 0,
    payment_verified_at: null,
    payment_gateway_status: "PENDING",
  }).eq("id", order.id);
  if (markPendingError) return jsonResponse({ error: "Status pesanan gagal disiapkan untuk Midtrans." }, 500);

  if (!SERVER_KEY) return jsonResponse({ error: "Server Key Midtrans belum dipasang sebagai Supabase Secret." }, 500);

  // Recover attempts left in CREATING if an Edge Function was interrupted.
  // A normal Snap creation request should finish well within this window.
  const staleCreatingBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  await supabase
    .from("midtrans_transactions")
    .update({ transaction_status: "FAILURE", updated_at: new Date().toISOString() })
    .eq("order_id", order.id)
    .eq("transaction_status", "CREATING")
    .lt("created_at", staleCreatingBefore);

  const { data: activeAttempt, error: activeError } = await supabase
    .from("midtrans_transactions")
    .select("id,midtrans_order_id,snap_token,redirect_url,gross_amount,transaction_status,created_at")
    .eq("order_id", order.id)
    .in("transaction_status", ["CREATING", "PENDING"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (activeError) return jsonResponse({ error: "Riwayat transaksi belum dapat dibaca. Jalankan migration Midtrans terlebih dahulu." }, 500);

  if (activeAttempt?.transaction_status === "PENDING" && activeAttempt.snap_token) {
    return jsonResponse({
      snap_token: activeAttempt.snap_token,
      redirect_url: activeAttempt.redirect_url,
      midtrans_order_id: activeAttempt.midtrans_order_id,
      gross_amount: activeAttempt.gross_amount,
      reused: true,
    });
  }
  if (activeAttempt?.transaction_status === "CREATING") {
    return jsonResponse({ error: "Transaksi sedang disiapkan. Coba lagi beberapa saat." }, 409);
  }

  const { data: previousAttempts, error: attemptsError } = await supabase
    .from("midtrans_transactions")
    .select("id")
    .eq("order_id", order.id);
  if (attemptsError) return jsonResponse({ error: "Riwayat transaksi tidak dapat dibaca." }, 500);

  const attemptNumber = (previousAttempts?.length ?? 0) + 1;
  const midtransOrderId = `${order.invoice_no}-M${attemptNumber}`;
  const { data: attempt, error: insertError } = await supabase
    .from("midtrans_transactions")
    .insert({
      order_id: order.id,
      midtrans_order_id: midtransOrderId,
      gross_amount: amount,
      transaction_status: "CREATING",
    })
    .select("id")
    .single();

  if (insertError || !attempt) {
    const { data: racedAttempt } = await supabase
      .from("midtrans_transactions")
      .select("id,midtrans_order_id,snap_token,redirect_url,gross_amount,transaction_status")
      .eq("order_id", order.id)
      .in("transaction_status", ["CREATING", "PENDING"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (racedAttempt?.snap_token) {
      return jsonResponse({
        snap_token: racedAttempt.snap_token,
        redirect_url: racedAttempt.redirect_url,
        midtrans_order_id: racedAttempt.midtrans_order_id,
        gross_amount: racedAttempt.gross_amount,
        reused: true,
      });
    }
    return jsonResponse({ error: "Transaksi pembayaran sedang dibuat. Coba lagi." }, 409);
  }

  // Use only the amount and customer details loaded from the database, never client-submitted totals.
  const snapPayload = {
    transaction_details: {
      order_id: midtransOrderId,
      gross_amount: amount,
    },
    customer_details: {
      first_name: asText(order.customer_name) || "Customer Itabaka",
      email: asText(order.customer_email) || undefined,
      phone: asText(order.customer_phone) || undefined,
    },
    credit_card: { secure: true },
    expiry: { unit: "hour", duration: 24 },
  };

  let midtransResult: Record<string, unknown>;
  try {
    const response = await fetch(`${MIDTRANS_API}/snap/v1/transactions`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Basic ${btoa(`${SERVER_KEY}:`)}`,
      },
      body: JSON.stringify(snapPayload),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      await supabase.from("midtrans_transactions").update({
        transaction_status: "FAILURE",
        notification_payload: result,
        updated_at: new Date().toISOString(),
      }).eq("id", attempt.id);
      await supabase.from("orders").update({
        payment_provider: "MIDTRANS",
        payment_gateway_status: "FAILURE",
        customer_payment_status: "DP",
      }).eq("id", order.id);
      const errorBody = result as Record<string, unknown>;
      return jsonResponse({ error: safeMessage(errorBody.error_messages ?? errorBody.status_message) }, 502);
    }
    midtransResult = result as Record<string, unknown>;
  } catch (error) {
    await supabase.from("midtrans_transactions").update({
      transaction_status: "FAILURE",
      updated_at: new Date().toISOString(),
    }).eq("id", attempt.id);
    await supabase.from("orders").update({
      payment_provider: "MIDTRANS",
      payment_gateway_status: "FAILURE",
      customer_payment_status: "DP",
    }).eq("id", order.id);
    return jsonResponse({ error: safeMessage(error instanceof Error ? error.message : null) }, 502);
  }

  const snapToken = asText(midtransResult.token);
  const redirectUrl = asText(midtransResult.redirect_url);
  if (!snapToken) {
    await supabase.from("midtrans_transactions").update({
      transaction_status: "FAILURE",
      notification_payload: midtransResult,
      updated_at: new Date().toISOString(),
    }).eq("id", attempt.id);
    return jsonResponse({ error: "Midtrans tidak mengembalikan token pembayaran." }, 502);
  }

  const now = new Date().toISOString();
  const { error: updateAttemptError } = await supabase
    .from("midtrans_transactions")
    .update({
      snap_token: snapToken,
      redirect_url: redirectUrl || null,
      transaction_status: "PENDING",
      updated_at: now,
    })
    .eq("id", attempt.id);
  if (updateAttemptError) return jsonResponse({ error: "Token terbentuk, tetapi gagal disimpan. Hubungi admin sebelum mencoba lagi." }, 500);

  const { error: updateOrderError } = await supabase
    .from("orders")
    .update({
      payment_provider: "MIDTRANS",
      payment_gateway_status: "PENDING",
      payment_gateway_order_id: midtransOrderId,
      customer_payment_status: "DP",
    })
    .eq("id", order.id);
  if (updateOrderError) return jsonResponse({ error: "Transaksi dibuat tetapi status pesanan gagal diperbarui. Hubungi admin." }, 500);

  return jsonResponse({
    snap_token: snapToken,
    redirect_url: redirectUrl,
    midtrans_order_id: midtransOrderId,
    gross_amount: amount,
    reused: false,
  });
});
