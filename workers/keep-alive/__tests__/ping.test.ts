import { ping } from '../ping';

const env = { SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_ANON_KEY: 'anon-key' };

function fakeFetch(status: number) {
  return jest.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status });
}

describe('ping', () => {
  it('calls the leagues endpoint with the anon key in both headers', async () => {
    const fetchFn = fakeFetch(200);
    await ping(fetchFn as unknown as typeof fetch, env);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledWith('https://abc.supabase.co/rest/v1/leagues?select=id&limit=1', {
      method: 'GET',
      headers: { apikey: 'anon-key', Authorization: 'Bearer anon-key' },
    });
  });

  it('resolves on 200', async () => {
    await expect(ping(fakeFetch(200) as unknown as typeof fetch, env)).resolves.toBeUndefined();
  });

  it('rejects with the status on a non-2xx response', async () => {
    await expect(ping(fakeFetch(503) as unknown as typeof fetch, env)).rejects.toThrow('keep-alive failed: 503');
  });
});
