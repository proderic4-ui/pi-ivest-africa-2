import {
  callSasPayApi,
  completeSasPayTransactionOnce,
  getSupabaseClients,
  isValidUuid,
  readRawBodyBuffer,
  resolveSasPayConfig,
  verifyWebhookSignature,
} from './_helpers.js';
import { writeWebhookLog } from '../_webhookCore.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  const { serviceClient } = getSupabaseClients();

  try {
    const rawBuffer = await readRawBodyBuffer(req);
    const signatureHeader = req.headers?.['x-webhook-signature'];
    const timestampHeader = req.headers?.['x-webhook-timestamp'];
    const eventHeader = req.headers?.['x-webhook-event'];

    const sigCheck = verifyWebhookSignature(rawBuffer, signatureHeader, timestampHeader);
    if (!sigCheck.valid) {
      console.error('[SASPAY-WEBHOOK-ERROR] Signature invalide:', sigCheck.reason);
      await writeWebhookLog(serviceClient, {
        provider: 'saspay',
        reference: null,
        amount: null,
        receivedStatus: 'invalid_signature',
        matched: false,
        processed: false,
        errorMessage: sigCheck.reason,
      });
      res.status(401).json({ error: 'Signature webhook invalide.', reason: sigCheck.reason });
      return;
    }

    let payload;
    try {
      payload = JSON.parse(rawBuffer.toString('utf8') || '{}');
    } catch {
      await writeWebhookLog(serviceClient, {
        provider: 'saspay',
        reference: null,
        amount: null,
        receivedStatus: 'invalid_json',
        matched: false,
        processed: false,
        errorMessage: 'invalid_json',
      });
      res.status(400).json({ error: 'Payload JSON invalide.' });
      return;
    }

    const event = String(payload?.event || eventHeader || '').trim();
    const data = payload?.data || {};
    const paymentId = typeof data?.id === 'string' ? data.id.trim() : '';

    if (event === 'webhook.test') {
      await writeWebhookLog(serviceClient, {
        provider: 'saspay',
        reference: paymentId || 'webhook.test',
        amount: null,
        receivedStatus: 'webhook.test',
        matched: false,
        processed: true,
        rawPayload: payload,
      });
      res.status(200).json({ received: true, test: true });
      return;
    }

    if (event !== 'transaction.success') {
      await writeWebhookLog(serviceClient, {
        provider: 'saspay',
        reference: paymentId || null,
        amount: Number(data?.amount || data?.requested_amount || 0) || null,
        receivedStatus: event || 'ignored_event',
        matched: false,
        processed: false,
        rawPayload: payload,
      });
      res.status(200).json({ received: true, ignored: true, event });
      return;
    }

    const sessionId =
      typeof data?.checkout_session_id === 'string'
        ? data.checkout_session_id.trim()
        : typeof data?.session_id === 'string'
        ? data.session_id.trim()
        : null;

    if (!isValidUuid(paymentId)) {
      await writeWebhookLog(serviceClient, {
        provider: 'saspay',
        reference: paymentId || sessionId || null,
        amount: null,
        receivedStatus: event,
        matched: false,
        processed: false,
        rawPayload: payload,
        errorMessage: 'invalid_payment_id',
      });
      res.status(400).json({ error: 'Identifiant payment_id invalide dans le webhook.' });
      return;
    }

    const saspayConfig = resolveSasPayConfig();
    if (!saspayConfig.ok) {
      res.status(500).json({ error: saspayConfig.message });
      return;
    }

    // Re-vérification serveur obligatoire auprès de SasPay : seul status === 'SUCCESS' crédite le compte
    const verifyRes = await callSasPayApi({
      baseUrl: saspayConfig.baseUrl,
      secretKey: saspayConfig.secretKey,
      path: `/payments/${encodeURIComponent(paymentId)}/verify/`,
      method: 'GET',
    });

    const verified = verifyRes.parsed?.data || verifyRes.parsed;
    if (!verifyRes.ok || String(verified?.status || '').toUpperCase() !== 'SUCCESS') {
      await writeWebhookLog(serviceClient, {
        provider: 'saspay',
        reference: paymentId,
        amount: Number(data?.requested_amount || data?.amount || 0) || null,
        receivedStatus: String(verified?.status || 'UNKNOWN'),
        matched: false,
        processed: false,
        rawPayload: payload,
        errorMessage: 'saspay_verify_not_success',
      });
      res.status(200).json({
        received: true,
        verified: false,
        status: verified?.status || 'UNKNOWN',
      });
      return;
    }

    if (!serviceClient) {
      res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY manquante pour traiter le webhook.' });
      return;
    }

    const meta = (verified?.metadata && typeof verified.metadata === 'object'
      ? verified.metadata
      : data?.metadata) || {};

    const amountNumeric = Number(
      verified?.requested_amount ||
        verified?.charged ||
        verified?.amount ||
        verified?.net_amount ||
        data?.requested_amount ||
        data?.amount ||
        0
    );

    const completion = await completeSasPayTransactionOnce({
      dbClient: serviceClient,
      sessionId,
      paymentId,
      userId: typeof meta.user_id === 'string' ? meta.user_id : null,
      amountNumeric,
      currency: verified?.currency || data?.currency || 'XOF',
      planId: typeof meta.plan_id === 'string' ? meta.plan_id : null,
    });

    await writeWebhookLog(serviceClient, {
      provider: 'saspay',
      reference: paymentId,
      amount: completion.creditedAmount || amountNumeric,
      receivedStatus: String(verified?.status || 'SUCCESS'),
      transactionId: completion.transactionId,
      matched: Boolean(completion.transactionId),
      processed: !completion.alreadyCompleted,
      rawPayload: payload,
    });

    res.status(200).json({
      received: true,
      already_completed: completion.alreadyCompleted,
      transaction_id: completion.transactionId,
      credited_amount: completion.creditedAmount,
      new_balance: completion.newBalance,
    });
  } catch (err) {
    console.error('[SASPAY-WEBHOOK-ERROR]', err);
    await writeWebhookLog(serviceClient, {
      provider: 'saspay',
      reference: null,
      amount: null,
      receivedStatus: 'exception',
      matched: false,
      processed: false,
      errorMessage: err instanceof Error ? err.message : 'unknown_exception',
    });
    res.status(200).json({ received: true, handled_error: true });
  }
}
