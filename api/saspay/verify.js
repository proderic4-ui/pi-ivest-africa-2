import {
  authenticateRequest,
  callSasPayApi,
  completeSasPayTransactionOnce,
  extractSasPayError,
  isValidUuid,
  readJsonBody,
  resolveSasPayConfig,
} from './_helpers.js';

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.message });
      return;
    }

    const config = resolveSasPayConfig();
    if (!config.ok) {
      console.error('[SASPAY-ERROR]', { code: config.code, message: config.message });
      res.status(config.status).json({ error: config.message, code: config.code });
      return;
    }

    let paymentId = '';
    let sessionId = '';
    if (req.method === 'GET') {
      const q = req.query || {};
      paymentId = String(q.payment_id || '').trim();
      sessionId = String(q.session_id || '').trim();
    } else {
      const body = await readJsonBody(req);
      paymentId = String(body.payment_id || '').trim();
      sessionId = String(body.session_id || '').trim();
    }

    if (!isValidUuid(paymentId) && !isValidUuid(sessionId)) {
      res.status(400).json({ error: 'payment_id invalide.', code: 'invalid_payment_id' });
      return;
    }

    const dbClient = auth.serviceClient || auth.userClient;
    let ownTx = null;

    if (dbClient && isValidUuid(paymentId)) {
      const { data } = await dbClient
        .from('transactions')
        .select('id, user_id, amount, currency, plan_id, status, saspay_session_id, saspay_payment_id')
        .eq('saspay_payment_id', paymentId)
        .maybeSingle();
      if (data) ownTx = data;
    }

    if (!ownTx && dbClient && isValidUuid(sessionId)) {
      const { data } = await dbClient
        .from('transactions')
        .select('id, user_id, amount, currency, plan_id, status, saspay_session_id, saspay_payment_id')
        .eq('saspay_session_id', sessionId)
        .maybeSingle();
      if (data) ownTx = data;
    }

    if (ownTx && ownTx.user_id !== auth.user.id) {
      res.status(403).json({ error: 'Accès non autorisé à cette transaction.' });
      return;
    }

    // Si déjà finalisée en base (ex. via webhook), renvoyer immédiatement le statut payé
    const ownStatusLower = String(ownTx?.status || '').toLowerCase();
    if (
      ownTx &&
      (ownStatusLower === 'success' ||
        ownStatusLower === 'completed' ||
        ownStatusLower === 'paid' ||
        ownStatusLower === 'validé' ||
        ownStatusLower === 'valide')
    ) {
      let currentBalance = null;
      if (dbClient && ownTx.user_id) {
        const { data: prof } = await dbClient
          .from('profiles')
          .select('wallet_balance, balance, solde')
          .eq('id', ownTx.user_id)
          .maybeSingle();
        if (prof) {
          currentBalance = Number(prof.wallet_balance ?? prof.balance ?? prof.solde ?? 0);
        }
      }
      res.status(200).json({
        status: 'paid',
        paid: true,
        saspay_status: 'SUCCESS',
        payment_id: ownTx.saspay_payment_id || paymentId || null,
        session_id: ownTx.saspay_session_id || sessionId || null,
        amount: ownTx.amount || null,
        credited_amount: Number(ownTx.amount || 0),
        new_balance: currentBalance,
        currency: ownTx.currency || 'XOF',
      });
      return;
    }

    let resolvedPaymentId = isValidUuid(paymentId) ? paymentId : ownTx?.saspay_payment_id || '';
    let sessionStatus = 'PENDING';

    if (!resolvedPaymentId && isValidUuid(sessionId)) {
      const sessionRes = await callSasPayApi({
        baseUrl: config.baseUrl,
        secretKey: config.secretKey,
        path: `/checkout-sessions/${encodeURIComponent(sessionId)}/status/`,
        method: 'GET',
      });

      if (!sessionRes.ok) {
        if (sessionRes.status === 429 && sessionRes.retryAfterSeconds) {
          res.setHeader('Retry-After', String(sessionRes.retryAfterSeconds));
        }
        const errInfo = extractSasPayError(sessionRes.status, sessionRes.parsed);
        res.status(sessionRes.status).json({
          error:
            sessionRes.status === 429
              ? 'Limite de débit atteinte, veuillez patienter quelques secondes.'
              : errInfo.message,
          code: errInfo.code,
          status: sessionRes.status,
          detail: sessionRes.parsed,
        });
        return;
      }

      const sessionData = sessionRes.parsed?.data || sessionRes.parsed || {};
      sessionStatus = String(sessionData.status || 'PENDING').toUpperCase();
      if (sessionData.transaction_id && isValidUuid(sessionData.transaction_id)) {
        resolvedPaymentId = sessionData.transaction_id;
      }
    }

    let paymentVerifiedData = null;

    if (resolvedPaymentId && isValidUuid(resolvedPaymentId)) {
      const payRes = await callSasPayApi({
        baseUrl: config.baseUrl,
        secretKey: config.secretKey,
        path: `/payments/${encodeURIComponent(resolvedPaymentId)}/verify/`,
        method: 'GET',
      });

      if (!payRes.ok) {
        if (payRes.status === 429 && payRes.retryAfterSeconds) {
          res.setHeader('Retry-After', String(payRes.retryAfterSeconds));
        }
        const errInfo = extractSasPayError(payRes.status, payRes.parsed);
        res.status(payRes.status).json({
          error:
            payRes.status === 429
              ? 'Limite de débit atteinte, veuillez patienter quelques secondes.'
              : errInfo.message,
          code: errInfo.code,
          status: payRes.status,
        });
        return;
      }

      paymentVerifiedData = payRes.parsed?.data || payRes.parsed;
    }

    // Règle Skill SasPay : seul status === 'SUCCESS' sur GET /payments/{id}/verify/ autorise le crédit
    const verifiedPaymentStatus = String(paymentVerifiedData?.status || '').toUpperCase();

    let normalizedStatus = 'pending';
    if (verifiedPaymentStatus === 'SUCCESS') {
      normalizedStatus = 'paid';
    } else if (
      verifiedPaymentStatus === 'FAILED' ||
      verifiedPaymentStatus === 'CANCELLED' ||
      verifiedPaymentStatus === 'EXPIRED' ||
      sessionStatus === 'EXPIRED' ||
      sessionStatus === 'CANCELLED'
    ) {
      normalizedStatus = 'failed';
    }

    let completion = null;
    if (normalizedStatus === 'paid') {
      const verifiedAmount = Number(
        ownTx?.amount ||
          paymentVerifiedData?.requested_amount ||
          paymentVerifiedData?.charged ||
          paymentVerifiedData?.amount ||
          paymentVerifiedData?.net_amount ||
          0
      );

      completion = await completeSasPayTransactionOnce({
        dbClient: auth.serviceClient || auth.userClient,
        sessionId: sessionId || ownTx?.saspay_session_id || null,
        paymentId: resolvedPaymentId,
        userId: auth.user.id,
        amountNumeric: verifiedAmount,
        currency: paymentVerifiedData?.currency || ownTx?.currency || 'XOF',
        planId: ownTx?.plan_id || null,
      });
    } else if (
      normalizedStatus === 'failed' &&
      ownTx &&
      ['pending', 'en_attente'].includes(String(ownTx.status || '').toLowerCase()) &&
      dbClient
    ) {
      await dbClient
        .from('transactions')
        .update({ status: 'failed' })
        .eq('id', ownTx.id)
        .in('status', ['pending', 'en_attente']);
    }

    res.status(200).json({
      status: normalizedStatus,
      paid: normalizedStatus === 'paid',
      saspay_status: verifiedPaymentStatus || sessionStatus,
      session_id: sessionId || ownTx?.saspay_session_id || null,
      payment_id: resolvedPaymentId || null,
      amount:
        ownTx?.amount ||
        paymentVerifiedData?.requested_amount ||
        paymentVerifiedData?.charged ||
        paymentVerifiedData?.net_amount ||
        null,
      credited_amount: completion?.creditedAmount || null,
      new_balance: completion?.newBalance ?? null,
      currency: ownTx?.currency || paymentVerifiedData?.currency || 'XOF',
    });
  } catch (err) {
    console.error('[SASPAY-ERROR] Exception verify:', err);
    res.status(500).json({
      error: 'Erreur serveur lors de la vérification du paiement.',
      status: 500,
    });
  }
}
