import {
  creditUserWallet,
  getSupabaseClients,
  isValidUuid,
  readRawBodyBuffer,
} from '../saspay/_helpers.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const PAID_STATUSES = new Set(['PAID', 'SUCCESS', 'SUCCEEDED', 'COMPLETED', 'VALIDATED', 'SUCCESSFUL']);
const PAID_EVENTS = new Set([
  'payment.succeeded',
  'payment.success',
  'payment.completed',
  'payment.paid',
  'transaction.succeeded',
  'transaction.completed',
]);

const FAILED_STATUSES = new Set(['FAILED', 'CANCELLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'ERROR']);
const FAILED_EVENTS = new Set([
  'payment.failed',
  'payment.cancelled',
  'payment.canceled',
  'payment.expired',
]);

async function findSonaraPayTransaction(serviceClient, { paymentId, reference }) {
  if (reference) {
    const byRef = await serviceClient
      .from('transactions')
      .select('*')
      .eq('sonarapay_reference', reference)
      .maybeSingle();
    if (!byRef.error && byRef.data) return byRef.data;

    const byReceipt = await serviceClient
      .from('transactions')
      .select('*')
      .eq('receipt_ref', reference)
      .maybeSingle();
    if (!byReceipt.error && byReceipt.data) return byReceipt.data;
  }

  if (paymentId) {
    const byPayId = await serviceClient
      .from('transactions')
      .select('*')
      .eq('sonarapay_payment_id', paymentId)
      .maybeSingle();
    if (!byPayId.error && byPayId.data) return byPayId.data;

    const byReceiptPay = await serviceClient
      .from('transactions')
      .select('*')
      .eq('receipt_ref', paymentId)
      .maybeSingle();
    if (!byReceiptPay.error && byReceiptPay.data) return byReceiptPay.data;

    if (isValidUuid(paymentId)) {
      const byUuid = await serviceClient
        .from('transactions')
        .select('*')
        .eq('id', paymentId)
        .maybeSingle();
      if (!byUuid.error && byUuid.data) return byUuid.data;
    }
  }

  return null;
}

export default async function handler(req, res) {
  // Règle 5 : Répondre TOUJOURS 200 OK, sinon SonaraPay désactive le webhook
  try {
    if (req.method !== 'POST') {
      res.status(200).json({ received: true });
      return;
    }

    const rawBuffer = await readRawBodyBuffer(req);
    const rawStr = rawBuffer.toString('utf8').trim();
    let payload = {};
    if (rawStr) {
      try {
        payload = JSON.parse(rawStr);
      } catch {
        res.status(200).json({ received: true, ignored: true, reason: 'invalid_json' });
        return;
      }
    }

    const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload || {};
    const rawEvent = String(payload?.event || payload?.type || data?.event || '').trim().toLowerCase();
    const rawStatus = String(
      data?.status || payload?.status || payload?.paymentStatus || data?.paymentStatus || ''
    )
      .trim()
      .toUpperCase();

    const paymentId = String(
      data?.id || data?.paymentId || data?.payment_id || payload?.paymentId || payload?.payment_id || ''
    ).trim();
    const reference = String(
      data?.reference ||
        data?.idempotencyKey ||
        data?.idempotency_key ||
        payload?.reference ||
        payload?.idempotencyKey ||
        payload?.idempotency_key ||
        ''
    ).trim();

    if (!paymentId && !reference) {
      res.status(200).json({ received: true, ignored: true, reason: 'missing_reference' });
      return;
    }

    const { serviceClient } = getSupabaseClients();
    if (!serviceClient) {
      console.error('[SONARAPAY-WEBHOOK] SUPABASE_SERVICE_ROLE_KEY manquante');
      res.status(200).json({ received: true, processed: false });
      return;
    }

    const existingTx = await findSonaraPayTransaction(serviceClient, { paymentId, reference });
    if (!existingTx) {
      res.status(200).json({ received: true, matched: false });
      return;
    }

    const currentStatus = String(existingTx.status || '').toLowerCase();
    if (currentStatus === 'validé' || currentStatus === 'completed' || currentStatus === 'paid') {
      res.status(200).json({ received: true, already_processed: true, transaction_id: existingTx.id });
      return;
    }

    const isPaid = PAID_STATUSES.has(rawStatus) || PAID_EVENTS.has(rawEvent);
    const isFailed = !isPaid && (FAILED_STATUSES.has(rawStatus) || FAILED_EVENTS.has(rawEvent));

    if (isPaid) {
      let updatedRow = null;
      for (const targetStatus of ['validé', 'completed']) {
        const updatePayload = {
          status: targetStatus,
          ...(paymentId ? { sonarapay_payment_id: paymentId } : {}),
        };
        let updRes = await serviceClient
          .from('transactions')
          .update(updatePayload)
          .eq('id', existingTx.id)
          .in('status', ['en_attente', 'pending'])
          .select('*')
          .maybeSingle();

        if (updRes.error && /Could not find the 'sonarapay_payment_id'/i.test(updRes.error.message || '')) {
          updRes = await serviceClient
            .from('transactions')
            .update({ status: targetStatus })
            .eq('id', existingTx.id)
            .in('status', ['en_attente', 'pending'])
            .select('*')
            .maybeSingle();
        }

        if (!updRes.error) {
          updatedRow = updRes.data;
          break;
        }

        if (
          targetStatus === 'validé' &&
          (updRes.error.code === '23514' || /transactions_status_check/i.test(updRes.error.message || ''))
        ) {
          continue;
        }
        throw updRes.error;
      }

      if (updatedRow) {
        const creditAmount = Number(updatedRow.net_amount || updatedRow.amount || data?.amount || 0);
        if (creditAmount > 0 && updatedRow.user_id) {
          await creditUserWallet(serviceClient, updatedRow.user_id, creditAmount);
        }
      }

      res.status(200).json({
        received: true,
        validated: Boolean(updatedRow),
        transaction_id: existingTx.id,
      });
      return;
    }

    if (isFailed) {
      await serviceClient
        .from('transactions')
        .update({ status: 'failed' })
        .eq('id', existingTx.id)
        .in('status', ['en_attente', 'pending']);

      res.status(200).json({ received: true, failed: true, transaction_id: existingTx.id });
      return;
    }

    res.status(200).json({ received: true, status: rawStatus || rawEvent || 'pending' });
  } catch (err) {
    console.error('[SONARAPAY-WEBHOOK-ERROR]', err);
    if (!res.headersSent) {
      res.status(200).json({ received: true, handled_error: true });
    }
  }
}
