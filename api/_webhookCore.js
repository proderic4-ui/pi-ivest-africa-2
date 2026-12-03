import {
  callSasPayApi,
  completeSasPayTransactionOnce,
  creditUserWallet,
  getSupabaseClients,
  isValidUuid,
  readRawBodyBuffer,
  resolveSasPayConfig,
  verifyWebhookSignature,
} from './saspay/_helpers.js';

const PAID_STATUSES = new Set([
  'PAID',
  'SUCCESS',
  'SUCCEEDED',
  'COMPLETED',
  'VALIDATED',
  'SUCCESSFUL',
  'VALIDE',
  'VALIDÉ',
  'CONFIRMED',
  'SETTLED',
  'APPROVED',
  'CAPTURED',
  'DONE',
  'OK',
  'PAYE',
  'PAYÉ',
]);

const PAID_EVENTS = new Set([
  'payment.succeeded',
  'payment.success',
  'payment.completed',
  'payment.paid',
  'payment.validated',
  'payment.approved',
  'payment.confirmed',
  'payment.settled',
  'transaction.succeeded',
  'transaction.success',
  'transaction.completed',
  'transaction.paid',
  'charge.succeeded',
  'charge.completed',
  'charge.paid',
  'payin.success',
  'payin.completed',
  'payin.paid',
  'deposit.success',
  'deposit.completed',
]);

const FAILED_STATUSES = new Set([
  'FAILED',
  'FAIL',
  'CANCELLED',
  'CANCELED',
  'EXPIRED',
  'REJECTED',
  'DECLINED',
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
  'payment.declined',
  'transaction.failed',
  'transaction.cancelled',
  'transaction.expired',
  'payin.failed',
]);

const ALREADY_FINAL_STATUSES = new Set([
  'success',
  'validé',
  'valide',
  'completed',
  'paid',
  'approved',
]);

function collectReferenceCandidates(payload, headers = {}) {
  const candidates = [];
  const seen = new Set();
  const add = (val) => {
    const clean = String(val ?? '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      candidates.push(clean);
    }
  };

  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
  const payment =
    (payload?.payment && typeof payload.payment === 'object' ? payload.payment : null) ||
    (data?.payment && typeof data.payment === 'object' ? data.payment : null) ||
    {};
  const transaction =
    (payload?.transaction && typeof payload.transaction === 'object' ? payload.transaction : null) ||
    (data?.transaction && typeof data.transaction === 'object' ? data.transaction : null) ||
    {};
  const meta =
    (data.metadata && typeof data.metadata === 'object' ? data.metadata : null) ||
    (payload?.metadata && typeof payload.metadata === 'object' ? payload.metadata : null) ||
    {};

  // Priorité aux références explicites (commande-xxx, reference, idempotencyKey, paymentId)
  const fields = [
    payload?.reference,
    payload?.idempotencyKey,
    payload?.idempotency_key,
    headers?.['x-idempotency-key'],
    headers?.['idempotency-key'],
    payload?.merchantReference,
    payload?.merchant_reference,
    payload?.externalReference,
    payload?.external_reference,
    payload?.externalId,
    payload?.external_id,
    payload?.orderId,
    payload?.order_id,
    payload?.txRef,
    payload?.tx_ref,
    data?.reference,
    data?.idempotencyKey,
    data?.idempotency_key,
    data?.merchantReference,
    data?.merchant_reference,
    data?.externalReference,
    data?.external_reference,
    data?.externalId,
    data?.external_id,
    data?.orderId,
    data?.order_id,
    data?.txRef,
    data?.tx_ref,
    payment?.reference,
    payment?.idempotencyKey,
    payment?.idempotency_key,
    transaction?.reference,
    meta?.reference,
    meta?.idempotencyKey,
    meta?.idempotency_key,
    payload?.paymentId,
    payload?.payment_id,
    payload?.transactionId,
    payload?.transaction_id,
    data?.paymentId,
    data?.payment_id,
    data?.transactionId,
    data?.transaction_id,
    data?.checkout_session_id,
    data?.session_id,
    payment?.paymentId,
    payment?.payment_id,
    payment?.id,
    transaction?.paymentId,
    transaction?.id,
    data?.id,
    payload?.id,
    meta?.transaction_id,
  ];

  for (const val of fields) {
    add(val);
  }
  return candidates;
}

