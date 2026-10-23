import { supabase } from '@/lib/supabase';

export const NO_LEAGUE_MESSAGE =
  "You're not in a league yet. Ask your commissioner for an invite.";

export type CurrentSeason = { seasonId: string; leagueId: string };

const resolved = new Map<string, CurrentSeason>();
const inflight = new Map<string, Promise<CurrentSeason>>();

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const userId = data.session?.user.id;
  if (!userId) throw new Error('You must be signed in to manage rosters.');
  return userId;
}

/**
 * The current season of the first league (by name) the signed-in user can see.
 * Row-level security limits the query to the user's own leagues, so no user id
 * filter is needed. Phase 2 replaces this with a real league switcher.
 */
async function findCurrentSeason(): Promise<CurrentSeason> {
  const { data, error } = await supabase
    .from('seasons')
    .select('id, league_id, league:leagues!inner(name)')
    .eq('is_current', true)
    .is('deleted_at', null)
    .is('league.deleted_at', null);
  if (error) throw error;

  const first = [...(data ?? [])].sort(
    (a, b) => a.league.name.localeCompare(b.league.name) || a.id.localeCompare(b.id)
  )[0];
  if (!first) throw new Error(NO_LEAGUE_MESSAGE);
  return { seasonId: first.id, leagueId: first.league_id };
}

/**
 * Returns the season id and league id the signed-in user is working in. Concurrent
 * calls share one in-flight request, and a found season is cached per user; a
 * miss is not cached, so joining a league later works without a restart.
 */
export async function getCurrentSeason(): Promise<CurrentSeason> {
  const userId = await currentUserId();

  const cached = resolved.get(userId);
  if (cached) return cached;

  let pending = inflight.get(userId);
  if (!pending) {
    pending = findCurrentSeason()
      .then((season) => {
        resolved.set(userId, season);
        return season;
      })
      .finally(() => {
        inflight.delete(userId);
      });
    inflight.set(userId, pending);
  }
  return pending;
}
