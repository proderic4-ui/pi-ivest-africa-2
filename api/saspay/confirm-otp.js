import crypto from 'node:crypto';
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
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.message, status: auth.status });
      return;
    }

    const config = resolveSasPayConfig();
    if (!config.ok) {
      res.status(config.status).json({ error: config.message, code: config.code });
      return;
    }

    const body = await readJsonBody(req);
    const paymentId = String(body.payment_id || '').trim();
    const otp = String(body.otp || '').trim();

    if (!isValidUuid(paymentId)) {
      res.status(400).json({ error: 'payment_id invalide.', code: 'invalid_payment_id' });
      return;
    }
    if (!otp || otp.length < 4 || otp.length > 12) {
      res.status(400).json({ error: 'Code OTP invalide.', code: 'invalid_otp' });
      return;
    }

    const dbClient = auth.serviceClient || auth.userClient;
    const { data: ownTx } = dbClient
      ? await dbClient
          .from('transactions')
          .select('id, user_id, amount, currency, plan_id, status')
          .eq('saspay_payment_id', paymentId)
          .maybeSingle()
      : { data: null };

    if (ownTx && ownTx.user_id !== auth.user.id) {
      res.status(403).json({ error: 'Accès non autorisé à cette transaction.' });
      return;
    }

    const otpRes = await callSasPayApi({
      baseUrl: config.baseUrl,
      secretKey: config.secretKey,
      path: `/payments/${encodeURIComponent(paymentId)}/confirm-otp/`,
      method: 'POST',
      body: { otp },
      idempotencyKey: crypto.randomUUID(),
    });

    if (!otpRes.ok) {
      const errInfo = extractSasPayError(otpRes.status, otpRes.parsed);
      res.status(otpRes.status).json({
        error: errInfo.message,
        code: errInfo.code,
        status: otpRes.status,
      });
      return;
    }

    // Revérifier auprès de /payments/{id}/verify/ avant tout crédit
    const verifyRes = await callSasPayApi({
      baseUrl: config.baseUrl,
      secretKey: config.secretKey,
      path: `/payments/${encodeURIComponent(paymentId)}/verify/`,
      method: 'GET',
    });

    const verified = verifyRes.parsed?.data || verifyRes.parsed || {};
    const verifiedStatus = String(verified?.status || '').toUpperCase();

    if (verifyRes.ok && verifiedStatus === 'SUCCESS') {
      const verifiedAmount = Number(
        ownTx?.amount || verified?.requested_amount || verified?.charged || verified?.net_amount || 0
      );
      await completeSasPayTransactionOnce({
        dbClient: auth.serviceClient || auth.userClient,
        paymentId,
        userId: auth.user.id,
        amountNumeric: verifiedAmount,
        currency: verified?.currency || ownTx?.currency || 'XOF',
        planId: ownTx?.plan_id || null,
      });
      res.status(200).json({ status: 'paid', saspay_status: 'SUCCESS', payment_id: paymentId });
      return;
    }

    if (verifiedStatus === 'FAILED' || verifiedStatus === 'CANCELLED' || verifiedStatus === 'EXPIRED') {
      res.status(200).json({ status: 'failed', saspay_status: verifiedStatus, payment_id: paymentId });
      return;
    }

    res.status(200).json({
      status: 'pending',
      saspay_status: verifiedStatus || 'PENDING',
      payment_id: paymentId,
    });
  } catch (err) {
    console.error('[SASPAY-ERROR] Exception confirm-otp:', err);
    res.status(500).json({ error: 'Erreur serveur lors de la confirmation OTP.' });
  }
}