export async function findTransactionByReference(dbClient, candidates) {
  for (const ref of candidates) {
    // 0. Par colonne reference exacte
    const byExactRef = await dbClient
      .from('transactions')
      .select('*')
      .eq('reference', ref)
      .maybeSingle();
    if (!byExactRef.error && byExactRef.data) return byExactRef.data;

    // 1. Par sonarapay_reference
    const bySonaraRef = await dbClient
      .from('transactions')
      .select('*')
      .eq('sonarapay_reference', ref)
      .maybeSingle();
    if (!bySonaraRef.error && bySonaraRef.data) return bySonaraRef.data;

    // 2. Par sonarapay_payment_id
    const bySonaraPay = await dbClient
      .from('transactions')
      .select('*')
      .eq('sonarapay_payment_id', ref)
      .maybeSingle();
    if (!bySonaraPay.error && bySonaraPay.data) return bySonaraPay.data;

    // 3. Par saspay_payment_id
    const bySasPayId = await dbClient
      .from('transactions')
      .select('*')
      .eq('saspay_payment_id', ref)
      .maybeSingle();
    if (!bySasPayId.error && bySasPayId.data) return bySasPayId.data;

    // 4. Par saspay_session_id
    const bySasSession = await dbClient
      .from('transactions')
      .select('*')
      .eq('saspay_session_id', ref)
      .maybeSingle();
    if (!bySasSession.error && bySasSession.data) return bySasSession.data;

    // 5. Par receipt_ref
    const byReceipt = await dbClient
      .from('transactions')
      .select('*')
      .eq('receipt_ref', ref)
      .maybeSingle();
    if (!byReceipt.error && byReceipt.data) return byReceipt.data;

    // 6. Par id UUID exact
    if (isValidUuid(ref)) {
      const byId = await dbClient
        .from('transactions')
        .select('*')
        .eq('id', ref)
        .maybeSingle();
      if (!byId.error && byId.data) return byId.data;
    }

    // 7. Repli sûr par tag exact dans description ("Réf <ref>", "ID <ref>", "ExtRef <ref>") si colonne dédiée pas encore migrée
    if (ref.length >= 10 && /^[a-zA-Z0-9_-]+$/.test(ref)) {
      const escaped = ref.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      const byDescRef = await dbClient
        .from('transactions')
        .select('*')
        .or(
          `description.ilike.%Réf ${escaped}%,description.ilike.%ID ${escaped}%,description.ilike.%ExtRef ${escaped}%`
        )
        .limit(1)
        .maybeSingle();
      if (!byDescRef.error && byDescRef.data) return byDescRef.data;
    }
  }
  return null;
}

export async function writeWebhookLog(dbClient, entry) {
  if (!dbClient) return;
  try {
    const payload = {
      provider: entry.provider || 'unknown',
      reference: entry.reference || null,
      amount: entry.amount !== undefined && entry.amount !== null ? Number(entry.amount) : null,
      received_status: entry.receivedStatus || null,
      transaction_id: entry.transactionId || null,
      matched: Boolean(entry.matched),
      processed: Boolean(entry.processed),
      raw_payload: entry.rawPayload ?? null,
      error_message: entry.errorMessage || null,
      created_at: new Date().toISOString(),
    };

    const { error } = await dbClient.from('webhook_logs').insert(payload);
    if (error) {
      console.warn('[WEBHOOK-LOG-WARN]', error.message);
    }
  } catch (err) {
    console.warn('[WEBHOOK-LOG-EXCEPTION]', err instanceof Error ? err.message : err);
  }
}

