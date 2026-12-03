import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const DIAL_PREFIX_BY_COUNTRY = {
  TG: '228',
  BJ: '229',
  CI: '225',
  SN: '221',
  BF: '226',
  ML: '223',
  CM: '237',
  NE: '227',
  GA: '241',
  CG: '242',
  CD: '243',
  GN: '224',
};

export function sanitizeSasPaySecretKey(rawValue) {
  let cleaned = String(rawValue ?? '').trim();
  // Retirer d'éventuels guillemets simples ou doubles autour de la variable d'env
  cleaned = cleaned.replace(/^['"]+|['"]+$/g, '').trim();
  // Retirer un éventuel préfixe "Bearer " (simple ou en double) saisi par erreur dans la variable d'env
  cleaned = cleaned.replace(/^(?:Bearer\s+)+/i, '').trim();
  // Supprimer tout espace ou saut de ligne résiduel dans la clé
  cleaned = cleaned.replace(/\s+/g, '');
  return cleaned;
}

export function resolveSasPayConfig() {
  const candidates = [
    { name: 'SASPAY_SECRET_KEY', value: process.env.SASPAY_SECRET_KEY },
    { name: 'SASPAY_API_KEY', value: process.env.SASPAY_API_KEY },
    { name: 'SASPAY_TOKEN', value: process.env.SASPAY_TOKEN },
  ];

  let envVarName = 'SASPAY_SECRET_KEY';
  let secretKey = '';
  for (const candidate of candidates) {
    const sanitized = sanitizeSasPaySecretKey(candidate.value);
    if (sanitized) {
      envVarName = candidate.name;
      secretKey = sanitized;
      break;
    }
  }

  if (!secretKey) {
    return {
      ok: false,
      status: 500,
      code: 'missing_saspay_secret_key',
      message: 'Clé SasPay manquante, vérifiez la configuration',
    };
  }

  const keyPrefix7 = secretKey.slice(0, 7);

  if (secretKey.startsWith('pk_')) {
    return {
      ok: false,
      status: 400,
      code: 'public_key_instead_of_secret',
      message: `Clé publique détectée (${keyPrefix7}...) dans ${envVarName} : utilisez la clé secrète sk_live_... ou sk_test_...`,
      envVarName,
      keyPrefix7,
    };
  }

  const isLive = secretKey.startsWith('sk_live_');
  const isTest = secretKey.startsWith('sk_test_');

  if (!isLive && !isTest) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_saspay_secret_key',
      message: `Clé SasPay invalide (${keyPrefix7}...) dans ${envVarName} : préfixe attendu sk_live_ ou sk_test_.`,
      envVarName,
      keyPrefix7,
    };
  }

  const mode = isLive ? 'production' : 'sandbox';
  const expectedBaseUrl = isLive
    ? 'https://api.saspay.me/api/v1'
    : 'https://sandbox-api.saspay.me/api/v1';

  // Si une URL personnalisée est définie en env, ne l'utiliser que si elle correspond bien au mode (live vs sandbox)
  let baseUrl = expectedBaseUrl;
  const envBaseUrl = String(process.env.SASPAY_BASE_URL || process.env.SASPAY_API_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (envBaseUrl) {
    try {
      const parsed = new URL(envBaseUrl);
      const isSandboxHost = parsed.hostname.includes('sandbox');
      if (
        parsed.protocol === 'https:' &&
        (parsed.hostname === 'saspay.me' || parsed.hostname.endsWith('.saspay.me')) &&
        ((isLive && !isSandboxHost) || (isTest && isSandboxHost))
      ) {
        baseUrl = envBaseUrl;
      }
    } catch {
      // Conserver expectedBaseUrl en cas d'URL invalide
    }
  }

  return {
    ok: true,
    secretKey,
    envVarName,
    keyPrefix7,
    mode,
    baseUrl,
  };
}

export function getSupabaseClients(accessToken) {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();

  const userClient =
    url && anonKey && accessToken
      ? createClient(url, anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { headers: { Authorization: `Bearer ${accessToken}` } },
        })
      : null;

  const serviceClient =
    url && serviceKey
      ? createClient(url, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;

  return { url, anonKey, userClient, serviceClient };
}

export async function authenticateRequest(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : '';
  if (!token) {
    return { ok: false, status: 401, message: 'Authentification requise (session manquante).' };
  }

  const { url, anonKey, userClient, serviceClient } = getSupabaseClients(token);
  const authClient = userClient || serviceClient;
  if (!authClient) {
    const missing = [];
    if (!url) missing.push('SUPABASE_URL');
    if (!anonKey && !serviceClient) missing.push('SUPABASE_ANON_KEY ou SUPABASE_SERVICE_ROLE_KEY');
    return {
      ok: false,
      status: 500,
      message: `Variables Supabase serveur manquantes : ${missing.join(', ')}.`,
    };
  }

  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data?.user) {
    return {
      ok: false,
      status: 401,
      message: error?.message || 'Session utilisateur invalide ou expirée.',
    };
  }

  return {
    ok: true,
    user: data.user,
    userClient,
    serviceClient,
  };
}

