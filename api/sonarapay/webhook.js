import {
  getSupabaseClients,
  isValidUuid,
  readJsonBody,
} from '../saspay/_helpers.js';

const PAID_STATUSES = new Set([
  'PAID',
  'SUCCESS',
  'SUCCEEDED',
  'COMPLETED',
  'VALIDATED',
  'SUCCESSFUL',
  'VALIDE',
  'VALIDÉ',
]);

const PAID_EVENTS = new Set([
  'payment.succeeded',
  'payment.success',
  'payment.completed',
  'payment.paid',
  'payment.validated',
  'transaction.succeeded',
  'transaction.success',
  'transaction.completed',
  'transaction.paid',
  'charge.succeeded',
  'charge.completed',
]);

const FAILED_STATUSES = new Set([
  'FAILED',
  'CANCELLED',
  'CANCELED',
  'EXPIRED',
  'REJECTED',
  'ERROR',
  'ECHOUE',
  'ÉCHOUÉ',
  'ANNULE',
  'ANNULÉ',
]);

const FAILED_EVENTS = new Set([
  'payment.failed',
  'payment.cancelled',
  'payment.canceled',
  'payment.expired',
  'payment.rejected',
  'transaction.failed',
  'transaction.cancelled',
  'transaction.expired',
]);

const ALREADY_FINAL_STATUSES = new Set(['validé', 'completed', 'paid', 'approved']);

function collectCandidateIdentifiers(payload) {
  const candidates = new Set();
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
  const payment = payload?.payment && typeof payload.payment === 'object' ? payload.payment : {};
  const meta =
    (data.metadata && typeof data.metadata === 'object' ? data.metadata : null) ||
    (payload?.metadata && typeof payload.metadata === 'object' ? payload.metadata : null) ||
    {};

  const fields = [
    payload?.idempotencyKey,
    payload?.idempotency_key,
    payload?.reference,
    payload?.merchantReference,
    payload?.merchant_reference,
    payload?.externalReference,
    payload?.external_reference,
    payload?.orderId,
    payload?.order_id,
    payload?.paymentId,
    payload?.payment_id,
    payload?.transactionId,
    payload?.transaction_id,
    payload?.id,
    data?.idempotencyKey,
    data?.idempotency_key,
    data?.reference,
    data?.merchantReference,
    data?.merchant_reference,
    data?.externalReference,
    data?.external_reference,
    data?.orderId,
    data?.order_id,
    data?.paymentId,
    data?.payment_id,
    data?.transactionId,
    data?.transaction_id,
    data?.id,
    payment?.id,
    payment?.reference,
    payment?.paymentId,
    meta?.reference,
    meta?.idempotencyKey,
    meta?.transaction_id,
  ];

  for (const val of fields) {
    const clean = String(val ?? '').trim();
    if (clean) candidates.add(clean);
  }
  return Array.from(candidates);
}

async function findMatchingTransaction(dbClient, candidates) {
  for (const ref of candidates) {
    // 1. Chercher par sonarapay_payment_id (si colonne existante)
    const { data: byPayId, error: payIdErr } = await dbClient
      .from('transactions')
      .select('*')
      .eq('sonarapay_payment_id', ref)
      .maybeSingle();
    if (!payIdErr && byPayId) return byPayId;

    // 2. Chercher par sonarapay_reference (si colonne existante)
    const { data: byRefCol, error: refColErr } = await dbClient
      .from('transactions')
      .select('*')
      .eq('sonarapay_reference', ref)
      .maybeSingle();
    if (!refColErr && byRefCol) return byRefCol;

    // 3. Chercher par receipt_ref
    const { data: byReceipt, error: receiptErr } = await dbClient
      .from('transactions')
      .select('*')
      .eq('receipt_ref', ref)
      .maybeSingle();
    if (!receiptErr && byReceipt) return byReceipt;

    // 4. Chercher par id UUID direct
    if (isValidUuid(ref)) {
      const { data: byId, error: idErr } = await dbClient
        .from('transactions')
        .select('*')
        .eq('id', ref)
        .maybeSingle();
      if (!idErr && byId) return byId;
    }
  }
  return null;
}

