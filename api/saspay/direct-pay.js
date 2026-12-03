import crypto from 'node:crypto';
import {
  authenticateRequest,
  callSasPayApi,
  extractSasPayError,
  formatAmountDecimal,
  isValidUuid,
  normalizeIntlPhone,
  readJsonBody,
  resolveSasPayConfig,
} from './_helpers.js';

const NETWORK_ALIASES = {
  yas_tg: 'togocel',
  tmoney_tg: 'togocel',
  tmoney: 'togocel',
  togocel_tg: 'togocel',
  flooz_tg: 'moov_tg',
  flooz: 'moov_tg',
};

const ALLOWED_NETWORKS_BY_COUNTRY = {
  TG: new Set(['togocel', 'moov_tg']),
  BJ: new Set(['mtn_bj', 'moov_bj', 'celtiis_bj']),
  CI: new Set(['mtn_ci', 'moov_ci', 'orange_ci', 'wave_ci']),
  BF: new Set(['moov_bf', 'orange_bf']),
  ML: new Set(['orange_ml', 'moov_ml', 'mobi_cash_ml']),
  SN: new Set(['orange_sn', 'freemoney_sn', 'wizall_sn', 'wave_sn']),
};

function normalizeSasPayNetwork(rawOperator, country) {
  const cleaned = String(rawOperator || '').trim().toLowerCase();
  const mapped = NETWORK_ALIASES[cleaned] || cleaned;
  const allowed = ALLOWED_NETWORKS_BY_COUNTRY[country];
  if (allowed && allowed.has(mapped)) {
    return mapped;
  }
  return mapped;
}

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
      console.error('[SASPAY-ERROR]', { code: config.code, message: config.message });
      res.status(config.status).json({
        error: config.message,
        code: config.code,
        status: config.status,
      });
      return;
    }

    const body = await readJsonBody(req);
    const rawNumeric = Number(String(body.amount ?? '').replace(/\s+/g, '').replace(',', '.'));
    if (!Number.isFinite(rawNumeric) || rawNumeric < 2000) {
      res.status(400).json({
        error: 'Le dépôt minimum est de 2 000 FCFA',
        code: 'invalid_amount',
        status: 400,
      });
      return;
    }
    if (rawNumeric > 1000000) {
      res.status(400).json({
        error: 'Le dépôt maximum est de 1 000 000 FCFA',
        code: 'invalid_amount',
        status: 400,
      });
      return;
    }
    if (!Number.isInteger(rawNumeric) || rawNumeric % 100 !== 0) {
      res.status(400).json({
        error: 'Veuillez entrer un montant multiple de 100',
        code: 'invalid_amount_step',
        status: 400,
      });
      return;
    }
    const parsedAmount = formatAmountDecimal(rawNumeric);
    if (!parsedAmount) {
      res.status(400).json({
        error: 'Le dépôt minimum est de 2 000 FCFA',
        code: 'invalid_amount',
        status: 400,
      });
      return;
    }

    const currency = String(body.currency || 'XOF').trim().toUpperCase();
    const country = String(body.country || 'TG').trim().toUpperCase();
    const network = normalizeSasPayNetwork(body.operator || body.network || 'togocel', country);
    const allowedNetworks = ALLOWED_NETWORKS_BY_COUNTRY[country];

    if (!allowedNetworks || !allowedNetworks.has(network)) {
      res.status(400).json({
        error: `Opérateur (${network || 'inconnu'}) non supporté pour ce pays (${country}).`,
        code: 'invalid_method',
        status: 400,
      });
      return;
    }

    const intlPhone = normalizeIntlPhone(body.phone, country);
    if (!intlPhone || intlPhone.replace(/\D/g, '').length < 8) {
      res.status(400).json({
        error: 'Numéro Mobile Money invalide.',
        code: 'invalid_phone',
        status: 400,
      });
      return;
    }

    const planId = body.plan_id ? String(body.plan_id).trim() : null;
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    const clientIdempotencyKey = isValidUuid(body.idempotency_key)
      ? String(body.idempotency_key).trim()
      : crypto.randomUUID();
    const userId = auth.user.id;
    const customerEmail = auth.user.email || `${intlPhone.replace(/\D/g, '')}@pi-invest-africa.xyz`;

    const saspayPayload = {
      amount: parsedAmount.decimal,
      currency,
      country,
      network,
      description: `Recharge PI Invest Africa (${network})`,
      fee_charge_mode: 'DEDUCTED',
      customer: {
        email: customerEmail,
        first_name: 'Client',
        last_name: 'PI INVEST',
        phone: intlPhone,
      },
      metadata: {
        user_id: userId,
        plan_id: planId,
        operator: network,
        mode: 'softpay_direct',
        source: 'pi_invest_africa',
      },
    };

    if (otp) {
      saspayPayload.otp = otp;
    }

    let activeBaseUrl = config.baseUrl;
    let saspayRes = await callSasPayApi({
      baseUrl: activeBaseUrl,
      secretKey: config.secretKey,
      path: '/payments/softpay/',
      method: 'POST',
      body: saspayPayload,
      idempotencyKey: clientIdempotencyKey,
    });

    if (
      !saspayRes.ok &&
      saspayRes.status === 401 &&
      config.mode === 'sandbox' &&
      activeBaseUrl !== 'https://api.saspay.me/api/v1'
    ) {
      activeBaseUrl = 'https://api.saspay.me/api/v1';
      saspayRes = await callSasPayApi({
        baseUrl: activeBaseUrl,
        secretKey: config.secretKey,
        path: '/payments/softpay/',
        method: 'POST',
        body: saspayPayload,
        idempotencyKey: clientIdempotencyKey,
      });
    }

    if (!saspayRes.ok) {
      const errInfo = extractSasPayError(saspayRes.status, saspayRes.parsed);

      // Cas prévu par SasPay Softpay (ex: Orange Money CI / BF) : OTP pré-paiement requis (#144*82#)
      if (saspayRes.status === 422 && errInfo.code === 'prepayment_otp_missing') {
        res.status(200).json({
          needs_otp: true,
          otp_type: 'prepayment',
          network,
          country,
          message:
            'Cet opérateur exige un code OTP généré avant paiement (ex. #144*82# sur Orange Money). Entrez le code OTP ci-dessous.',
        });
        return;
      }

      // Si le réseau/pays n'est pas routable en mode Direct chez SasPay, bascule propre vers Via Support
      if (
        saspayRes.status === 422 &&
        ['invalid_method', 'no_route_available', 'invalid_country', 'missing_method'].includes(errInfo.code)
      ) {
        res.status(200).json({
          direct_unavailable: true,
          reason: errInfo.code,
          network,
          country,
          error: `Le paiement direct n'est pas disponible pour ${network} (${country}). Utilisez la recharge manuelle Via Support.`,
        });
        return;
      }

      console.error('[SASPAY-ERROR]', {
        endpoint: '/payments/softpay/',
        envVar: config.envVarName,
        keyPrefix7: config.keyPrefix7,
        mode: config.mode,
        baseUrl: activeBaseUrl,
        status: saspayRes.status,
        code: errInfo.code,
        message: errInfo.message,
      });

      res.status(saspayRes.status).json({
        error:
          saspayRes.status === 429
            ? 'Limite de requêtes atteinte, veuillez patienter quelques secondes.'
            : errInfo.message,
        code: errInfo.code,
        status: saspayRes.status,
        detail: saspayRes.parsed,
      });
      return;
    }

    const data = saspayRes.parsed?.data || saspayRes.parsed || {};
    const paymentId = typeof data?.id === 'string' ? data.id.trim() : '';
    const checkoutUrl = typeof data?.checkout_url === 'string' ? data.checkout_url.trim() : '';
    const paymentStatus = String(data?.status || 'PENDING').toUpperCase();
    const instructions =
      typeof data?.instructions === 'string' && data.instructions.trim()
        ? data.instructions.trim()
        : typeof data?.message === 'string' && data.message.trim()
        ? data.message.trim()
        : '';

    // Règle stricte : ne jamais ouvrir checkout.saspay.me ni rediriger vers une page externe
    if (checkoutUrl) {
      res.status(200).json({
        direct_unavailable: true,
        reason: 'external_redirect_disabled',
        network,
        country,
        error:
          'Cet opérateur nécessite une validation sur page externe. Le paiement direct USSD sans redirection étant activé, utilisez un autre opérateur Mobile Money ou passez par Via Support.',
      });
      return;
    }

    if (!isValidUuid(paymentId)) {
      console.error('[SASPAY-ERROR]', {
        endpoint: '/payments/softpay/',
        message: 'Identifiant payment_id manquant dans la réponse SasPay Softpay.',
        response: saspayRes.parsed,
      });
      res.status(502).json({
        error: 'Réponse SasPay incomplète : identifiant de paiement manquant.',
        status: 502,
      });
      return;
    }

    const dbClient = auth.serviceClient || auth.userClient;
    if (dbClient) {
      const insertPayload = {
        user_id: userId,
        plan_id: planId,
        type: 'recharge',
        title: `Recharge Mobile Money (${network})`,
        amount: parsedAmount.numeric,
        montant: parsedAmount.numeric,
        net_amount: parsedAmount.numeric,
        currency,
        reference: paymentId,
        saspay_payment_id: paymentId,
        status: 'pending',
        statut: 'pending',
        phone_number: intlPhone,
        country,
        payment_method: network,
        receipt_ref: paymentId,
        description: `Recharge directe SasPay (${network}) - ID ${paymentId}`,
      };
      const strippedCols = new Set();
      for (let attempt = 0; attempt < 8; attempt++) {
        const { error: txErr } = await dbClient.from('transactions').insert(insertPayload);
        if (!txErr || txErr.code === '23505') break;

        const msg = String(txErr.message || '');
        const colMatch = msg.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
        if (colMatch?.[1] && colMatch[1] in insertPayload && !strippedCols.has(colMatch[1])) {
          delete insertPayload[colMatch[1]];
          strippedCols.add(colMatch[1]);
          continue;
        }
        if (txErr.code === '23514' || /transactions_status_check/i.test(msg)) {
          if (insertPayload.status === 'pending') {
            insertPayload.status = 'en_attente';
            continue;
          }
          if (insertPayload.status === 'en_attente') {
            insertPayload.status = 'pending';
            continue;
          }
        }
        console.error('[SASPAY-ERROR] Erreur insertion transaction Supabase:', txErr);
        break;
      }
    }

    const otpRequired =
      Boolean(data?.otp_required) ||
      paymentStatus === 'OTP_REQUIRED' ||
      /otp/i.test(instructions);

    res.status(200).json({
      payment_id: paymentId,
      reference: paymentId,
      status: paymentStatus,
      network,
      country,
      amount: parsedAmount.numeric,
      currency,
      otp_required: otpRequired,
      instructions,
    });
  } catch (err) {
    console.error('[SASPAY-ERROR] Exception direct-pay:', err);
    res.status(500).json({
      error:
        err instanceof Error
          ? `Erreur serveur SasPay : ${err.message}`
          : 'Erreur interne lors du paiement direct SasPay.',
      status: 500,
    });
  }
}
