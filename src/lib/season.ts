import { newId } from '@/lib/ids';
import { supabase } from '@/lib/supabase';

export const DEFAULT_SEASON_NAME = 'Default season';

const resolved = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const userId = data.session?.user.id;
  if (!userId) throw new Error('You must be signed in to manage rosters.');
  return userId;
}

async function findDefaultSeason(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('seasons')
    .select('id')
    .eq('owner_id', userId)
    .eq('name', DEFAULT_SEASON_NAME)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(1);
  if (error) throw error;
  return data?.[0]?.id ?? null;
}

async function resolveDefaultSeason(userId: string): Promise<string> {
  const existing = await findDefaultSeason(userId);
  if (existing) return existing;

  const id = newId();
  const { error } = await supabase
    .from('seasons')
    .insert({ id, owner_id: userId, name: DEFAULT_SEASON_NAME });
  if (!error) return id;

  // Another device or tab may have created the season between our read and
  // insert; if it is there now, use it instead of failing.
  const raced = await findDefaultSeason(userId);
  if (raced) return raced;
  throw error;
}

/**
 * Returns the id of the signed-in user's "Default season", creating it when
 * absent. Concurrent calls share one in-flight request, so they make at most
 * one insert; the result is cached per user afterwards.
 */
export async function getOrCreateDefaultSeason(): Promise<string> {
  const userId = await currentUserId();

  const cached = resolved.get(userId);
  if (cached) return cached;

  let pending = inflight.get(userId);
  if (!pending) {
    pending = resolveDefaultSeason(userId)
      .then((id) => {
        resolved.set(userId, id);
        return id;
      })
      .finally(() => {
        inflight.delete(userId);
      });
    inflight.set(userId, pending);
  }
  return pending;
}
