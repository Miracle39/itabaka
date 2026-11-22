import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, jsonResponse, parseJsonBody } from "../_shared/cors.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method tidak didukung." }, 405);

  const body = await parseJsonBody(req);
  const orderId = typeof body?.order_id === "string" ? body.order_id.trim() : "";
  const proofToken = typeof body?.proof_token === "string" ? body.proof_token.trim() : "";
  if (!orderId || !proofToken) return jsonResponse({ error: "Data invoice tidak lengkap." }, 400);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Konfigurasi Supabase Edge Function belum lengkap." }, 500);
  }

  const supabase = createClient(
    supabaseUrl,
    serviceRoleKey,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id,invoice_no,payment_status,customer_payment_status,payment_provider,payment_gateway_status,payment_gateway_payment_type,payment_gateway_bank,payment_gateway_order_id,payment_gateway_transaction_id,payment_gateway_transaction_time,payment_gateway_settlement_time,paid_amount,total_amount,payment_amount_due,proof_token")
    .eq("id", orderId)
    .eq("proof_token", proofToken)
    .maybeSingle();
  if (orderError || !order) return jsonResponse({ error: "Invoice tidak ditemukan." }, 404);

  const { data: transaction } = await supabase
    .from("midtrans_transactions")
    .select("midtrans_order_id,redirect_url,gross_amount,transaction_status,payment_type,bank,transaction_id,transaction_time,settlement_time,created_at")
    .eq("order_id", order.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return jsonResponse({
    order: {
      invoice_no: order.invoice_no,
      payment_status: order.payment_status,
      customer_payment_status: order.customer_payment_status,
      payment_provider: order.payment_provider,
      payment_gateway_status: order.payment_gateway_status,
      payment_gateway_payment_type: order.payment_gateway_payment_type,
      payment_gateway_bank: order.payment_gateway_bank,
      payment_gateway_order_id: order.payment_gateway_order_id,
      payment_gateway_transaction_id: order.payment_gateway_transaction_id,
      payment_gateway_transaction_time: order.payment_gateway_transaction_time,
      payment_gateway_settlement_time: order.payment_gateway_settlement_time,
      paid_amount: order.paid_amount,
      total_amount: order.total_amount,
      payment_amount_due: order.payment_amount_due,
    },
    transaction: transaction ? {
      midtrans_order_id: transaction.midtrans_order_id,
      redirect_url: transaction.redirect_url,
      gross_amount: transaction.gross_amount,
      transaction_status: transaction.transaction_status,
      payment_type: transaction.payment_type,
      bank: transaction.bank,
      transaction_id: transaction.transaction_id,
      transaction_time: transaction.transaction_time,
      settlement_time: transaction.settlement_time,
    } : null,
  });
});
