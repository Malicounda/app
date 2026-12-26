import { TtlCache, _ttlCacheTestHooks } from '../lib/ttlCache.js';

describe('TtlCache et invalidation Redis Pub/Sub', () => {
  afterEach(() => {
    _ttlCacheTestHooks.setPublisher(null);
  });

  it('effectue set, get, delete et clear localement sans publier pour un cache anonyme', () => {
    const published: any[][] = [];
    _ttlCacheTestHooks.setPublisher({
      call: async (...args: any[]) => {
        published.push(args);
        return 1;
      },
    });

    const cache = new TtlCache<string>(10_000, 10);
    cache.set('a', '1');
    expect(cache.get('a')).toBe('1');
    cache.delete('a');
    expect(cache.get('a')).toBeUndefined();
    cache.set('b', '2');
    cache.clear();
    expect(cache.get('b')).toBeUndefined();
    expect(published).toHaveLength(0);
  });

  it('publie une invalidation Redis sur delete et clear pour un cache nommé', () => {
    const published: any[][] = [];
    _ttlCacheTestHooks.setPublisher({
      call: async (...args: any[]) => {
        published.push(args);
        return 1;
      },
    });

    const cacheName = `test_pub_${Date.now()}`;
    const cache = new TtlCache<string>(10_000, 10, cacheName);
    cache.set('user:1', 'CHASSE');
    cache.delete('user:1');
    cache.clear();

    expect(published).toHaveLength(2);
    expect(published[0][0]).toBe('PUBLISH');
    expect(published[0][1]).toBe(_ttlCacheTestHooks.channel);
    expect(JSON.parse(published[0][2])).toMatchObject({
      src: _ttlCacheTestHooks.instanceId,
      cache: cacheName,
      op: 'delete',
      key: 'user:1',
    });
    expect(JSON.parse(published[1][2])).toMatchObject({
      src: _ttlCacheTestHooks.instanceId,
      cache: cacheName,
      op: 'clear',
    });
  });

  it('applique les invalidations distantes et ignore ses propres messages', () => {
    const cacheName = `test_sub_${Date.now()}`;
    const cache = new TtlCache<string>(10_000, 10, cacheName);
    cache.set('k1', 'v1');
    cache.set('k2', 'v2');

    // Auto-écho ignoré
    _ttlCacheTestHooks.dispatchRemote(
      JSON.stringify({
        src: _ttlCacheTestHooks.instanceId,
        cache: cacheName,
        op: 'delete',
        key: 'k1',
      })
    );
    expect(cache.get('k1')).toBe('v1');

    // JSON invalide ignoré
    _ttlCacheTestHooks.dispatchRemote('not-json');
    expect(cache.get('k1')).toBe('v1');

    // Delete distant
    _ttlCacheTestHooks.dispatchRemote(
      JSON.stringify({
        src: 'other-instance',
        cache: cacheName,
        op: 'delete',
        key: 'k1',
      })
    );
    expect(cache.get('k1')).toBeUndefined();
    expect(cache.get('k2')).toBe('v2');

    // Clear distant
    _ttlCacheTestHooks.dispatchRemote(
      JSON.stringify({
        src: 'other-instance',
        cache: cacheName,
        op: 'clear',
      })
    );
    expect(cache.get('k2')).toBeUndefined();
  });
});
