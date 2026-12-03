import { authenticateRequest, readJsonBody } from '../saspay/_helpers.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.message });
      return;
    }

    if (!auth.serviceClient) {
      res.status(503).json({
        ok: false,
        error: 'Clé service Supabase requise pour cette opération serveur.',
      });
      return;
    }

    const db = auth.serviceClient;
    const { data: callerProfile, error: callerErr } = await db
      .from('profiles')
      .select('id, is_admin, role, phone')
      .eq('id', auth.user.id)
      .maybeSingle();

    if (callerErr || !callerProfile) {
      res.status(403).json({ error: 'Profil administrateur introuvable.' });
      return;
    }

    const digits = String(callerProfile.phone || '').replace(/\D/g, '');
    const isAdmin = Boolean(
      callerProfile.is_admin === true ||
        callerProfile.role === 'admin' ||
        ['22899221591', '99221591'].includes(digits)
    );

    if (!isAdmin) {
      res.status(403).json({ error: 'Action réservée à l’administrateur.' });
      return;
    }

    const body = await readJsonBody(req);
    const userPlanId = String(body.userPlanId || '').trim();

    if (!UUID_REGEX.test(userPlanId)) {
      res.status(400).json({ error: 'userPlanId invalide (UUID requis).' });
      return;
    }

    const { data, error } = await db.rpc('credit_vip_commissions_for_plan', {
      p_user_plan_id: userPlanId,
    });

    if (error) {
      res.status(400).json({ error: error.message || 'Échec du calcul des commissions.' });
      return;
    }

    const parsed = data && typeof data === 'object' ? data : {};
    const l1 = Number(parsed.l1 || 0);
    const l2 = Number(parsed.l2 || 0);
    const l3 = Number(parsed.l3 || 0);

    res.status(200).json({
      ok: true,
      level1Credited: l1,
      level2Credited: l2,
      level3Credited: l3,
      creditedTotal: Number(parsed.total ?? l1 + l2 + l3),
    });
  } catch (err) {
    console.error('[REFERRAL-COMMISSION-ERROR]', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erreur serveur commissions.',
    });
  }
}
