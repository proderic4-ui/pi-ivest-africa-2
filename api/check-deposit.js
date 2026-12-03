import {
  authenticateRequest,
  callSasPayApi,
  completeSasPayTransactionOnce,
  isValidUuid,
  readJsonBody,
  resolveSasPayConfig,
} from './saspay/_helpers.js';
import {
  findTransactionByReference,
  validateAndCreditTransaction,
  writeWebhookLog,
} from './_webhookCore.js';

const SONARAPAY_PAYMENTS_URL = 'https://sonarapay.app/api/public/v1/payments';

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
]);

function sanitizeSonaraPayKey(rawValue) {
  return String(rawValue ?? '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function extractExternalSonaraPayId(tx) {
  if (tx?.sonarapay_payment_id && String(tx.sonarapay_payment_id).trim()) {
    return String(tx.sonarapay_payment_id).trim();
  }
  const desc = String(tx?.description || '');
  const match = desc.match(/·\s*ID\s+([a-zA-Z0-9_-]+)/);
  return match?.[1] ? match[1].trim() : '';
}

async function readUserBalance(dbClient, userId) {
  if (!dbClient || !userId) return null;
  const { data } = await dbClient
    .from('profiles')
    .select('wallet_balance, balance, solde')
    .eq('id', userId)
    .maybeSingle();
  if (!data) return null;
  return Number(data.wallet_balance ?? data.balance ?? data.solde ?? 0);
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.message, status: auth.status });
      return;
    }

    let reference = '';
    let transactionId = '';
    let paymentId = '';

    if (req.method === 'GET') {
      const q = req.query || {};
      reference = String(q.reference || '').trim();
      transactionId = String(q.transaction_id || '').trim();
      paymentId = String(q.payment_id || '').trim();
    } else {
      const body = await readJsonBody(req);
      reference = String(body.reference || '').trim();
      transactionId = String(body.transaction_id || '').trim();
      paymentId = String(body.payment_id || '').trim();
    }

    const candidates = [reference, paymentId, transactionId]
      .map((v) => String(v || '').trim())
      .filter((v, idx, arr) => v && arr.indexOf(v) === idx);

    if (candidates.length === 0) {
      res.status(400).json({ error: 'Paramètre reference requis.' });
      return;
    }

    const dbClient = auth.serviceClient || auth.userClient;
    if (!dbClient) {
      res.status(500).json({ error: 'Client base de données indisponible.' });
      return;
    }

    const tx = await findTransactionByReference(dbClient, candidates);
    if (!tx) {
      res.status(200).json({
        status: 'pending',
        paid: false,
        matched: false,
        reference: candidates[0],
      });
      return;
    }

    if (tx.user_id !== auth.user.id) {
      res.status(403).json({ error: 'Accès non autorisé à cette transaction.' });
      return;
    }

    const resolvedRef =
      tx.reference ||
      tx.sonarapay_reference ||
      tx.receipt_ref ||
      tx.saspay_payment_id ||
      tx.id;

    const curStatus = String(tx.status || 'pending').toLowerCase();
    if (['success', 'validé', 'valide', 'completed', 'paid', 'approved'].includes(curStatus)) {
      const newBalance = await readUserBalance(dbClient, tx.user_id);
      res.status(200).json({
        status: 'success',
        paid: true,
        matched: true,
        reference: resolvedRef,
        transaction_id: tx.id,
        amount: Number(tx.amount || 0),
        credited_amount: Number(tx.amount || 0),
        new_balance: newBalance,
      });
      return;
    }

    if (['failed', 'rejected', 'cancelled', 'expired'].includes(curStatus)) {
      res.status(200).json({
        status: 'failed',
        paid: false,
        matched: true,
        reference: resolvedRef,
        transaction_id: tx.id,
        amount: Number(tx.amount || 0),
      });
      return;
    }

    const paymentMethodLower = String(tx.payment_method || '').toLowerCase();
    const isSonaraPay =
      paymentMethodLower.includes('sonarapay') ||
      Boolean(tx.sonarapay_reference || tx.sonarapay_payment_id) ||
      String(resolvedRef).startsWith('commande-');

    if (isSonaraPay) {
      const apiKey = sanitizeSonaraPayKey(process.env.SONARAPAY_SDK_KEY);
      const externalPaymentId = extractExternalSonaraPayId(tx);
      const lookupIds = [externalPaymentId, tx.reference, tx.sonarapay_reference, tx.receipt_ref]
        .map((v) => String(v || '').trim())
        .filter((v, idx, arr) => v && arr.indexOf(v) === idx);

      if (apiKey && lookupIds.length > 0 && auth.serviceClient) {
        for (const lookupId of lookupIds) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          try {
            const resp = await fetch(
              `${SONARAPAY_PAYMENTS_URL}/${encodeURIComponent(lookupId)}`,
              {
                method: 'GET',
                headers: {
                  'Api-Key': apiKey,
                  Accept: 'application/json',
                },
                signal: controller.signal,
              }
            );

            if (!resp.ok) continue;

            const parsed = await resp.json().catch(() => null);
            const payloadData =
              parsed && typeof parsed === 'object'
                ? parsed.data && typeof parsed.data === 'object'
                  ? parsed.data
                  : parsed
                : {};

            const remoteStatus = String(
              payloadData?.status ||
                payloadData?.paymentStatus ||
                payloadData?.state ||
                parsed?.status ||
                ''
            )
              .trim()
              .toUpperCase();

            if (PAID_STATUSES.has(remoteStatus)) {
              const creditResult = await validateAndCreditTransaction({
                dbClient: auth.serviceClient,
                existingTx: tx,
                externalPaymentId: externalPaymentId || lookupId,
                fallbackAmount: Number(payloadData?.amount || tx.amount || 0),
              });

              await writeWebhookLog(auth.serviceClient, {
                provider: 'sonarapay_check_deposit',
                reference: resolvedRef,
                amount: creditResult.creditedAmount || tx.amount,
                receivedStatus: remoteStatus,
                transactionId: tx.id,
                matched: true,
                processed: !creditResult.alreadyProcessed,
                rawPayload: parsed,
              });

              const newBalance =
                creditResult.newBalance ??
                (await readUserBalance(auth.serviceClient, tx.user_id));

              res.status(200).json({
                status: 'success',
                paid: true,
                matched: true,
                reference: resolvedRef,
                transaction_id: tx.id,
                amount: Number(tx.amount || 0),
                credited_amount: creditResult.creditedAmount || Number(tx.amount || 0),
                new_balance: newBalance,
              });
              return;
            }

            if (FAILED_STATUSES.has(remoteStatus)) {
              await auth.serviceClient
                .from('transactions')
                .update({ status: 'failed' })
                .eq('id', tx.id)
                .in('status', ['en_attente', 'pending']);

              res.status(200).json({
                status: 'failed',
                paid: false,
                matched: true,
                reference: resolvedRef,
                transaction_id: tx.id,
                amount: Number(tx.amount || 0),
              });
              return;
            }

            break;
          } catch {
            // Ignorer timeout/erreur réseau transitoire et continuer le polling
          } finally {
            clearTimeout(timer);
          }
        }
      }

      res.status(200).json({
        status: 'pending',
        paid: false,
        matched: true,
        reference: resolvedRef,
        transaction_id: tx.id,
        amount: Number(tx.amount || 0),
      });
      return;
    }

    // Fournisseur SASPay : vérifier activement si le webhook est en retard
    const saspayConfig = resolveSasPayConfig();
    if (saspayConfig.ok) {
      let resolvedSasPayId = isValidUuid(tx.saspay_payment_id)
        ? tx.saspay_payment_id
        : isValidUuid(tx.reference)
        ? tx.reference
        : isValidUuid(paymentId)
        ? paymentId
        : '';

      if (!resolvedSasPayId && isValidUuid(tx.saspay_session_id)) {
        try {
          const sessionRes = await callSasPayApi({
            baseUrl: saspayConfig.baseUrl,
            secretKey: saspayConfig.secretKey,
            path: `/checkout-sessions/${encodeURIComponent(tx.saspay_session_id)}/status/`,
            method: 'GET',
          });
          const sessionData = sessionRes.parsed?.data || sessionRes.parsed || {};
          if (sessionData.transaction_id && isValidUuid(sessionData.transaction_id)) {
            resolvedSasPayId = sessionData.transaction_id;
          }
        } catch {
          // Ignorer erreur transitoire
        }
      }

      if (resolvedSasPayId && isValidUuid(resolvedSasPayId)) {
        try {
          const payRes = await callSasPayApi({
            baseUrl: saspayConfig.baseUrl,
            secretKey: saspayConfig.secretKey,
            path: `/payments/${encodeURIComponent(resolvedSasPayId)}/verify/`,
            method: 'GET',
          });
          if (payRes.ok) {
            const verified = payRes.parsed?.data || payRes.parsed || {};
            const verifiedStatus = String(verified?.status || '').toUpperCase();

            if (verifiedStatus === 'SUCCESS') {
              const serviceOrUserClient = auth.serviceClient || dbClient;
              const completion = await completeSasPayTransactionOnce({
                dbClient: serviceOrUserClient,
                sessionId: tx.saspay_session_id || null,
                paymentId: resolvedSasPayId,
                userId: tx.user_id,
                amountNumeric: Number(
                  tx.amount ||
                    verified?.requested_amount ||
                    verified?.charged ||
                    verified?.amount ||
                    verified?.net_amount ||
                    0
                ),
                currency: verified?.currency || tx.currency || 'XOF',
                planId: tx.plan_id || null,
              });

              if (auth.serviceClient) {
                await writeWebhookLog(auth.serviceClient, {
                  provider: 'saspay_check_deposit',
                  reference: resolvedRef,
                  amount: completion.creditedAmount || tx.amount,
                  receivedStatus: verifiedStatus,
                  transactionId: tx.id,
                  matched: true,
                  processed: !completion.alreadyCompleted,
                  rawPayload: payRes.parsed,
                });
              }

              const newBalance =
                completion.newBalance ?? (await readUserBalance(serviceOrUserClient, tx.user_id));

              res.status(200).json({
                status: 'success',
                paid: true,
                matched: true,
                reference: resolvedRef,
                transaction_id: tx.id,
                amount: Number(tx.amount || 0),
                credited_amount: completion.creditedAmount || Number(tx.amount || 0),
                new_balance: newBalance,
              });
              return;
            }

            if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(verifiedStatus)) {
              await (auth.serviceClient || dbClient)
                .from('transactions')
                .update({ status: 'failed' })
                .eq('id', tx.id)
                .in('status', ['pending', 'en_attente']);

              res.status(200).json({
                status: 'failed',
                paid: false,
                matched: true,
                reference: resolvedRef,
                transaction_id: tx.id,
                amount: Number(tx.amount || 0),
              });
              return;
            }
          }
        } catch {
          // Ignorer erreur transitoire pendant le polling
        }
      }
    }

    res.status(200).json({
      status: 'pending',
      paid: false,
      matched: true,
      reference: resolvedRef,
      transaction_id: tx.id,
      amount: Number(tx.amount || 0),
    });
  } catch (err) {
    console.error('[CHECK-DEPOSIT-ERROR]', err);
    res.status(500).json({
      error: 'Erreur lors de la vérification du dépôt.',
      status: 500,
    });
  }
}
