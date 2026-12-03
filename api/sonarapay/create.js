import crypto from 'node:crypto';
import {
  authenticateRequest,
  isSafeHttpsUrl,
  isValidUuid,
  normalizeIntlPhone,
  readJsonBody,
} from '../saspay/_helpers.js';

const SONARAPAY_PAYMENTS_URL = 'https://sonarapay.app/api/public/v1/payments';

const COUNTRY_NAMES = {
  BJ: 'Bénin',
  TG: 'Togo',
  CI: "Côte d'Ivoire",
};

const ALLOWED_OPERATORS_BY_COUNTRY = {
  BJ: {
    mtn: 'mtn_bj',
    mtn_bj: 'mtn_bj',
    moov: 'moov_bj',
    moov_bj: 'moov_bj',
  },
  TG: {
    mixx: 'mixx_tg',
    mixx_tg: 'mixx_tg',
    tmoney: 'mixx_tg',
    togocel: 'mixx_tg',
    yas_tg: 'mixx_tg',
    moov: 'moov_tg',
    moov_tg: 'moov_tg',
    flooz: 'moov_tg',
  },
  CI: {
    mtn: 'mtn_ci',
    mtn_ci: 'mtn_ci',
    moov: 'moov_ci',
    moov_ci: 'moov_ci',
    orange: 'orange_ci',
    orange_ci: 'orange_ci',
    wave: 'wave_ci',
    wave_ci: 'wave_ci',
  },
};

