import bcryptjs from 'bcryptjs';

export interface BcryptLike {
  hash(password: string, saltOrRounds: number | string): Promise<string>;
  compare(password: string, encrypted: string): Promise<boolean>;
  genSalt(rounds?: number): Promise<string>;
}

type NativeBcryptLoader = () => Promise<BcryptLike | null>;

const defaultNativeLoader: NativeBcryptLoader = async () => {
  const mod: any = await import('bcrypt');
  const candidate = mod?.default || mod;
  if (
    candidate &&
    typeof candidate.compare === 'function' &&
    typeof candidate.hash === 'function' &&
    typeof candidate.genSalt === 'function'
  ) {
    return candidate as BcryptLike;
  }
  return null;
};

let nativeLoader: NativeBcryptLoader = defaultNativeLoader;
let resolvedProvider: BcryptLike | null = null;
let providerName: 'bcrypt-native' | 'bcryptjs-fallback' = 'bcryptjs-fallback';

/**
 * Charge l'implémentation native `bcrypt` (libuv threadpool — non bloquante pour l'Event Loop)
 * avec repli automatique et transparent vers `bcryptjs` si le binaire natif est indisponible.
 * Les hashes `$2a$` / `$2b$` sont 100 % compatibles entre les deux bibliothèques.
 */
async function getProvider(): Promise<BcryptLike> {
  if (resolvedProvider) return resolvedProvider;
  try {
    const candidate = await nativeLoader();
    if (candidate) {
      resolvedProvider = candidate;
      providerName = 'bcrypt-native';
      return resolvedProvider;
    }
  } catch {
    // Repli transparent vers bcryptjs
  }
  resolvedProvider = bcryptjs;
  providerName = 'bcryptjs-fallback';
  return resolvedProvider;
}

export async function hashPassword(password: string, rounds = 10): Promise<string> {
  const provider = await getProvider();
  const salt = await provider.genSalt(rounds);
  return provider.hash(password, salt);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  const provider = await getProvider();
  return provider.compare(password, hash);
}

export async function genPasswordSalt(rounds = 10): Promise<string> {
  const provider = await getProvider();
  return provider.genSalt(rounds);
}

export async function getPasswordHashProviderName(): Promise<'bcrypt-native' | 'bcryptjs-fallback'> {
  await getProvider();
  return providerName;
}

/**
 * Helpers dédiés aux tests automatisés pour vérifier le basculement sur `bcryptjs-fallback`.
 */
export function __setNativeBcryptLoaderForTest(loader: NativeBcryptLoader | null): void {
  nativeLoader = loader ?? defaultNativeLoader;
  resolvedProvider = null;
  providerName = 'bcryptjs-fallback';
}