export async function validateAndCreditTransaction({
  dbClient,
  existingTx,
  externalPaymentId,
  fallbackAmount,
}) {
  const creditAmount = Number(existingTx.amount || fallbackAmount || 0);

  // 1. Appel atomique PostgreSQL : verrou FOR UPDATE + status = 'success' + solde = solde + montant
  for (const rpcStatus of ['success', 'validé']) {
    const { data: rpcData, error: rpcErr } = await dbClient.rpc('credit_deposit_atomic', {
      p_transaction_id: existingTx.id,
      p_new_status: rpcStatus,
      p_external_payment_id: externalPaymentId || null,
      p_fallback_amount: creditAmount,
    });

    if (!rpcErr && rpcData && typeof rpcData === 'object' && rpcData.ok === true) {
      return {
        alreadyProcessed: Boolean(rpcData.already_processed),
        creditedAmount: Number(rpcData.credited_amount || 0),
        newBalance:
          rpcData.new_balance !== undefined && rpcData.new_balance !== null
            ? Number(rpcData.new_balance)
            : null,
      };
    }

    if (
      rpcErr &&
      rpcStatus === 'success' &&
      (rpcErr.code === '23514' || /transactions_status_check/i.test(rpcErr.message || ''))
    ) {
      continue;
    }
    break;
  }

  // 2. Repli atomique conditionnel si la fonction RPC SQL n'a pas encore été exécutée dans Supabase
  let updatedRow = null;
  for (const targetStatus of ['success', 'validé', 'completed']) {
    const updatePayload = {
      status: targetStatus,
      net_amount: creditAmount > 0 ? creditAmount : existingTx.net_amount,
    };
    if (externalPaymentId) {
      const pm = String(existingTx.payment_method || '').toLowerCase();
      if (pm.includes('sonarapay')) {
        updatePayload.sonarapay_payment_id = externalPaymentId;
      } else {
        updatePayload.saspay_payment_id = existingTx.saspay_payment_id || externalPaymentId;
      }
    }

    let updRes = await dbClient
      .from('transactions')
      .update(updatePayload)
      .eq('id', existingTx.id)
      .in('status', ['en_attente', 'pending'])
      .select('*')
      .maybeSingle();

    if (
      updRes.error &&
      /Could not find the '(sonarapay_payment_id|saspay_payment_id)'/i.test(updRes.error.message || '')
    ) {
      delete updatePayload.sonarapay_payment_id;
      delete updatePayload.saspay_payment_id;
      updRes = await dbClient
        .from('transactions')
        .update(updatePayload)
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
      targetStatus !== 'completed' &&
      (updRes.error.code === '23514' || /transactions_status_check/i.test(updRes.error.message || ''))
    ) {
      continue;
    }

    throw updRes.error;
  }

  if (!updatedRow) {
    return { alreadyProcessed: true, creditedAmount: 0, newBalance: null };
  }

  const finalCredit = Number(updatedRow.amount || creditAmount || 0);
  let newBalance = null;
  if (finalCredit > 0 && updatedRow.user_id) {
    newBalance = await creditUserWallet(dbClient, updatedRow.user_id, finalCredit);
  }

  return { alreadyProcessed: false, creditedAmount: finalCredit, newBalance };
}

