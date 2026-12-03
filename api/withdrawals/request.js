import { authenticateRequest, readJsonBody } from '../saspay/_helpers.js';

export const MAX_DAILY_WITHDRAWALS = 2;
const MIN_WITHDRAWAL_AMOUNT = 1000;
const WITHDRAWAL_FEE_RATE = 0.15;
const DAILY_LIMIT_ERROR =
  'Limite atteinte : vous avez déjà fait vos 2 retraits du jour. Vous pourrez refaire un retrait demain.';

// Verrou mémoire par utilisateur pour sérialiser les doubles clics / requêtes simultanées
const userLocks = new Map();

async function withUserLock(userId, fn) {
  const prev = userLocks.get(userId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  userLocks.set(userId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (userLocks.get(userId) === chained) {
      userLocks.delete(userId);
    }
  }
}

export function getLomeDateKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function isCountedWithdrawalForDailyLimit(tx) {
  if (!tx) return false;
  const type = String(tx.type || '').toLowerCase().trim();
  if (type !== 'withdrawal' && type !== 'retrait') return false;

  const status = String(tx.status || '').toLowerCase().trim();

  if (status === 'rejected' || status === 'failed' || status === 'cancelled') {
    return false;
  }

  return status === 'pending' || status === 'completed' || status === 'approved';
}

export function countLomeDailyWithdrawals(transactions, now = new Date()) {
  const lomeToday = getLomeDateKey(now);
  if (!Array.isArray(transactions) || !lomeToday) {
    return { count: 0, lomeDate: lomeToday };
  }

  let count = 0;
  for (const tx of transactions) {
    if (!isCountedWithdrawalForDailyLimit(tx)) continue;
    const txLomeDay = getLomeDateKey(tx.created_at);
    if (txLomeDay === lomeToday) {
      count += 1;
    }
  }
  return { count, lomeDate: lomeToday };
}

function formatFcfaInt(amount) {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(amount));
}