async function markTransactionValidated(dbClient, txId, paymentId) {
  const buildUpdate = (statusValue) => {
    const upd = { status: statusValue };
    if (paymentId) {
      upd.sonarapay_payment_id = paymentId;
    }
    return upd;
  };

  for (const targetStatus of ['validé', 'completed']) {
    const payload = buildUpdate(targetStatus);
    let res = await dbClient
      .from('transactions')
      .update(payload)
      .eq('id', txId)
      .in('status', ['en_attente', 'pending'])
      .select('*')
      .maybeSingle();

    if (res.error && /Could not find the 'sonarapay_payment_id'/i.test(res.error.message || '')) {
      delete payload.sonarapay_payment_id;
      res = await dbClient
        .from('transactions')
        .update(payload)
        .eq('id', txId)
        .in('status', ['en_attente', 'pending'])
        .select('*')
        .maybeSingle();
    }

    if (!res.error) {
      return res.data || null;
    }

    const msg = String(res.error.message || '');
    if (
      targetStatus === 'validé' &&
      (res.error.code === '23514' || /transactions_status_check/i.test(msg))
    ) {
      continue;
    }

    throw res.error;
  }

  return null;
}

async function creditUserWallet(dbClient, userId, amount) {
  const numericAmount = Number(amount || 0);
  if (!userId || !Number.isFinite(numericAmount) || numericAmount <= 0) return;

  const { data: profile, error: readErr } = await dbClient
    .from('profiles')
    .select('id, wallet_balance')
    .eq('id', userId)
    .maybeSingle();

  if (readErr || !profile) {
    throw readErr || new Error('Profil utilisateur introuvable lors du crédit SonaraPay.');
  }

  const nextBalance = Number(profile.wallet_balance || 0) + numericAmount;
  const { error: updErr } = await dbClient
    .from('profiles')
    .update({ wallet_balance: nextBalance })
    .eq('id', userId);

  if (updErr) throw updErr;
}

export default async function handler(req, res) {
  // Règle 5 : Toujours répondre 200 OK sinon SonaraPay désactive le webhook
  try {
    if (req.method !== 'POST') {
      res.status(200).json({ received: true, ok: true });
      return;
    }

    let payload = {};
    try {
      payload = await readJsonBody(req);
    } catch (parseErr) {
      console.error('[SONARAPAY-WEBHOOK] JSON invalide:', parseErr);
      res.status(200).json({ received: true, ignored: true, reason: 'invalid_json' });
      return;
    }

    const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
    const payment = payload?.payment && typeof payload.payment === 'object' ? payload.payment : {};

    const rawEvent = String(payload?.event || payload?.type || data?.event || '')
      .trim()
      .toLowerCase();
    const rawStatus = String(
      payload?.status || data?.status || payment?.status || ''
    )
      .trim()
      .toUpperCase();

    const isPaid = PAID_STATUSES.has(rawStatus) || PAID_EVENTS.has(rawEvent);
    const isFailed = !isPaid && (FAILED_STATUSES.has(rawStatus) || FAILED_EVENTS.has(rawEvent));

    const { serviceClient } = getSupabaseClients();
    if (!serviceClient) {
      console.error('[SONARAPAY-WEBHOOK] SUPABASE_SERVICE_ROLE_KEY manquante');
      res.status(200).json({ received: true, processed: false, reason: 'missing_service_key' });
      return;
    }

    const candidates = collectCandidateIdentifiers(payload);
    if (candidates.length === 0) {
      res.status(200).json({ received: true, ignored: true, reason: 'missing_reference' });
      return;
    }

    const existingTx = await findMatchingTransaction(serviceClient, candidates);
    if (!existingTx) {
      console.warn('[SONARAPAY-WEBHOOK] Transaction introuvable pour références:', candidates);
      res.status(200).json({ received: true, matched: false });
      return;
    }

    const currentStatus = String(existingTx.status || '').toLowerCase();
    if (ALREADY_FINAL_STATUSES.has(currentStatus)) {
      res.status(200).json({ received: true, already_validated: true, transaction_id: existingTx.id });
      return;
    }

    const externalPaymentId = String(
      data?.id ||
        data?.paymentId ||
        data?.payment_id ||
        payment?.id ||
        payload?.paymentId ||
        payload?.payment_id ||
        payload?.id ||
        ''
    ).trim();

    if (isPaid) {
      const updatedTx = await markTransactionValidated(
        serviceClient,
        existingTx.id,
        externalPaymentId
      );

      if (updatedTx && updatedTx.user_id) {
        const creditAmount = Number(
          updatedTx.amount ||
            existingTx.amount ||
            data?.amount ||
            payload?.amount ||
            0
        );
        await creditUserWallet(serviceClient, updatedTx.user_id, creditAmount);
      }

      res.status(200).json({
        received: true,
        validated: Boolean(updatedTx),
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

      res.status(200).json({
        received: true,
        failed: true,
        transaction_id: existingTx.id,
      });
      return;
    }

    res.status(200).json({ received: true, status: rawStatus || rawEvent || 'ignored' });
  } catch (err) {
    console.error('[SONARAPAY-WEBHOOK] Exception:', err);
    if (!res.headersSent) {
      res.status(200).json({ received: true, handled_error: true });
    }
  }
}
