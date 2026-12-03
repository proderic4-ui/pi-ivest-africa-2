-- ============================================================================
-- PI INVEST AFRICA — TABLE REFERRALS & CLASSEMENT PARRAINAGE (TOP INVITEURS)
-- ============================================================================

-- 1. Création de la table public.referrals (1 filleul = 1 parrain unique)
CREATE TABLE IF NOT EXISTS public.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parrain_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  filleul_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  code_utilise text,
  date timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referrals_no_self_referral CHECK (parrain_id <> filleul_id)
);

ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS code_utilise text;
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS date timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Synchronisation date <-> created_at
UPDATE public.referrals
SET date = COALESCE(date, created_at, now()),
    created_at = COALESCE(created_at, date, now())
WHERE date IS NULL OR created_at IS NULL;

-- Index de performance pour le classement
CREATE INDEX IF NOT EXISTS idx_referrals_parrain_id ON public.referrals(parrain_id);
CREATE INDEX IF NOT EXISTS idx_referrals_date_desc ON public.referrals(date DESC);
CREATE INDEX IF NOT EXISTS idx_referrals_created_at_desc ON public.referrals(created_at DESC);

-- 2. Sécurité RLS (lecture classement réservée à l'admin, lecture propre lien pour utilisateur)
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE public.referrals TO service_role;

DROP POLICY IF EXISTS "Referrals: accès complet service_role" ON public.referrals;
CREATE POLICY "Referrals: accès complet service_role"
  ON public.referrals
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Referrals: lecture par admin ou concerné" ON public.referrals;
CREATE POLICY "Referrals: lecture par admin ou concerné"
  ON public.referrals
  FOR SELECT
  USING (
    public.is_pi_admin()
    OR auth.uid() = parrain_id
    OR auth.uid() = filleul_id
  );

DROP POLICY IF EXISTS "Referrals: insertion par filleul ou admin" ON public.referrals;
CREATE POLICY "Referrals: insertion par filleul ou admin"
  ON public.referrals
  FOR INSERT
  WITH CHECK (
    public.is_pi_admin()
    OR (auth.uid() = filleul_id AND parrain_id <> filleul_id)
  );

DROP POLICY IF EXISTS "Referrals: mise à jour par admin" ON public.referrals;
CREATE POLICY "Referrals: mise à jour par admin"
  ON public.referrals
  FOR UPDATE
  USING (public.is_pi_admin())
  WITH CHECK (public.is_pi_admin());

DROP POLICY IF EXISTS "Referrals: suppression par admin" ON public.referrals;
CREATE POLICY "Referrals: suppression par admin"
  ON public.referrals
  FOR DELETE
  USING (public.is_pi_admin());

-- 3. Mise à jour du trigger handle_new_user() pour enregistrer automatiquement dans public.referrals
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_phone text;
  v_clean_phone text;
  v_country text;
  v_invitation text;
  v_is_admin boolean;
  v_ref_code text;
  v_sponsor_id uuid;
  v_sponsor_l2_id uuid;
  v_sponsor_l3_id uuid;
  v_password text;
BEGIN
  v_raw_phone := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'phone'), ''),
    SPLIT_PART(COALESCE(NEW.email, ''), '@', 1),
    NEW.id::text
  );

  v_clean_phone := regexp_replace(v_raw_phone, '\D', '', 'g');
  IF v_clean_phone = '' THEN
    v_clean_phone := NEW.id::text;
  END IF;

  v_country := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'country'), ''), 'Togo');
  v_invitation := UPPER(NULLIF(TRIM(COALESCE(
    NEW.raw_user_meta_data->>'referred_by',
    NEW.raw_user_meta_data->>'invitation_code',
    NEW.raw_user_meta_data->>'sponsor_code'
  )), ''));
  v_password := NULLIF(TRIM(NEW.raw_user_meta_data->>'password'), '');

  BEGIN
    v_sponsor_id := NULLIF(TRIM(NEW.raw_user_meta_data->>'sponsor_id'), '')::uuid;
  EXCEPTION WHEN OTHERS THEN v_sponsor_id := NULL;
  END;
  BEGIN
    v_sponsor_l2_id := NULLIF(TRIM(NEW.raw_user_meta_data->>'sponsor_l2_id'), '')::uuid;
  EXCEPTION WHEN OTHERS THEN v_sponsor_l2_id := NULL;
  END;
  BEGIN
    v_sponsor_l3_id := NULLIF(TRIM(NEW.raw_user_meta_data->>'sponsor_l3_id'), '')::uuid;
  EXCEPTION WHEN OTHERS THEN v_sponsor_l3_id := NULL;
  END;

  -- Fallback serveur si le code parrain est fourni sans sponsor_id
  IF v_sponsor_id IS NULL AND v_invitation IS NOT NULL THEN
    BEGIN
      SELECT p.id
      INTO v_sponsor_id
      FROM public.profiles p
      WHERE p.id <> NEW.id
        AND (
          UPPER(TRIM(COALESCE(p.referral_code, ''))) = v_invitation
          OR UPPER(TRIM(COALESCE(p.invite_code, ''))) = v_invitation
          OR (
            length(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g')) >= 4
            AND 'PIA' || right(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g'), 4) = v_invitation
          )
          OR UPPER(p.id::text) = v_invitation
        )
      ORDER BY p.created_at ASC
      LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_sponsor_id := NULL;
    END;
  END IF;

  IF v_sponsor_id = NEW.id THEN
    v_sponsor_id := NULL;
  END IF;

  v_is_admin := v_clean_phone IN ('22899221591', '99221591');
  v_ref_code := 'PI' || UPPER(SUBSTRING(md5(NEW.id::text || clock_timestamp()::text), 1, 6));

  INSERT INTO public.profiles (
    id,
    phone,
    country,
    wallet_balance,
    has_purchased,
    is_admin,
    invitation_code,
    referred_by,
    sponsor_code,
    sponsor_id,
    sponsor_l2_id,
    sponsor_l3_id,
    password,
    referral_code
  )
  VALUES (
    NEW.id,
    v_clean_phone,
    v_country,
    1000,
    false,
    v_is_admin,
    v_invitation,
    v_invitation,
    v_invitation,
    v_sponsor_id,
    v_sponsor_l2_id,
    v_sponsor_l3_id,
    v_password,
    v_ref_code
  )
  ON CONFLICT (id) DO UPDATE SET
    sponsor_id = COALESCE(public.profiles.sponsor_id, EXCLUDED.sponsor_id),
    sponsor_l2_id = COALESCE(public.profiles.sponsor_l2_id, EXCLUDED.sponsor_l2_id),
    sponsor_l3_id = COALESCE(public.profiles.sponsor_l3_id, EXCLUDED.sponsor_l3_id),
    password = COALESCE(public.profiles.password, EXCLUDED.password);

  -- Enregistrement unique dans public.referrals (parrain_id, filleul_id, date)
  IF v_sponsor_id IS NOT NULL AND v_sponsor_id <> NEW.id THEN
    BEGIN
      INSERT INTO public.referrals (
        parrain_id,
        filleul_id,
        code_utilise,
        date,
        created_at
      )
      VALUES (
        v_sponsor_id,
        NEW.id,
        v_invitation,
        COALESCE(NEW.created_at, now()),
        COALESCE(NEW.created_at, now())
      )
      ON CONFLICT (filleul_id) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- Enregistrement du bonus de bienvenue sans bloquer l'inscription
  BEGIN
    INSERT INTO public.transactions (
      user_id,
      type,
      amount,
      net_amount,
      status,
      phone_number,
      country,
      description
    )
    VALUES (
      NEW.id,
      'welcome_bonus',
      1000,
      1000,
      'completed',
      v_clean_phone,
      v_country,
      'Bonus de bienvenue Pi Invest Africa'
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

-- 4. Backfill idempotent des parrainages existants depuis public.profiles
INSERT INTO public.referrals (parrain_id, filleul_id, code_utilise, date, created_at)
SELECT DISTINCT ON (f.id)
  s.id AS parrain_id,
  f.id AS filleul_id,
  COALESCE(
    NULLIF(UPPER(TRIM(COALESCE(f.referred_by, f.invitation_code, f.sponsor_code))), ''),
    NULLIF(UPPER(TRIM(COALESCE(s.referral_code, s.invite_code))), ''),
    CASE
      WHEN length(regexp_replace(COALESCE(s.phone, ''), '\D', '', 'g')) >= 4
      THEN 'PIA' || right(regexp_replace(COALESCE(s.phone, ''), '\D', '', 'g'), 4)
      ELSE NULL
    END
  ) AS code_utilise,
  COALESCE(f.created_at, now()) AS date,
  COALESCE(f.created_at, now()) AS created_at
FROM public.profiles f
JOIN public.profiles s
  ON s.id <> f.id
  AND (
    f.sponsor_id = s.id
    OR (
      NULLIF(UPPER(TRIM(COALESCE(f.referred_by, f.invitation_code, f.sponsor_code))), '') IS NOT NULL
      AND UPPER(TRIM(COALESCE(f.referred_by, f.invitation_code, f.sponsor_code))) IN (
        UPPER(TRIM(COALESCE(s.referral_code, ''))),
        UPPER(TRIM(COALESCE(s.invite_code, ''))),
        CASE
          WHEN length(regexp_replace(COALESCE(s.phone, ''), '\D', '', 'g')) >= 4
          THEN 'PIA' || right(regexp_replace(COALESCE(s.phone, ''), '\D', '', 'g'), 4)
          ELSE ''
        END,
        UPPER(s.id::text)
      )
    )
  )
ORDER BY f.id, (CASE WHEN f.sponsor_id = s.id THEN 0 ELSE 1 END), s.created_at ASC
ON CONFLICT (filleul_id) DO NOTHING;

-- 5. Nettoyage dans admin_delete_user
CREATE OR REPLACE FUNCTION public.admin_delete_user(
  target_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Impossible de supprimer votre propre compte administrateur actif.';
  END IF;

  DELETE FROM public.referrals WHERE parrain_id = target_user_id OR filleul_id = target_user_id;
  DELETE FROM public.transactions WHERE user_id = target_user_id;
  DELETE FROM public.user_plans WHERE user_id = target_user_id;
  DELETE FROM public.profiles WHERE id = target_user_id;
  DELETE FROM auth.users WHERE id = target_user_id;
END;
$$;

-- 6. Activation Realtime sur public.referrals (idempotent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'referrals'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.referrals;
    END IF;
  END IF;
END;
$$;
