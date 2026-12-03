import { supabase } from './supabase';
import { Transaction } from '../types';

export const TRANSACTIONS_STORAGE_KEY = 'pi_invest_local_transactions_v2';
export const TRANSACTIONS_UPDATE_EVENT = 'pi-transactions-updated';

export interface LogTransactionInput {
  userId: string;
  type: string; // 'pointage' | 'recharge' | 'retrait' | 'plan' | 'bonus' | 'commission' | etc.
  title: string;
  amount: number;
  status?: string;
  phoneNumber?: string | null;
  country?: string | null;
  paymentMethod?: string | null;
  receiptRef?: string | null;
  description?: string | null;
  createdAt?: string | null;
}

// Mapping bidirectionnel entre types simplifiés et types historiques SQL
const TYPE_FALLBACK_MAP: Record<string, string> = {
  pointage: 'daily_pointage',
  daily_pointage: 'pointage',
  plan: 'investment',
  investment: 'plan',
  recharge: 'deposit',
  deposit: 'recharge',
  retrait: 'withdrawal',
  withdrawal: 'retrait',
  bonus: 'welcome_bonus',
  welcome_bonus: 'bonus',
  commission: 'admin_credit',
};

export function readLocalTransactions(userId?: string): Transaction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TRANSACTIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list = parsed as Transaction[];
    if (userId) {
      return list.filter((tx) => tx.user_id === userId);
    }
    return list;
  } catch {
    return [];
  }
}

export function writeLocalTransaction(tx: Transaction, emitEvent = true): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(TRANSACTIONS_STORAGE_KEY);
    const list: Transaction[] = raw ? JSON.parse(raw) : [];
    const existingIdx = list.findIndex(
      (item) =>
        item.id === tx.id ||
        (tx.receipt_ref && item.receipt_ref && item.user_id === tx.user_id && item.receipt_ref === tx.receipt_ref)
    );
    if (existingIdx >= 0) {
      list[existingIdx] = tx;
    } else {
      list.unshift(tx);
    }
    if (list.length > 200) list.length = 200;
    window.localStorage.setItem(TRANSACTIONS_STORAGE_KEY, JSON.stringify(list));
    if (emitEvent) {
      window.dispatchEvent(
        new CustomEvent(TRANSACTIONS_UPDATE_EVENT, { detail: { userId: tx.user_id } })
      );
    }
  } catch {
    // ignore
  }
}

