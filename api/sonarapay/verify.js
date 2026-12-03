import {
  authenticateRequest,
  isValidUuid,
  readJsonBody,
} from '../saspay/_helpers.js';
import {
  findTransactionByReference,
  validateAndCreditTransaction,
  writeWebhookLog,
} from '../_webhookCore.js';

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

function extractExternalPaymentId(tx) {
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
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.message, status: auth.status });
      return;
    }

    let transactionId = '';
    let reference = '';
    if (req.method === 'GET') {
      const q = req.query || {};
      transactionId = String(q.transaction_id || q.payment_id || '').trim();
      reference = String(q.reference || '').trim();
    } else {
      const body = await readJsonBody(req);
      transactionId = String(body.transaction_id || body.payment_id || '').trim();
      reference = String(body.reference || '').trim();
    }

    if (!isValidUuid(transactionId) && !reference) {
      res.status(400).json({ error: 'transaction_id ou reference requis.' });
      return;
    }

    const dbClient = auth.serviceClient || auth.userClient;
    if (!dbClient) {
      res.status(500).json({ error: 'Client base de données indisponible.' });
      return;
    }

    let tx = null;
    if (isValidUuid(transactionId)) {
      const { data } = await dbClient
        .from('transactions')
        .select('*')
        .eq('id', transactionId)
        .maybeSingle();
      if (data) tx = data;
    }

    if (!tx && reference) {
      tx = await findTransactionByReference(dbClient, [reference]);
    }

    if (!tx) {
      res.status(404).json({ error: 'Transaction introuvable.' });
      return;
    }

    if (tx.user_id !== auth.user.id) {
      res.status(403).json({ error: 'Accès non autorisé à cette transaction.' });
      return;
    }

    const txRef = tx.reference || tx.sonarapay_reference || tx.receipt_ref || tx.id;
    const curStatus = String(tx.status || 'pending').toLowerCase();
    if (['success', 'validé', 'valide', 'completed', 'paid', 'approved'].includes(curStatus)) {
      const newBalance = await readUserBalance(dbClient, tx.user_id);
      res.status(200).json({
        status: 'success',
        paid: true,
        reference: txRef,
        transaction_id: tx.id,
        amount: tx.amount,
        credited_amount: Number(tx.amount || 0),
        new_balance: newBalance,
      });
      return;
    }

    if (['failed', 'rejected', 'cancelled', 'expired'].includes(curStatus)) {
      res.status(200).json({
        status: 'failed',
        paid: false,
        reference: txRef,
        transaction_id: tx.id,
        amount: tx.amount,
      });
      return;
    }

    // Si encore en_attente / pending, vérifier activement auprès de SonaraPay si possible
    const apiKey = sanitizeSonaraPayKey(process.env.SONARAPAY_SDK_KEY);
    const externalPaymentId = extractExternalPaymentId(tx);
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
              provider: 'sonarapay_verify',
              reference: txRef || lookupId,
              amount: creditResult.creditedAmount || tx.amount,
              receivedStatus: remoteStatus,
              transactionId: tx.id,
              matched: true,
              processed: !creditResult.alreadyProcessed,
              rawPayload: parsed,
            });

            const newBalance =
              creditResult.newBalance ?? (await readUserBalance(auth.serviceClient, tx.user_id));

            res.status(200).json({
              status: 'success',
              paid: true,
              reference: txRef,
              transaction_id: tx.id,
              amount: tx.amount,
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
              reference: txRef,
              transaction_id: tx.id,
              amount: tx.amount,
            });
            return;
          }

          break;
        } catch {
          // Ignorer les timeouts/erreurs réseau transitoires et renvoyer pending
        } finally {
          clearTimeout(timer);
        }
      }
    }

    res.status(200).json({
      status: tx.status || 'pending',
      paid: false,
      reference: txRef,
      transaction_id: tx.id,
      amount: tx.amount,
    });
  } catch (err) {
    console.error('[SONARAPAY-VERIFY-ERROR]', err);
    res.status(500).json({ error: 'Erreur lors de la vérification du paiement SonaraPay.' });
  }
}
