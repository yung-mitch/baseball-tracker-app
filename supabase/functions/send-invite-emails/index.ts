// Supabase Edge Function (Deno): POST { leagueId, role, emails } with the caller's session.
// Excluded from the app's tsc (Deno imports); the logic and its tests are in handler.ts (D-143).
//
// Secrets (supabase secrets set ...): RESEND_API_KEY, INVITE_FROM_EMAIL (for example
// "MLLB <no-reply@example.com>") and APP_WEB_URL (the web app's address, no trailing slash).
// SUPABASE_URL and SUPABASE_ANON_KEY are provided by the platform.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { handleSendInvites, resendSender, type CreatedInvite } from './handler.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('INVITE_FROM_EMAIL');
  const appUrl = Deno.env.get('APP_WEB_URL');
  if (!apiKey || !from || !appUrl) return json(500, { error: 'Email invites are not set up yet.' });

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json(401, { error: 'Sign in first.' });
  // Every database call runs as the caller, so their own permissions apply.
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) return json(401, { error: 'Sign in first.' });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json(400, { error: 'Invalid request.' });
  }

  const result = await handleSendInvites(
    raw,
    {
      createInvites: async ({ leagueId, role, emails }) => {
        const { data, error } = await supabase.rpc('create_email_invites', {
          p_league: leagueId,
          p_role: role,
          p_emails: emails,
        });
        return { data: (data as CreatedInvite[] | null) ?? null, error };
      },
      revokeInvite: (inviteId) => supabase.rpc('revoke_invite', { p_invite: inviteId }),
      leagueName: async (leagueId) => {
        const { data } = await supabase.from('leagues').select('name').eq('id', leagueId).maybeSingle();
        return (data?.name as string | undefined) ?? null;
      },
      inviterName: async () => {
        const { data } = await supabase.from('profiles').select('display_name').eq('id', user.user.id).maybeSingle();
        return (data?.display_name as string | undefined) ?? null;
      },
      sendEmail: resendSender(fetch, apiKey, from),
    },
    appUrl
  );
  return json(result.status, result.body);
});
