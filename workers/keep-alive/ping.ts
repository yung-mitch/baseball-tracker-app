export type KeepAliveEnv = { SUPABASE_URL: string; SUPABASE_ANON_KEY: string };

// One cheap read keeps the Supabase Free project from pausing. RLS may return zero
// rows; the query still counts as database activity.
export async function ping(fetchFn: typeof fetch, env: KeepAliveEnv): Promise<void> {
  const res = await fetchFn(`${env.SUPABASE_URL}/rest/v1/leagues?select=id&limit=1`, {
    method: 'GET',
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}` },
  });
  if (!res.ok) throw new Error(`keep-alive failed: ${res.status}`);
}
