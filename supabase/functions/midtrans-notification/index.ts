import { createClient } from "npm:@supabase/supabase-js@2";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha512(value: string) {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(value));
  return hex(digest);
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

function toIsoMidtransDate(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : `${raw.replace(" ", "T")}+07:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function integerAmount(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) && Number.isSafeInteger(amount) ? amount : null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return jsonResponse({ error: "Method not supported." }, 405);

  const signatureSecret = Deno.env.get("MIDTRANS_SIGNATURE_SECRET_KEY") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!signatureSecret || !supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Notification handler is not configured." }, 500);
  }

  const payload = await req.json().catch(() => null);
  if (!payload || typeof payload !== "object") return jsonResponse({ error: "Invalid notification body." }, 400);

  const orderId = String(payload.order_id ?? "");
  const statusCode = String(payload.status_code ?? "");
  const grossAmount = String(payload.gross_amount ?? "");
  const receivedSignature = String(payload.signature_key ?? "").toLowerCase();
  if (!orderId || !statusCode || !grossAmount || !receivedSignature) {
    return jsonResponse({ error: "Notification fields are incomplete." }, 400);
  }

  // Since 28 Oct 2026, Midtrans signs notification payloads with Signature Secret Key,
  // not the API Server Key.
  const expectedSignature = await sha512(`${orderId}${statusCode}${grossAmount}${signatureSecret}`);
  if (!constantTimeEqual(receivedSignature, expectedSignature)) {
    return jsonResponse({ error: "Invalid signature." }, 401);
  }

  const notificationAmount = integerAmount(grossAmount);
  if (notificationAmount === null || (payload.currency && payload.currency !== "IDR")) {
    return jsonResponse({ error: "Invalid transaction amount or currency." }, 400);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: transaction, error: transactionError } = await supabase
    .from("midtrans_transactions")
    .select("id,order_id,gross_amount,transaction_status")
    .eq("midtrans_order_id", orderId)
    .maybeSingle();
  if (transactionError || !transaction) return jsonResponse({ error: "Transaction reference not found." }, 404);
  if (Number(transaction.gross_amount) !== notificationAmount) {
    return jsonResponse({ error: "Transaction amount does not match." }, 400);
  }

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id,total_amount,payment_status,customer_payment_status,payment_provider")
    .eq("id", transaction.order_id)
    .maybeSingle();
  if (orderError || !order) return jsonResponse({ error: "Order not found." }, 404);
  if (Number(order.total_amount) !== notificationAmount) {
    return jsonResponse({ error: "Order total does not match the Midtrans amount." }, 400);
  }

  const rawStatus = String(payload.transaction_status ?? "pending").toLowerCase();
  const fraudStatus = String(payload.fraud_status ?? "").toLowerCase();
  const isPaid = (rawStatus === "settlement" || rawStatus === "capture")
    && statusCode === "200"
    && (!fraudStatus || fraudStatus === "accept");
  const normalizedStatus = rawStatus.toUpperCase().replace(/[^A-Z_]/g, "").slice(0, 40) || "UNKNOWN";
  const paymentType = String(payload.payment_type ?? "").slice(0, 80) || null;
  const bank = String(payload.bank ?? payload.va_numbers?.[0]?.bank ?? "").slice(0, 50) || null;
  const now = new Date().toISOString();
  const transactionTime = toIsoMidtransDate(payload.transaction_time);
  const settlementTime = toIsoMidtransDate(payload.settlement_time);

  const alreadyPaid = order.payment_status === "LUNAS" || order.customer_payment_status === "LUNAS";
  const previousStatus = String(transaction.transaction_status || "").toUpperCase();
  const keepSettledStatus = alreadyPaid && ["SETTLEMENT", "CAPTURE"].includes(previousStatus) && !isPaid;
  const storedStatus = keepSettledStatus ? previousStatus : normalizedStatus;

  const { error: updateTransactionError } = await supabase
    .from("midtrans_transactions")
    .update({
      transaction_status: storedStatus,
      transaction_id: String(payload.transaction_id ?? "") || null,
      payment_type: paymentType,
      bank,
      fraud_status: fraudStatus || null,
      status_code: statusCode,
      transaction_time: transactionTime,
      settlement_time: settlementTime,
      notification_payload: payload,
      signature_verified_at: now,
      updated_at: now,
    })
    .eq("id", transaction.id);
  if (updateTransactionError) return jsonResponse({ error: "Could not store transaction notification." }, 500);

  const orderUpdate: Record<string, unknown> = {
    payment_provider: "MIDTRANS",
    payment_gateway_order_id: orderId,
    payment_gateway_transaction_id: String(payload.transaction_id ?? "") || null,
    payment_gateway_payment_type: paymentType,
    payment_gateway_bank: bank,
    payment_gateway_transaction_time: transactionTime,
    payment_gateway_settlement_time: settlementTime,
  };

  if (isPaid) {
    Object.assign(orderUpdate, {
      payment_gateway_status: normalizedStatus,
      payment_status: "LUNAS",
      customer_payment_status: "LUNAS",
      paid_amount: notificationAmount,
      payment_verified_at: now,
    });
  } else if (!alreadyPaid) {
    orderUpdate.payment_gateway_status = normalizedStatus;
    orderUpdate.customer_payment_status = "DP";
  }
  // A late pending/expired notification must never downgrade a settled order.
  const { error: updateOrderError } = await supabase
    .from("orders")
    .update(orderUpdate)
    .eq("id", order.id);
  if (updateOrderError) return jsonResponse({ error: "Could not update order payment status." }, 500);

  return jsonResponse({ status: "ok" });
});