function sanitizeSonaraPayKey(rawValue) {
  return String(rawValue ?? '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function resolveSonaraPayOperatorId(rawOperator, countryCode) {
  const key = String(rawOperator || '').trim().toLowerCase();
  const countryMap = ALLOWED_OPERATORS_BY_COUNTRY[countryCode];
  if (!countryMap) return null;
  return countryMap[key] || null;
}

function extractSonaraPayError(status, parsed) {
  if (parsed && typeof parsed === 'object') {
    const errObj = parsed.error && typeof parsed.error === 'object' ? parsed.error : null;
    const msg =
      (errObj && typeof errObj.message === 'string' && errObj.message) ||
      (typeof parsed.message === 'string' && parsed.message) ||
      (typeof parsed.error === 'string' && parsed.error) ||
      (typeof parsed.detail === 'string' && parsed.detail) ||
      (typeof parsed.raw === 'string' && parsed.raw) ||
      '';
    if (msg.trim()) {
      return `Erreur SonaraPay (${status}) : ${msg.trim()}`;
    }
  }
  return `Erreur SonaraPay (HTTP ${status}) lors de l'initiation du paiement.`;
}

async function insertSonaraPayTransaction(dbClient, initialPayload) {
  const payload = { ...initialPayload };
  const strippedCols = new Set();

  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await dbClient
      .from('transactions')
      .insert(payload)
      .select('*')
      .maybeSingle();

    if (!error) {
      return { data, error: null };
    }

    const msg = String(error.message || '');
    const colMatch = msg.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
    if (colMatch?.[1] && colMatch[1] in payload && !strippedCols.has(colMatch[1])) {
      delete payload[colMatch[1]];
      strippedCols.add(colMatch[1]);
      continue;
    }

    if (error.code === '23514' || /transactions_status_check/i.test(msg)) {
      if (payload.status === 'pending') {
        payload.status = 'en_attente';
        continue;
      }
      if (payload.status === 'en_attente') {
        payload.status = 'pending';
        continue;
      }
    }

    return { data: null, error };
  }

  return { data: null, error: new Error("Impossible d'enregistrer la transaction SonaraPay.") };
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

    const apiKey = sanitizeSonaraPayKey(process.env.SONARAPAY_SDK_KEY);
    if (!apiKey) {
      console.error('[SONARAPAY-ERROR] SONARAPAY_SDK_KEY manquante');
      res.status(500).json({
        error: 'Clé SonaraPay manquante (SONARAPAY_SDK_KEY), vérifiez la configuration.',
        code: 'missing_sonarapay_sdk_key',
      });
      return;
    }

    const body = await readJsonBody(req);
    const rawAmount = Number(String(body.amount ?? '').replace(/\s+/g, '').replace(',', '.'));
    if (!Number.isFinite(rawAmount) || rawAmount < 2000) {
      res.status(400).json({
        error: 'Le dépôt minimum est de 2 000 FCFA',
        code: 'invalid_amount',
      });
      return;
    }
    if (rawAmount > 1000000) {
      res.status(400).json({
        error: 'Le dépôt maximum est de 1 000 000 FCFA',
        code: 'invalid_amount',
      });
      return;
    }
    if (!Number.isInteger(rawAmount) || rawAmount % 100 !== 0) {
      res.status(400).json({
        error: 'Veuillez entrer un montant multiple de 100',
        code: 'invalid_amount_step',
      });
      return;
    }
    const amountInt = rawAmount;

    const countryCode = String(body.countryCode || body.country || '').trim().toUpperCase();
    if (!COUNTRY_NAMES[countryCode]) {
      res.status(400).json({
        error: 'Pays non supporté pour SonaraPay (Bénin, Togo ou Côte d’Ivoire uniquement).',
        code: 'invalid_country',
      });
      return;
    }

    const operatorId = resolveSonaraPayOperatorId(body.operatorId || body.operator, countryCode);
    if (!operatorId) {
      res.status(400).json({
        error: `Opérateur non supporté pour ${COUNTRY_NAMES[countryCode]}.`,
        code: 'invalid_operator',
      });
      return;
    }

    const customerPhone = normalizeIntlPhone(body.customerPhone || body.phone, countryCode);
    const phoneDigits = customerPhone.replace(/\D/g, '');
    if (
      !customerPhone.startsWith('+229') &&
      !customerPhone.startsWith('+228') &&
      !customerPhone.startsWith('+225')
    ) {
      res.status(400).json({
        error: 'Numéro invalide : préfixe +229, +228 ou +225 requis.',
        code: 'invalid_phone',
      });
      return;
    }
    if (phoneDigits.length < 10) {
      res.status(400).json({
        error: 'Numéro de téléphone Mobile Money invalide.',
        code: 'invalid_phone',
      });
      return;
    }

    const dbClient = auth.serviceClient || auth.userClient;
    if (!dbClient) {
      res.status(500).json({ error: 'Client base de données indisponible.' });
      return;
    }

    const userId = auth.user.id;
    const { data: profileRow } = await dbClient
      .from('profiles')
      .select('id, full_name, name, phone')
      .eq('id', userId)
      .maybeSingle();

    const metaName =
      auth.user.user_metadata?.full_name || auth.user.user_metadata?.name || '';
    const customerName =
      String(
        profileRow?.full_name ||
          profileRow?.name ||
          metaName ||
          body.customerName ||
          'Client Pi Invest'
      ).trim() || 'Client Pi Invest';

    const customerEmail =
      String(auth.user.email || '').trim() || `${phoneDigits}@pi-invest-africa.app`;

    const rawClientRef = String(body.reference || body.idempotencyKey || '').trim();
    const idempotencyKey =
      rawClientRef && /^[a-zA-Z0-9_-]{8,80}$/.test(rawClientRef)
        ? rawClientRef
        : `commande-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    // Règle 4 : Créer la transaction dans Supabase avec statut "pending" + référence exacte AVANT d'appeler SonaraPay
    const { data: createdTx, error: txInsertErr } = await insertSonaraPayTransaction(dbClient, {
      user_id: userId,
      type: 'recharge',
      title: `Recharge SonaraPay (${operatorId})`,
      amount: amountInt,
      montant: amountInt,
      net_amount: amountInt,
      currency: 'XOF',
      status: 'pending',
      statut: 'pending',
      phone_number: customerPhone,
      country: COUNTRY_NAMES[countryCode],
      payment_method: `SonaraPay (${operatorId})`,
      reference: idempotencyKey,
      receipt_ref: idempotencyKey,
      sonarapay_reference: idempotencyKey,
      description: `Recharge SonaraPay (${operatorId}) - Réf ${idempotencyKey}`,
    });

    if (txInsertErr || !createdTx) {
      console.error('[SONARAPAY-ERROR] Erreur insertion transaction Supabase:', txInsertErr);
      res.status(500).json({
        error:
          txInsertErr?.message ||
          "Impossible d'enregistrer la transaction en attente dans Supabase.",
      });
      return;
    }

    const sonaraPayload = {
      amount: amountInt,
      currency: 'XOF',
      countryCode,
      operatorId,
      customerPhone,
      customerName,
      customerEmail,
      description: 'Recharge Pi-Invest-Africa',
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);

    let sonaraResponse;
    let rawText = '';
    let parsed = null;
    try {
      sonaraResponse = await fetch(SONARAPAY_PAYMENTS_URL, {
        method: 'POST',
        headers: {
          'Api-Key': apiKey,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(sonaraPayload),
        signal: controller.signal,
      });

      rawText = await sonaraResponse.text();
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = {
            raw: rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400),
          };
        }
      }
    } finally {
      clearTimeout(timer);
    }

    if (!sonaraResponse.ok) {
      const errMessage = extractSonaraPayError(sonaraResponse.status, parsed);
      console.error('[SONARAPAY-ERROR] Échec API SonaraPay:', {
        status: sonaraResponse.status,
        reference: idempotencyKey,
        message: errMessage,
      });

      // Marquer la transaction créée comme échouée si SonaraPay rejette l'initiation
      await dbClient
        .from('transactions')
        .update({ status: 'failed' })
        .eq('id', createdTx.id)
        .in('status', ['en_attente', 'pending']);

      res.status(sonaraResponse.status >= 400 ? sonaraResponse.status : 502).json({
        error: errMessage,
        reference: idempotencyKey,
        transaction_id: createdTx.id,
      });
      return;
    }

    const data =
      parsed && typeof parsed === 'object'
        ? parsed.data && typeof parsed.data === 'object'
          ? parsed.data
          : parsed
        : {};

    const externalPaymentId = String(
      data.id ||
        data.paymentId ||
        data.payment_id ||
        data.transactionId ||
        data.transaction_id ||
        data.payment?.id ||
        ''
    ).trim();
    const externalReference = String(data.reference || data.payment?.reference || '').trim();

    if (externalPaymentId || (externalReference && externalReference !== idempotencyKey)) {
      const updateFields = {
        description: `Recharge SonaraPay (${operatorId}) - Réf ${idempotencyKey}${
          externalPaymentId ? ` · ID ${externalPaymentId}` : ''
        }${externalReference && externalReference !== idempotencyKey ? ` · ExtRef ${externalReference}` : ''}`,
      };
      if (externalPaymentId) {
        updateFields.sonarapay_payment_id = externalPaymentId;
      }

      const { error: updErr } = await dbClient
        .from('transactions')
        .update(updateFields)
        .eq('id', createdTx.id);

      if (updErr && /Could not find the '(sonarapay_payment_id|sonarapay_reference)'/i.test(updErr.message)) {
        await dbClient
          .from('transactions')
          .update({
            description: updateFields.description,
          })
          .eq('id', createdTx.id);
      }
    }

    const rawPaymentUrl = String(
      data.checkoutUrl ||
        data.checkout_url ||
        data.paymentUrl ||
        data.payment_url ||
        data.redirectUrl ||
        data.redirect_url ||
        ''
    ).trim();
    const paymentUrl = isSafeHttpsUrl(rawPaymentUrl) ? rawPaymentUrl : '';

    const instructions = String(
      data.instructions || data.message || data.ussdCode || data.ussd_code || ''
    ).trim();

    res.status(200).json({
      success: true,
      provider: 'sonarapay',
      transaction_id: createdTx.id,
      reference: idempotencyKey,
      payment_id: externalPaymentId || null,
      status: createdTx.status || 'en_attente',
      amount: amountInt,
      currency: 'XOF',
      countryCode,
      operatorId,
      payment_url: paymentUrl || null,
      instructions,
    });
  } catch (err) {
    console.error('[SONARAPAY-ERROR] Exception create:', err);
    res.status(500).json({
      error:
        err instanceof Error
          ? `Erreur serveur SonaraPay : ${err.message}`
          : 'Erreur interne lors du paiement SonaraPay.',
    });
  }
}