async function fetchTodayLomeWithdrawals(dbClient, userId) {
  const lomeToday = getLomeDateKey(new Date());
  // Fenêtre large +/- 1 jour autour d'aujourd'hui Lomé, puis filtrage exact par date Africa/Lome
  const dayStartMs = new Date(`${lomeToday}T00:00:00.000Z`).getTime();
  const queryStartIso = new Date(dayStartMs - 12 * 3600 * 1000).toISOString();

  const { data, error } = await dbClient
    .from('transactions')
    .select('id, type, status, created_at')
    .eq('user_id', userId)
    .in('type', ['withdrawal', 'retrait'])
    .gte('created_at', queryStartIso);

  if (error) {
    throw new Error(error.message || 'Impossible de vérifier la limite quotidienne de retraits.');
  }

  const rows = Array.isArray(data) ? data : [];
  const { count } = countLomeDailyWithdrawals(rows);
  const hasPending = rows.some((row) => String(row.status || '').toLowerCase() === 'pending');

  return { count, hasPending, lomeDate: lomeToday };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.message });
      return;
    }

    const dbClient = auth.serviceClient || auth.userClient;
    if (!dbClient) {
      res.status(500).json({ error: 'Client base de données indisponible.' });
      return;
    }

    const userId = auth.user.id;

    if (req.method === 'GET') {
      const statusInfo = await fetchTodayLomeWithdrawals(dbClient, userId);
      res.status(200).json({
        success: true,
        daily_count: statusInfo.count,
        daily_limit: MAX_DAILY_WITHDRAWALS,
        remaining: Math.max(0, MAX_DAILY_WITHDRAWALS - statusInfo.count),
        lome_date: statusInfo.lomeDate,
      });
      return;
    }

    const body = await readJsonBody(req);
    const grossAmount = Math.floor(Number(body.amount));
    const method = String(
      body.operator ?? body.withdrawal_method ?? body.payment_method ?? body.method ?? ''
    ).trim();
    const cleanDigits = String(body.phone || '').replace(/\D/g, '');
    const country = String(body.country || 'Togo').trim() || 'Togo';

    if (!method) {
      res.status(400).json({
        success: false,
        code: 'missing_operator',
        error: 'Veuillez sélectionner un opérateur de réception.',
      });
      return;
    }

    if (!Number.isFinite(grossAmount) || grossAmount < MIN_WITHDRAWAL_AMOUNT) {
      res.status(400).json({
        success: false,
        code: 'min_amount',
        error: 'Retrait minimum 1 000 FCFA',
      });
      return;
    }

    if (cleanDigits.length < 7) {
      res.status(400).json({
        success: false,
        code: 'invalid_phone',
        error: 'Veuillez saisir un numéro de téléphone valide pour recevoir l’argent.',
      });
      return;
    }

    const result = await withUserLock(userId, async () => {
      // 1. Vérification autoritaire côté serveur de la limite de 2 retraits/jour (heure de Lomé)
      const dailyState = await fetchTodayLomeWithdrawals(dbClient, userId);
      if (dailyState.count >= MAX_DAILY_WITHDRAWALS) {
        return {
          httpStatus: 400,
          payload: {
            success: false,
            code: 'daily_limit_reached',
            daily_count: dailyState.count,
            daily_limit: MAX_DAILY_WITHDRAWALS,
            lome_date: dailyState.lomeDate,
            error: DAILY_LIMIT_ERROR,
          },
        };
      }

      // 2. Exécuter le RPC atomique Supabase s'il est disponible (verrou FOR UPDATE côté Postgres)
      if (auth.userClient) {
        const { data: rpcData, error: rpcError } = await auth.userClient.rpc(
          'request_manual_withdrawal',
          {
            p_amount: grossAmount,
            p_method: method,
            p_phone: cleanDigits,
            p_country: country,
          }
        );

        const rpcErrMsg = String(rpcError?.message || rpcData?.error || '');
        const rpcNeedsFallback =
          (rpcError &&
            (rpcError.code === '42883' ||
              rpcError.code === 'PGRST202' ||
              rpcError.message.toLowerCase().includes('does not exist') ||
              rpcError.message.toLowerCase().includes('could not find the function'))) ||
          /receipt_status|méthode de retrait invalide/i.test(rpcErrMsg);

        if (rpcError && !rpcNeedsFallback) {
          return {
            httpStatus: 400,
            payload: {
              success: false,
              error: rpcError.message || "Impossible d'envoyer la demande de retrait.",
            },
          };
        }

        if (!rpcNeedsFallback && rpcData) {
          if (!rpcData.success) {
            return {
              httpStatus: 400,
              payload: {
                success: false,
                code: rpcData.code || 'withdrawal_rejected',
                daily_count:
                  typeof rpcData.daily_count === 'number' ? rpcData.daily_count : dailyState.count,
                daily_limit: MAX_DAILY_WITHDRAWALS,
                error: rpcData.error || 'Retrait refusé.',
              },
            };
          }

          const expectedFee = Math.round(grossAmount * WITHDRAWAL_FEE_RATE);
          const expectedNet = Math.max(0, grossAmount - expectedFee);
          let finalTx = rpcData.transaction;
          if (finalTx && finalTx.id && Number(finalTx.net_amount) !== expectedNet) {
            const patchedDesc = `Retrait ${formatFcfaInt(grossAmount)} FCFA - ${method} - +${cleanDigits} - En cours (Net à recevoir : ${formatFcfaInt(expectedNet)} FCFA)`;
            const { data: patchedRow } = await dbClient
              .from('transactions')
              .update({ net_amount: expectedNet, description: patchedDesc })
              .eq('id', finalTx.id)
              .select('*')
              .maybeSingle();
            finalTx = patchedRow || { ...finalTx, net_amount: expectedNet, description: patchedDesc };
          }

          return {
            httpStatus: 200,
            payload: {
              ...rpcData,
              transaction: finalTx,
              daily_count:
                typeof rpcData.daily_count === 'number'
                  ? rpcData.daily_count
                  : dailyState.count + 1,
              daily_limit: MAX_DAILY_WITHDRAWALS,
              lome_date: dailyState.lomeDate,
            },
          };
        }
      }

      // 3. Repli atomique serveur si la fonction RPC SQL n'est pas encore déployée
      if (dailyState.hasPending) {
        return {
          httpStatus: 400,
          payload: {
            success: false,
            code: 'pending_exists',
            error:
              "Vous avez déjà un retrait en cours de traitement. Attendez sa validation avant d'en lancer un nouveau.",
          },
        };
      }

      const { data: profileRow, error: profileErr } = await dbClient
        .from('profiles')
        .select('id, wallet_balance, has_purchased, has_active_vip')
        .eq('id', userId)
        .maybeSingle();

      if (profileErr || !profileRow) {
        return {
          httpStatus: 404,
          payload: { success: false, error: 'Profil introuvable.' },
        };
      }

      const isVipUnlocked = Boolean(profileRow.has_purchased || profileRow.has_active_vip);
      if (!isVipUnlocked) {
        return {
          httpStatus: 400,
          payload: {
            success: false,
            code: 'vip_required',
            error: 'Veuillez activer au moins un plan VIP avant de demander un retrait.',
          },
        };
      }

      const walletBalance = Number(profileRow.wallet_balance || 0);
      if (grossAmount > walletBalance) {
        return {
          httpStatus: 400,
          payload: {
            success: false,
            code: 'insufficient_balance',
            error: 'Solde retirable insuffisant pour ce montant de retrait.',
          },
        };
      }

      const nextBalance = walletBalance - grossAmount;
      const { data: updatedProfile, error: balanceErr } = await dbClient
        .from('profiles')
        .update({ wallet_balance: nextBalance })
        .eq('id', userId)
        .gte('wallet_balance', grossAmount)
        .select('id, wallet_balance')
        .maybeSingle();

      if (balanceErr || !updatedProfile) {
        return {
          httpStatus: 409,
          payload: {
            success: false,
            error: balanceErr?.message || 'Impossible de bloquer le montant sur votre solde.',
          },
        };
      }

      const feeAmount = Math.round(grossAmount * WITHDRAWAL_FEE_RATE);
      const netAmount = Math.max(0, grossAmount - feeAmount);
      const txPayload = {
        user_id: userId,
        type: 'withdrawal',
        status: 'pending',
        amount: grossAmount,
        net_amount: netAmount,
        phone_number: `+${cleanDigits}`,
        country,
        payment_method: method,
        title: `Retrait ${formatFcfaInt(grossAmount)} FCFA - ${method} - En cours`,
        description: `Retrait ${formatFcfaInt(grossAmount)} FCFA - ${method} - +${cleanDigits} - En cours`,
      };

      let insertedTx = null;
      let insertErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const resInsert = await dbClient.from('transactions').insert(txPayload).select('*').maybeSingle();
        if (!resInsert.error) {
          insertedTx = resInsert.data;
          insertErr = null;
          break;
        }
        insertErr = resInsert.error;
        const colMatch = resInsert.error.message.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
        if (colMatch?.[1] && colMatch[1] in txPayload) {
          delete txPayload[colMatch[1]];
          continue;
        }
        break;
      }

      if (insertErr) {
        await dbClient
          .from('profiles')
          .update({ wallet_balance: walletBalance })
          .eq('id', userId);
        return {
          httpStatus: 500,
          payload: {
            success: false,
            error: insertErr.message || "Erreur lors de l'enregistrement du retrait.",
          },
        };
      }

      return {
        httpStatus: 200,
        payload: {
          success: true,
          new_balance: nextBalance,
          daily_count: dailyState.count + 1,
          daily_limit: MAX_DAILY_WITHDRAWALS,
          lome_date: dailyState.lomeDate,
          transaction: insertedTx,
        },
      };
    });

    res.status(result.httpStatus).json(result.payload);
  } catch (err) {
    console.error('[WITHDRAWAL-LIMIT-ERROR]', err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'Erreur serveur lors du retrait.',
    });
  }
}