export async function handleUnifiedWebhook(req, res, forcedProvider = null) {
  const { serviceClient } = getSupabaseClients();

  // Règle absolue : TOUJOURS répondre 200 OK
  try {
    if (req.method !== 'POST') {
      res.status(200).json({ received: true, ok: true });
      return;
    }

    const rawBuffer = await readRawBodyBuffer(req);
    const rawStr = rawBuffer.toString('utf8').trim();

    let payload = {};
    if (rawStr) {
      try {
        payload = JSON.parse(rawStr);
      } catch {
        await writeWebhookLog(serviceClient, {
          provider: forcedProvider || 'unknown',
          reference: null,
          amount: null,
          receivedStatus: 'invalid_json',
          matched: false,
          processed: false,
          rawPayload: { raw: rawStr.slice(0, 500) },
          errorMessage: 'invalid_json',
        });
        res.status(200).json({ received: true, ignored: true, reason: 'invalid_json' });
        return;
      }
    }

    const signatureHeader = req.headers?.['x-webhook-signature'];
    const timestampHeader = req.headers?.['x-webhook-timestamp'];
    const eventHeader = req.headers?.['x-webhook-event'];

    const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
    const payment =
      (payload?.payment && typeof payload.payment === 'object' ? payload.payment : null) ||
      (data?.payment && typeof data.payment === 'object' ? data.payment : null) ||
      {};
    const transaction =
      (payload?.transaction && typeof payload.transaction === 'object' ? payload.transaction : null) ||
      (data?.transaction && typeof data.transaction === 'object' ? data.transaction : null) ||
      {};
    const rawEvent = String(
      payload?.event ||
        payload?.event_type ||
        payload?.type ||
        data?.event ||
        eventHeader ||
        ''
    )
      .trim()
      .toLowerCase();
    const rawStatus = String(
      payload?.status ||
        payload?.paymentStatus ||
        payload?.payment_status ||
        payload?.state ||
        data?.status ||
        data?.paymentStatus ||
        data?.payment_status ||
        data?.state ||
        payment?.status ||
        payment?.state ||
        transaction?.status ||
        ''
    )
      .trim()
      .toUpperCase();

    const looksLikeSasPay =
      forcedProvider === 'saspay' ||
      Boolean(signatureHeader || eventHeader) ||
      (rawEvent.startsWith('transaction.') && (Boolean(data?.checkout_session_id) || Boolean(data?.id)));

    const provider = forcedProvider || (looksLikeSasPay ? 'saspay' : 'sonarapay');

    const candidates = collectReferenceCandidates(payload, req.headers);
    const primaryReference = candidates[0] || null;
    const receivedAmountRaw =
      payload?.amount ??
      data?.amount ??
      data?.requested_amount ??
      data?.charged ??
      data?.net_amount ??
      payment?.amount ??
      transaction?.amount ??
      null;
    const receivedAmount =
      receivedAmountRaw !== null && Number.isFinite(Number(receivedAmountRaw))
        ? Number(receivedAmountRaw)
        : null;
    const receivedStatusLabel = rawStatus || rawEvent || 'unknown';

    if (rawEvent === 'webhook.test') {
      await writeWebhookLog(serviceClient, {
        provider,
        reference: primaryReference || 'webhook.test',
        amount: receivedAmount,
        receivedStatus: receivedStatusLabel,
        matched: false,
        processed: true,
        rawPayload: payload,
      });
      res.status(200).json({ received: true, test: true });
      return;
    }

    if (!serviceClient) {
      console.error('[WEBHOOK-ERROR] SUPABASE_SERVICE_ROLE_KEY manquante');
      res.status(200).json({ received: true, processed: false, reason: 'missing_service_key' });
      return;
    }

    // Si webhook SasPay avec signature configurée, vérifier la signature HMAC
    if (provider === 'saspay' && signatureHeader && (process.env.SASPAY_WEBHOOK_SECRET || '').trim()) {
      const sigCheck = verifyWebhookSignature(rawBuffer, signatureHeader, timestampHeader);
      if (!sigCheck.valid) {
        await writeWebhookLog(serviceClient, {
          provider: 'saspay',
          reference: primaryReference,
          amount: receivedAmount,
          receivedStatus: receivedStatusLabel,
          matched: false,
          processed: false,
          rawPayload: payload,
          errorMessage: `saspay_sig:${sigCheck.reason}`,
        });
        res.status(200).json({ received: true, ignored: true, reason: sigCheck.reason });
        return;
      }
    }

    if (candidates.length === 0) {
      await writeWebhookLog(serviceClient, {
        provider,
        reference: null,
        amount: receivedAmount,
        receivedStatus: receivedStatusLabel,
        matched: false,
        processed: false,
        rawPayload: payload,
        errorMessage: 'missing_reference',
      });
      res.status(200).json({ received: true, ignored: true, reason: 'missing_reference' });
      return;
    }

    // Règle 2 : Chercher la transaction dans Supabase par référence exacte / payment_id
    const existingTx = await findTransactionByReference(serviceClient, candidates);

    if (!existingTx) {
      // Si c'est un événement SasPay transaction.success sans ligne locale préalable, tenter completeSasPayTransactionOnce
      if (provider === 'saspay' && rawEvent === 'transaction.success') {
        const paymentId = typeof data?.id === 'string' ? data.id.trim() : '';
        const sessionId =
          typeof data?.checkout_session_id === 'string'
            ? data.checkout_session_id.trim()
            : typeof data?.session_id === 'string'
            ? data.session_id.trim()
            : null;
        const meta = data?.metadata && typeof data.metadata === 'object' ? data.metadata : {};
        const saspayCfg = resolveSasPayConfig();
        if (saspayCfg.ok && isValidUuid(paymentId)) {
          const verifyRes = await callSasPayApi({
            baseUrl: saspayCfg.baseUrl,
            secretKey: saspayCfg.secretKey,
            path: `/payments/${encodeURIComponent(paymentId)}/verify/`,
            method: 'GET',
          });
          const verified = verifyRes.parsed?.data || verifyRes.parsed || {};
          if (verifyRes.ok && String(verified.status || '').toUpperCase() === 'SUCCESS') {
            const amountNum = Number(
              verified.requested_amount || verified.charged || verified.amount || verified.net_amount || 0
            );
            const completed = await completeSasPayTransactionOnce({
              dbClient: serviceClient,
              sessionId,
              paymentId,
              userId: typeof meta.user_id === 'string' ? meta.user_id : null,
              amountNumeric: amountNum,
              currency: verified.currency || 'XOF',
              planId: typeof meta.plan_id === 'string' ? meta.plan_id : null,
            });
            await writeWebhookLog(serviceClient, {
              provider: 'saspay',
              reference: paymentId,
              amount: amountNum,
              receivedStatus: receivedStatusLabel,
              transactionId: completed.transactionId,
              matched: Boolean(completed.transactionId),
              processed: !completed.alreadyCompleted,
              rawPayload: payload,
            });
            res.status(200).json({ received: true, transaction_id: completed.transactionId });
            return;
          }
        }
      }

      await writeWebhookLog(serviceClient, {
        provider,
        reference: primaryReference,
        amount: receivedAmount,
        receivedStatus: receivedStatusLabel,
        matched: false,
        processed: false,
        rawPayload: payload,
        errorMessage: 'transaction_not_found',
      });
      res.status(200).json({ received: true, matched: false });
      return;
    }

    // Règle 3 : Si déjà validée / success, ne crédite PAS une 2ème fois
    const currentStatus = String(existingTx.status || '').toLowerCase();
    if (ALREADY_FINAL_STATUSES.has(currentStatus)) {
      await writeWebhookLog(serviceClient, {
        provider,
        reference: primaryReference,
        amount: receivedAmount ?? existingTx.amount,
        receivedStatus: receivedStatusLabel,
        transactionId: existingTx.id,
        matched: true,
        processed: false,
        rawPayload: payload,
        errorMessage: 'already_validated',
      });
      res.status(200).json({
        received: true,
        already_processed: true,
        transaction_id: existingTx.id,
      });
      return;
    }

    let isPaid = PAID_STATUSES.has(rawStatus) || PAID_EVENTS.has(rawEvent);
    const isFailed = !isPaid && (FAILED_STATUSES.has(rawStatus) || FAILED_EVENTS.has(rawEvent));

    const externalPaymentId = String(
      data?.id ||
        data?.paymentId ||
        data?.payment_id ||
        payment?.id ||
        transaction?.id ||
        payload?.paymentId ||
        payload?.payment_id ||
        payload?.id ||
        ''
    ).trim();

    // Pour SasPay, si le webhook arrive avec transaction.success et qu'on a la clé SasPay, confirmer via verify si disponible
    if (provider === 'saspay' && isPaid && isValidUuid(externalPaymentId)) {
      const saspayCfg = resolveSasPayConfig();
      if (saspayCfg.ok) {
        try {
          const verifyRes = await callSasPayApi({
            baseUrl: saspayCfg.baseUrl,
            secretKey: saspayCfg.secretKey,
            path: `/payments/${encodeURIComponent(externalPaymentId)}/verify/`,
            method: 'GET',
          });
          const verified = verifyRes.parsed?.data || verifyRes.parsed || {};
          const vStatus = String(verified?.status || '').toUpperCase();
          if (verifyRes.ok && vStatus && !['SUCCESS', 'PAID', 'COMPLETED', 'SUCCEEDED'].includes(vStatus)) {
            isPaid = false;
          }
        } catch {
          // Si verify échoue temporairement mais la signature est valide / statut success, continuer
        }
      }
    }

    if (isPaid) {
      const creditResult = await validateAndCreditTransaction({
        dbClient: serviceClient,
        existingTx,
        externalPaymentId,
        fallbackAmount: receivedAmount || 0,
      });

      await writeWebhookLog(serviceClient, {
        provider,
        reference: primaryReference,
        amount: creditResult.creditedAmount || receivedAmount || existingTx.amount,
        receivedStatus: receivedStatusLabel,
        transactionId: existingTx.id,
        matched: true,
        processed: !creditResult.alreadyProcessed,
        rawPayload: payload,
      });

      res.status(200).json({
        received: true,
        validated: !creditResult.alreadyProcessed,
        already_processed: creditResult.alreadyProcessed,
        transaction_id: existingTx.id,
        credited_amount: creditResult.creditedAmount,
      });
      return;
    }

    if (isFailed) {
      await serviceClient
        .from('transactions')
        .update({ status: 'failed' })
        .eq('id', existingTx.id)
        .in('status', ['en_attente', 'pending']);

      await writeWebhookLog(serviceClient, {
        provider,
        reference: primaryReference,
        amount: receivedAmount ?? existingTx.amount,
        receivedStatus: receivedStatusLabel,
        transactionId: existingTx.id,
        matched: true,
        processed: true,
        rawPayload: payload,
      });

      res.status(200).json({
        received: true,
        failed: true,
        transaction_id: existingTx.id,
      });
      return;
    }

    await writeWebhookLog(serviceClient, {
      provider,
      reference: primaryReference,
      amount: receivedAmount ?? existingTx.amount,
      receivedStatus: receivedStatusLabel,
      transactionId: existingTx.id,
      matched: true,
      processed: false,
      rawPayload: payload,
      errorMessage: 'unhandled_status',
    });

    res.status(200).json({ received: true, status: receivedStatusLabel });
  } catch (err) {
    console.error('[WEBHOOK-EXCEPTION]', err);
    await writeWebhookLog(serviceClient, {
      provider: forcedProvider || 'unknown',
      reference: null,
      amount: null,
      receivedStatus: 'exception',
      matched: false,
      processed: false,
      errorMessage: err instanceof Error ? err.message : 'unknown_exception',
    });
    if (!res.headersSent) {
      res.status(200).json({ received: true, handled_error: true });
    }
  }
}