export function extractSasPayError(status, parsed) {
  const errObj =
    parsed && typeof parsed === 'object' && parsed.error && typeof parsed.error === 'object'
      ? parsed.error
      : null;

  const code =
    (errObj && typeof errObj.code === 'string' && errObj.code) ||
    (parsed && typeof parsed.code === 'string' && parsed.code) ||
    `http_${status}`;

  let message =
    (errObj && typeof errObj.message === 'string' && errObj.message) ||
    (errObj && typeof errObj.detail === 'string' && errObj.detail) ||
    (parsed && typeof parsed.error === 'string' && parsed.error) ||
    (parsed && typeof parsed.message === 'string' && parsed.message) ||
    (parsed && typeof parsed.detail === 'string' && parsed.detail) ||
    (parsed && typeof parsed.raw === 'string' && parsed.raw) ||
    '';

  if (!message && parsed && typeof parsed === 'object') {
    const fieldMessages = [];
    for (const [key, val] of Object.entries(parsed)) {
      if (key === 'success' || key === 'code') continue;
      if (Array.isArray(val) && val.length > 0) {
        fieldMessages.push(`${key}: ${val.join(', ')}`);
      } else if (typeof val === 'string' && val.trim()) {
        fieldMessages.push(`${key}: ${val}`);
      }
    }
    if (fieldMessages.length > 0) {
      message = fieldMessages.join(' | ');
    }
  }

  const normalizedMsg = message.trim() || `Erreur HTTP ${status} renvoyée par SasPay.`;
  return {
    code,
    message: `Erreur SasPay (${status}${code && code !== `http_${status}` ? ` · ${code}` : ''}) : ${normalizedMsg}`,
  };
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return req.body ? JSON.parse(req.body) : {};
  }
  if (Buffer.isBuffer(req.body)) {
    const str = req.body.toString('utf8');
    return str ? JSON.parse(str) : {};
  }

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export async function readRawBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return Buffer.from(req.body, 'utf8');
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length > 0) {
    return Buffer.concat(chunks);
  }
  if (req.body && typeof req.body === 'object') {
    return Buffer.from(JSON.stringify(req.body), 'utf8');
  }
  return Buffer.alloc(0);
}

export function formatAmountDecimal(rawAmount) {
  const num = Number(String(rawAmount ?? '').replace(/\s+/g, '').replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return null;
  const rounded = Math.round(num);
  return {
    numeric: rounded,
    decimal: rounded.toFixed(2),
  };
}

export function normalizeIntlPhone(rawPhone, countryIso = 'TG') {
  const trimmed = String(rawPhone || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (trimmed.startsWith('+')) return `+${digits}`;
  const dial = DIAL_PREFIX_BY_COUNTRY[String(countryIso || 'TG').toUpperCase()];
  if (dial && !digits.startsWith(dial)) {
    return `+${dial}${digits}`;
  }
  return `+${digits}`;
}

export function resolveSiteOrigin(req) {
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl && appUrl.startsWith('https://')) {
    return appUrl;
  }
  const host = req.headers?.['x-forwarded-host'] || req.headers?.host;
  const proto = req.headers?.['x-forwarded-proto'] || 'https';
  if (host && proto === 'https') {
    return `https://${host}`;
  }
  return 'https://pi-invest-africa.xyz';
}

export function isValidUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(value || '').trim()
  );
}

