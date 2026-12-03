import {
  callSasPayApi,
  completeSasPayTransactionOnce,
  getSupabaseClients,
  isValidUuid,
  readRawBodyBuffer,
  resolveSasPayConfig,
  verifyWebhookSignature,
} from './_helpers.js';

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

  try {
    const rawBuffer = await readRawBodyBuffer(req);
    const signature = req.headers?.['x-webhook-signature'];
    const timestamp = req.headers?.['x-webhook-timestamp'];
    const eventHeader = req.headers?.['x-webhook-event'];

    const sigCheck = verifyWebhookSignature(rawBuffer, signature, timestamp);
    if (!sigCheck.valid) {
      console.error('[SASPAY-ERROR] Signature webhook invalide:', sigCheck.reason);
      res.status(401).json({ error: 'Signature webhook invalide.', code: sigCheck.reason });
      return;
    }

    let payload = {};
    try {
      payload = rawBuffer.length > 0 ? JSON.parse(rawBuffer.toString('utf8')) : {};
    } catch {
      res.status(400).json({ error: 'JSON webhook invalide.' });
      return;
    }

    const CATALOG_EVENTS = new Set([
      'transaction.created',
      'transaction.success',
      'transaction.failed',
      'transaction.cancelled',
      'settlement.requested',
      'settlement.approved',
      'settlement.success',
      'settlement.failed',
      'settlement.cancelled',
      'wallet_transfer.requested',
      'wallet_transfer.completed',
      'wallet_transfer.rejected',
      'webhook.test',
    ]);

    const event = String(payload.event || eventHeader || '').trim();
    const data = payload.data && typeof payload.data === 'object' ? payload.data : {};

    if (!CATALOG_EVENTS.has(event)) {
      res.status(200).json({ received: true, ignored: true });
      return;
    }

    if (event === 'webhook.test') {
      res.status(200).json({ received: true, test: true });
      return;
    }

    const paymentId = typeof data.id === 'string' ? data.id.trim() : '';
    const sessionId =
      typeof data.checkout_session_id === 'string'
        ? data.checkout_session_id.trim()
        : typeof data.session_id === 'string'
        ? data.session_id.trim()
        : null;

    if (event === 'transaction.success' && isValidUuid(paymentId)) {
      const saspayCfg = resolveSasPayConfig();
      if (!saspayCfg.ok) {
        console.error('[SASPAY-ERROR] Configuration SasPay manquante dans webhook.');
        res.status(500).json({ error: saspayCfg.message });
        return;
      }

      // Toujours vérifier le statut réel chez SasPay avant de créditer
      const verifyRes = await callSasPayApi({
        baseUrl: saspayCfg.baseUrl,
        secretKey: saspayCfg.secretKey,
        path: `/payments/${encodeURIComponent(paymentId)}/verify/`,
        method: 'GET',
      });

      const verified = verifyRes.parsed?.data || verifyRes.parsed || {};
      if (verifyRes.ok && String(verified.status || '').toUpperCase() === 'SUCCESS') {
        const { serviceClient } = getSupabaseClients();
        const meta = data.metadata && typeof data.metadata === 'object' ? data.metadata : {};
        const amountNumeric = Number(
          verified.requested_amount || verified.charged || verified.amount || verified.net_amount || 0
        );

        await completeSasPayTransactionOnce({
          dbClient: serviceClient,
          sessionId,
          paymentId,
          userId: typeof meta.user_id === 'string' ? meta.user_id : null,
          amountNumeric,
          currency: verified.currency || 'XOF',
          planId: typeof meta.plan_id === 'string' ? meta.plan_id : null,
        });
      }
    } else if (
      (event === 'transaction.failed' || event === 'transaction.cancelled') &&
      (isValidUuid(paymentId) || isValidUuid(sessionId))
    ) {
      const { serviceClient } = getSupabaseClients();
      if (serviceClient) {
        if (sessionId) {
          await serviceClient
            .from('transactions')
            .update({ status: 'failed', saspay_payment_id: paymentId || null })
            .eq('saspay_session_id', sessionId)
            .eq('status', 'pending');
        } else if (paymentId) {
          await serviceClient
            .from('transactions')
            .update({ status: 'failed' })
            .eq('saspay_payment_id', paymentId)
            .eq('status', 'pending');
        }
      }
    }

    res.status(200).json({ received: true });
  } catch (err) {
    console.error('[SASPAY-ERROR] Exception webhook:', err);
    res.status(500).json({ error: 'Erreur interne webhook.' });
  }
}