function syncRemoteTransactionsToLocal(userId: string, remoteList: Transaction[]): void {
  if (typeof window === 'undefined' || remoteList.length === 0) return;
  try {
    const raw = window.localStorage.getItem(TRANSACTIONS_STORAGE_KEY);
    const existing: Transaction[] = raw ? JSON.parse(raw) : [];
    const remoteIds = new Set(remoteList.map((r) => r.id));
    const remoteRefs = new Set(
      remoteList.map((r) => r.receipt_ref).filter((ref): ref is string => Boolean(ref))
    );

    const preserved = existing.filter((item) => {
      if (item.user_id !== userId) return true;
      if (remoteIds.has(item.id)) return false;
      if (item.receipt_ref && remoteRefs.has(item.receipt_ref)) return false;
      return true;
    });

    const next = [...remoteList, ...preserved];
    if (next.length > 200) next.length = 200;
    window.localStorage.setItem(TRANSACTIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

/**
 * Fonction universelle d'enregistrement de transaction.
 * Insère dans la table 'transactions' de Supabase avec gestion adaptative
 * des colonnes (title / description) et des contraintes de type,
 * tout en conservant un miroir local réactif.
 */
export const logTransaction = async ({
  userId,
  type,
  title,
  amount,
  status = 'completed',
  phoneNumber,
  country,
  paymentMethod,
  receiptRef,
  description,
  createdAt,
}: LogTransactionInput): Promise<{ error: { message: string } | null; transaction: Transaction }> => {
  const numericAmount = Math.max(0, Math.round(Number(amount || 0)));
  const cleanTitle = (title || type || 'Opération').trim();
  const cleanDescription = (description || cleanTitle).trim();
  const cleanType = (type || 'pointage').trim();
  const nowIso = createdAt ? new Date(createdAt).toISOString() : new Date().toISOString();
  const tempId = `tx_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const localTx: Transaction = {
    id: tempId,
    user_id: userId,
    type: cleanType,
    title: cleanTitle,
    description: cleanDescription,
    amount: numericAmount,
    net_amount: numericAmount,
    status: status || 'completed',
    phone_number: phoneNumber ?? null,
    country: country ?? null,
    payment_method: paymentMethod ?? null,
    receipt_ref: receiptRef ?? null,
    created_at: nowIso,
  };

  // 1. Enregistrement immédiat dans le miroir local pour réactivité instantanée
  writeLocalTransaction(localTx, true);

  // 2. Insertion dans Supabase avec gestion adaptative
  const payload: Record<string, unknown> = {
    user_id: userId,
    type: cleanType,
    title: cleanTitle,
    description: cleanDescription,
    amount: numericAmount,
    net_amount: numericAmount,
    status: status || 'completed',
    phone_number: phoneNumber ?? null,
    country: country ?? null,
    created_at: nowIso,
  };

  if (paymentMethod) payload.payment_method = paymentMethod;
  if (receiptRef) payload.receipt_ref = receiptRef;

  let lastError: { message: string } | null = null;
  const strippedCols = new Set<string>();

  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await supabase.from('transactions').insert([payload]).select('*');
    if (!error) {
      if (Array.isArray(data) && data[0]) {
        const remoteTx = data[0] as Transaction;
        writeLocalTransaction(remoteTx, true);
        return { error: null, transaction: remoteTx };
      }
      return { error: null, transaction: localTx };
    }

    lastError = { message: error.message };
    const errLower = error.message.toLowerCase();

    // Gestion de colonne inexistante (ex: title n'existe pas dans le cache PostgREST)
    const matchCol = error.message.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
    if (matchCol?.[1] && matchCol[1] in payload && !strippedCols.has(matchCol[1])) {
      const col = matchCol[1];
      delete payload[col];
      strippedCols.add(col);
      continue;
    }

    // Gestion de contrainte sur le type (ex: pointage vs daily_pointage)
    if (
      errLower.includes('transactions_type_check') ||
      errLower.includes('check constraint') ||
      errLower.includes('invalid input value for enum')
    ) {
      const currentType = String(payload.type);
      const fallbackType = TYPE_FALLBACK_MAP[currentType];
      if (fallbackType && fallbackType !== currentType) {
        payload.type = fallbackType;
        continue;
      }
      if (payload.type !== 'admin_credit') {
        payload.type = 'admin_credit';
        continue;
      }
    }

    break;
  }

  return { error: lastError, transaction: localTx };
};

/**
 * Récupère les transactions d'un utilisateur en fusionnant Supabase et le miroir local
 * pour garantir qu'aucune transaction n'est omise, sans déclencher de boucle d'événements.
 */
export async function fetchMergedUserTransactions(userId: string): Promise<Transaction[]> {
  let remoteList: Transaction[] = [];
  let remoteLoaded = false;

  try {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) {
      remoteLoaded = true;
      remoteList = data as Transaction[];
      syncRemoteTransactionsToLocal(userId, remoteList);
    }
  } catch {
    // ignore
  }

  const localList = readLocalTransactions(userId);
  const map = new Map<string, Transaction>();
  const remoteRefs = new Set(
    remoteList.map((r) => r.receipt_ref).filter((ref): ref is string => Boolean(ref))
  );

  for (const item of localList) {
    if (remoteLoaded && item.id.startsWith('tx_') && item.receipt_ref && remoteRefs.has(item.receipt_ref)) {
      continue;
    }
    map.set(item.id, item);
  }
  for (const item of remoteList) {
    map.set(item.id, item);
  }

  const merged = Array.from(map.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  return merged;
}