export function isSafeHttpsUrl(value) {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function callSasPayApi({
  baseUrl,
  secretKey,
  path,
  method = 'GET',
  body,
  idempotencyKey,
}) {
  const cleanSecretKey = sanitizeSasPaySecretKey(secretKey);
  const cleanBaseUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
  const cleanPath = String(path || '').startsWith('/') ? String(path) : `/${String(path || '')}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  const headers = {
    Authorization: `Bearer ${cleanSecretKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = String(idempotencyKey).trim();
  }

  try {
    const response = await fetch(`${cleanBaseUrl}${cleanPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = {
          raw: rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400),
        };
      }
    }

    const retryAfterRaw = response.headers.get('retry-after');
    const retryAfterSeconds = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : undefined;

    return {
      ok: response.ok,
      status: response.status,
      parsed,
      rawText,
      retryAfterSeconds:
        typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? retryAfterSeconds
          : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function verifyWebhookSignature(rawBuffer, signatureHeader, timestampHeader) {
  const secret = (process.env.SASPAY_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    return { valid: false, reason: 'missing_webhook_secret' };
  }
  if (!signatureHeader || !timestampHeader) {
    return { valid: false, reason: 'missing_signature_headers' };
  }

  const tsStr = String(timestampHeader).trim();
  if (!/^\d+$/.test(tsStr)) {
    return { valid: false, reason: 'invalid_timestamp' };
  }

  const ts = Number.parseInt(tsStr, 10);
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > 300) {
    return { valid: false, reason: 'timestamp_expired' };
  }

  const sigHex = String(signatureHeader).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sigHex)) {
    return { valid: false, reason: 'invalid_signature_format' };
  }

  const signedPayload = Buffer.concat([Buffer.from(`${tsStr}.`, 'utf8'), rawBuffer]);
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(signedPayload)
    .digest('hex')
    .toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const receivedBuf = Buffer.from(sigHex, 'hex');
  if (expectedBuf.length !== receivedBuf.length) {
    return { valid: false, reason: 'signature_mismatch' };
  }

  const matches = crypto.timingSafeEqual(expectedBuf, receivedBuf);
  return matches ? { valid: true } : { valid: false, reason: 'signature_mismatch' };
}

/**
 * Marque la transaction comme complétée UNE SEULE FOIS (idempotent) et crédite le portefeuille.
 */
export async function completeSasPayTransactionOnce({
  dbClient,
  sessionId,
  paymentId,
  userId,
  amountNumeric,
  currency = 'XOF',
  planId = null,
}) {
  if (!dbClient) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY manquante pour finaliser la transaction.');
  }

  let existingTx = null;

  if (sessionId) {
    const { data } = await dbClient
      .from('transactions')
      .select('*')
      .eq('saspay_session_id', sessionId)
      .maybeSingle();
    if (data) existingTx = data;
  }

  if (!existingTx && paymentId) {
    const { data } = await dbClient
      .from('transactions')
      .select('*')
      .eq('saspay_payment_id', paymentId)
      .maybeSingle();
    if (data) existingTx = data;
  }

  if (!existingTx && paymentId) {
    const { data } = await dbClient
      .from('transactions')
      .select('*')
      .eq('reference', paymentId)
      .maybeSingle();
    if (data) existingTx = data;
  }

  if (existingTx) {
    const curStatus = String(existingTx.status || '').toLowerCase();
    if (
      curStatus === 'success' ||
      curStatus === 'completed' ||
      curStatus === 'paid' ||
      curStatus === 'approved' ||
      curStatus === 'validé' ||
      curStatus === 'valide'
    ) {
      return {
        alreadyCompleted: true,
        transactionId: existingTx.id,
        creditedAmount: 0,
        newBalance: null,
      };
    }

    const finalCreditAmount = Number(existingTx.amount || amountNumeric || 0);

    // 1. Tenter la fonction SQL atomique credit_deposit_atomic (verrou FOR UPDATE + ajout atomique)
    for (const rpcStatus of ['success', 'validé']) {
      const { data: rpcData, error: rpcErr } = await dbClient.rpc('credit_deposit_atomic', {
        p_transaction_id: existingTx.id,
        p_new_status: rpcStatus,
        p_external_payment_id: paymentId || null,
        p_fallback_amount: finalCreditAmount,
      });

      if (!rpcErr && rpcData && typeof rpcData === 'object' && rpcData.ok === true) {
        return {
          alreadyCompleted: Boolean(rpcData.already_processed),
          transactionId: existingTx.id,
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

    // 2. Repli atomique si la fonction RPC SQL n'est pas encore déployée
    let updatedRow = null;
    for (const targetStatus of ['success', 'validé', 'completed']) {
      const updPayload = {
        status: targetStatus,
        net_amount: finalCreditAmount > 0 ? finalCreditAmount : existingTx.net_amount,
        saspay_payment_id: paymentId || existingTx.saspay_payment_id || null,
        receipt_ref: existingTx.receipt_ref || paymentId || sessionId || null,
        reference: existingTx.reference || existingTx.receipt_ref || paymentId || sessionId || null,
      };

      let updRes = await dbClient
        .from('transactions')
        .update(updPayload)
        .eq('id', existingTx.id)
        .in('status', ['pending', 'en_attente'])
        .select('*')
        .maybeSingle();

      if (
        updRes.error &&
        /Could not find the 'reference'/i.test(updRes.error.message || '')
      ) {
        delete updPayload.reference;
        updRes = await dbClient
          .from('transactions')
          .update(updPayload)
          .eq('id', existingTx.id)
          .in('status', ['pending', 'en_attente'])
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
      return {
        alreadyCompleted: true,
        transactionId: existingTx.id,
        creditedAmount: 0,
        newBalance: null,
      };
    }

    const creditAmount = Number(updatedRow.net_amount || updatedRow.amount || amountNumeric || 0);
    let newBalance = null;
    if (creditAmount > 0 && updatedRow.user_id) {
      newBalance = await creditUserWallet(dbClient, updatedRow.user_id, creditAmount);
    }

    return {
      alreadyCompleted: false,
      transactionId: updatedRow.id,
      creditedAmount: creditAmount,
      newBalance,
    };
  }

  if (!userId || !amountNumeric || amountNumeric <= 0) {
    return { alreadyCompleted: false, transactionId: null, creditedAmount: 0, newBalance: null };
  }

  let insertedRow = null;
  for (const targetStatus of ['success', 'validé', 'completed']) {
    const insertObj = {
      user_id: userId,
      plan_id: planId,
      type: 'recharge',
      title: 'Recharge SasPay',
      amount: amountNumeric,
      net_amount: amountNumeric,
      currency,
      saspay_session_id: sessionId || null,
      saspay_payment_id: paymentId || null,
      status: targetStatus,
      receipt_ref: paymentId || sessionId || null,
      reference: paymentId || sessionId || null,
      description: 'Recharge Mobile Money via SasPay',
    };

    let insRes = await dbClient.from('transactions').insert(insertObj).select().maybeSingle();
    if (insRes.error && /Could not find the 'reference'/i.test(insRes.error.message || '')) {
      delete insertObj.reference;
      insRes = await dbClient.from('transactions').insert(insertObj).select().maybeSingle();
    }

    if (!insRes.error) {
      insertedRow = insRes.data;
      break;
    }

    if (insRes.error.code === '23505') {
      return { alreadyCompleted: true, transactionId: null, creditedAmount: 0, newBalance: null };
    }
    if (
      targetStatus !== 'completed' &&
      (insRes.error.code === '23514' || /transactions_status_check/i.test(insRes.error.message || ''))
    ) {
      continue;
    }
    throw insRes.error;
  }

  let newBalance = null;
  if (insertedRow) {
    newBalance = await creditUserWallet(dbClient, userId, amountNumeric);
  }

  return {
    alreadyCompleted: false,
    transactionId: insertedRow?.id || null,
    creditedAmount: amountNumeric,
    newBalance,
  };
}

export async function creditUserWallet(dbClient, userId, amount) {
  const numericAmount = Number(amount || 0);
  if (!userId || !Number.isFinite(numericAmount) || numericAmount <= 0) return null;

  const { data: profile, error: readErr } = await dbClient
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (readErr || !profile) {
    throw readErr || new Error('Profil utilisateur introuvable lors du crédit.');
  }

  let computedBalance = null;
  const updatePayload = {};
  if (Object.prototype.hasOwnProperty.call(profile, 'wallet_balance')) {
    const next = Number(profile.wallet_balance || 0) + numericAmount;
    updatePayload.wallet_balance = next;
    computedBalance = next;
  }
  if (Object.prototype.hasOwnProperty.call(profile, 'balance')) {
    const next = Number(profile.balance || 0) + numericAmount;
    updatePayload.balance = next;
    if (computedBalance === null) computedBalance = next;
  }
  if (Object.prototype.hasOwnProperty.call(profile, 'solde')) {
    const next = Number(profile.solde || 0) + numericAmount;
    updatePayload.solde = next;
    if (computedBalance === null) computedBalance = next;
  }
  if (Object.keys(updatePayload).length === 0) {
    updatePayload.wallet_balance = numericAmount;
    computedBalance = numericAmount;
  }

  const { error: updErr } = await dbClient
    .from('profiles')
    .update(updatePayload)
    .eq('id', userId);

  if (updErr) throw updErr;
  return computedBalance;
}
