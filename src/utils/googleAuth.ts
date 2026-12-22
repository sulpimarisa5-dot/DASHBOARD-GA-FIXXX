import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
];

export type GoogleAuthErrorCode =
  | 'unauthorized-origin'
  | 'popup-closed'
  | 'popup-blocked'
  | 'config-error'
  | 'unknown';

export class GoogleAuthError extends Error {
  code: GoogleAuthErrorCode;
  origin?: string;
  rawCode?: string;

  constructor(
    code: GoogleAuthErrorCode,
    message: string,
    options?: { origin?: string; rawCode?: string },
  ) {
    super(message);
    this.name = 'GoogleAuthError';
    this.code = code;
    this.origin = options?.origin;
    this.rawCode = options?.rawCode;
  }
}

export type GoogleOriginStatus =
  | 'checking'
  | 'authorized'
  | 'unauthorized'
  | 'misconfigured'
  | 'unknown';

export interface GoogleOriginCheckResult {
  status: Exclude<GoogleOriginStatus, 'checking'>;
  origin: string;
  hostname: string;
  authorizedDomains?: string[];
  reason?: string;
}

export interface GoogleSignInResult {
  accessToken: string;
  email: string;
  displayName: string;
}

let cachedAuth: Auth | null = null;
let cachedProvider: GoogleAuthProvider | null = null;
// In-memory access token cache (never stored in localStorage or sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export function getCurrentOrigin(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return window.location.origin || '';
}

export function getCurrentHostname(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return window.location.hostname || '';
}

export function getGoogleAuthMetadata(): {
  projectId: string;
  authDomain: string;
  hasOAuthClientId: boolean;
} {
  return {
    projectId: firebaseConfig?.projectId ?? '',
    authDomain: firebaseConfig?.authDomain ?? '',
    hasOAuthClientId: Boolean(firebaseConfig?.oAuthClientId),
  };
}

export function isHostnameAuthorized(hostname: string, authorizedDomains: string[]): boolean {
  const normalizedHost = hostname.trim().toLowerCase();
  if (!normalizedHost) return false;
  return authorizedDomains.some((rawDomain) => {
    const domain = String(rawDomain || '').trim().toLowerCase();
    if (!domain) return false;
    return normalizedHost === domain || normalizedHost.endsWith(`.${domain}`);
  });
}

export function isUnauthorizedOriginError(err: unknown): boolean {
  if (err instanceof GoogleAuthError && err.code === 'unauthorized-origin') {
    return true;
  }
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code).toLowerCase()
      : '';
  const message =
    err instanceof Error
      ? err.message.toLowerCase()
      : typeof err === 'string'
        ? err.toLowerCase()
        : '';

  if (
    code === 'auth/unauthorized-domain' ||
    code === 'auth/operation-not-allowed' ||
    code === 'origin_mismatch' ||
    code === 'redirect_uri_mismatch' ||
    code === 'unauthorized_client'
  ) {
    return true;
  }

  return (
    message.includes('unauthorized-domain') ||
    message.includes('unauthorized domain') ||
    message.includes('origin_mismatch') ||
    message.includes('not a valid origin') ||
    message.includes('authorized javascript origins') ||
    message.includes('api_key_http_referrer_blocked')
  );
}

function getFirebaseAuthAndProvider(): { auth: Auth; provider: GoogleAuthProvider } {
  if (!firebaseConfig?.apiKey || !firebaseConfig?.authDomain) {
    throw new GoogleAuthError(
      'config-error',
      'Konfigurasi Google Sign-In belum lengkap. Gunakan Aktivasi Akun Manual di bawah.',
      { origin: getCurrentOrigin() },
    );
  }

  if (!cachedAuth) {
    try {
      const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
      cachedAuth = getAuth(app);
    } catch (err) {
      throw new GoogleAuthError(
        'config-error',
        'Layanan Google Sign-In tidak dapat diinisialisasi di lingkungan ini. Gunakan Aktivasi Akun Manual.',
        {
          origin: getCurrentOrigin(),
          rawCode: err instanceof Error ? err.message : undefined,
        },
      );
    }
  }

  if (!cachedProvider) {
    const provider = new GoogleAuthProvider();
    for (const scope of SCOPES) {
      provider.addScope(scope);
    }
    provider.setCustomParameters({ prompt: 'select_account' });
    cachedProvider = provider;
  }

  return { auth: cachedAuth, provider: cachedProvider };
}

export async function checkGoogleOriginAuthorization(): Promise<GoogleOriginCheckResult> {
  const origin = getCurrentOrigin();
  const hostname = getCurrentHostname();

  if (!firebaseConfig?.apiKey || !firebaseConfig?.authDomain) {
    return {
      status: 'misconfigured',
      origin,
      hostname,
      reason: 'Konfigurasi Firebase/Google OAuth belum tersedia.',
    };
  }

  if (!hostname) {
    return { status: 'unknown', origin, hostname };
  }

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), 4500);

  try {
    const url = `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(
      firebaseConfig.apiKey,
    )}`;
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    });

    if (response.ok) {
      const data = (await response.json()) as { authorizedDomains?: unknown };
      if (Array.isArray(data?.authorizedDomains)) {
        const domains = data.authorizedDomains
          .filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
        if (isHostnameAuthorized(hostname, domains)) {
          return {
            status: 'authorized',
            origin,
            hostname,
            authorizedDomains: domains,
          };
        }
        return {
          status: 'unauthorized',
          origin,
          hostname,
          authorizedDomains: domains,
          reason: 'domain-not-listed',
        };
      }
    } else if (response.status === 403) {
      const text = await response.text().catch(() => '');
      const lower = text.toLowerCase();
      if (
        lower.includes('referer') ||
        lower.includes('referrer') ||
        lower.includes('blocked') ||
        lower.includes('origin')
      ) {
        return {
          status: 'unauthorized',
          origin,
          hostname,
          reason: 'referrer-blocked',
        };
      }
    }

    return { status: 'unknown', origin, hostname };
  } catch {
    // Never throw on pre-check network failure; fallback to runtime error handling on click
    return { status: 'unknown', origin, hostname };
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

interface GoogleOAuth2TokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleOAuth2TokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleIdentityWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          callback: (response: GoogleOAuth2TokenResponse) => void;
          error_callback?: (error: { type?: string; message?: string }) => void;
        }) => GoogleOAuth2TokenClient;
        revoke?: (token: string, done?: () => void) => void;
      };
    };
  };
}

function getGisOAuth2() {
  if (typeof window === 'undefined') return null;
  return (window as GoogleIdentityWindow).google?.accounts?.oauth2 ?? null;
}

function signInWithGisTokenClient(clientId: string, origin: string): Promise<GoogleSignInResult> {
  const oauth2 = getGisOAuth2();
  if (!oauth2) {
    return Promise.reject(
      new GoogleAuthError(
        'config-error',
        'Skrip Google Identity Services belum termuat. Silakan coba lagi atau gunakan Aktivasi Akun Manual.',
        { origin },
      ),
    );
  }

  return new Promise<GoogleSignInResult>((resolve, reject) => {
    try {
      const tokenClient = oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES.join(' '),
        callback: (response) => {
          if (response.error) {
            const errCode = String(response.error).toLowerCase();
            if (
              errCode === 'origin_mismatch' ||
              errCode === 'redirect_uri_mismatch' ||
              errCode === 'unauthorized_client'
            ) {
              reject(
                new GoogleAuthError(
                  'unauthorized-origin',
                  `Domain/origin saat ini (${origin || 'origin tidak diketahui'}) belum terdaftar pada Google Cloud Console / OAuth Authorized Origins.`,
                  { origin, rawCode: response.error },
                ),
              );
              return;
            }
            if (errCode === 'access_denied') {
              reject(
                new GoogleAuthError('popup-closed', 'Proses masuk Google dibatalkan.', {
                  origin,
                  rawCode: response.error,
                }),
              );
              return;
            }
            reject(
              new GoogleAuthError(
                'unknown',
                response.error_description ||
                  'Autentikasi Google tidak dapat diselesaikan saat ini. Silakan gunakan Aktivasi Akun Manual di bawah.',
                { origin, rawCode: response.error },
              ),
            );
            return;
          }

          if (!response.access_token) {
            reject(
              new GoogleAuthError(
                'unknown',
                'Token akses Google tidak diterima. Silakan coba masuk kembali atau gunakan Aktivasi Akun Manual.',
                { origin },
              ),
            );
            return;
          }

          cachedAccessToken = response.access_token;
          resolve({
            accessToken: response.access_token,
            email: '',
            displayName: '',
          });
        },
        error_callback: (err) => {
          const type = String(err?.type || '').toLowerCase();
          if (type === 'popup_closed') {
            reject(
              new GoogleAuthError('popup-closed', 'Proses masuk Google dibatalkan.', {
                origin,
                rawCode: err?.type,
              }),
            );
            return;
          }
          if (type === 'popup_failed_to_open') {
            reject(
              new GoogleAuthError(
                'popup-blocked',
                'Pop-up Google diblokir oleh browser. Izinkan pop-up untuk halaman ini atau gunakan Aktivasi Akun Manual di bawah.',
                { origin, rawCode: err?.type },
              ),
            );
            return;
          }
          reject(
            new GoogleAuthError(
              'unknown',
              'Autentikasi Google tidak dapat diselesaikan saat ini. Silakan gunakan Aktivasi Akun Manual di bawah.',
              { origin, rawCode: err?.type || err?.message },
            ),
          );
        },
      });

      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      reject(
        isUnauthorizedOriginError(err)
          ? new GoogleAuthError(
              'unauthorized-origin',
              `Domain/origin saat ini (${origin || 'origin tidak diketahui'}) belum terdaftar pada Google Cloud Console / OAuth Authorized Origins.`,
              { origin },
            )
          : new GoogleAuthError(
              'unknown',
              'Gagal membuka jendela masuk Google. Silakan gunakan Aktivasi Akun Manual di bawah.',
              { origin, rawCode: err instanceof Error ? err.message : undefined },
            ),
      );
    }
  });
}

export async function signInWithGooglePopup(): Promise<GoogleSignInResult> {
  const origin = getCurrentOrigin();

  // Prefer Google Identity Services (accounts.google.com/gsi/client) when loaded and oAuthClientId is configured
  const oauthClientId = firebaseConfig?.oAuthClientId?.trim();
  if (oauthClientId && getGisOAuth2()) {
    return signInWithGisTokenClient(oauthClientId, origin);
  }

  const { auth, provider } = getFirebaseAuthAndProvider();

  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    if (!accessToken) {
      throw new GoogleAuthError(
        'unknown',
        'Token akses Google tidak diterima. Silakan coba masuk kembali atau gunakan Aktivasi Akun Manual.',
        { origin },
      );
    }
    cachedAccessToken = accessToken;
    return {
      accessToken,
      email: result.user.email ?? '',
      displayName: result.user.displayName ?? '',
    };
  } catch (err: unknown) {
    if (err instanceof GoogleAuthError) {
      throw err;
    }

    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new GoogleAuthError('popup-closed', 'Proses masuk Google dibatalkan.', {
        origin,
        rawCode: code,
      });
    }
    if (code === 'auth/popup-blocked') {
      throw new GoogleAuthError(
        'popup-blocked',
        'Pop-up Google diblokir oleh browser. Izinkan pop-up untuk halaman ini atau gunakan Aktivasi Akun Manual di bawah.',
        { origin, rawCode: code },
      );
    }
    if (isUnauthorizedOriginError(err)) {
      throw new GoogleAuthError(
        'unauthorized-origin',
        `Domain/origin saat ini (${origin || 'origin tidak diketahui'}) belum terdaftar pada Google Cloud Console / OAuth Authorized Origins.`,
        { origin, rawCode: code },
      );
    }
    if (err instanceof Error) {
      throw new GoogleAuthError(
        'unknown',
        'Autentikasi Google tidak dapat diselesaikan saat ini. Silakan gunakan Aktivasi Akun Manual di bawah.',
        { origin, rawCode: code || err.message },
      );
    }
    throw new GoogleAuthError(
      'unknown',
      'Gagal melakukan autentikasi Google. Silakan gunakan Aktivasi Akun Manual di bawah.',
      { origin },
    );
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleDriveScopes(): readonly string[] {
  return SCOPES;
}

export function getCachedGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearCachedGoogleAccessToken(): void {
  cachedAccessToken = null;
}

export function initGoogleAuth(
  onAuthSuccess?: (user: User | null, token: string) => void,
  onAuthFailure?: () => void,
): () => void {
  if (!firebaseConfig?.apiKey || !firebaseConfig?.authDomain) {
    if (cachedAccessToken) {
      onAuthSuccess?.(null, cachedAccessToken);
    } else {
      onAuthFailure?.();
    }
    return () => {};
  }

  let authInstance: Auth;
  try {
    authInstance = getFirebaseAuthAndProvider().auth;
  } catch {
    if (cachedAccessToken) {
      onAuthSuccess?.(null, cachedAccessToken);
    } else {
      onAuthFailure?.();
    }
    return () => {};
  }

  return onAuthStateChanged(authInstance, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else if (cachedAccessToken && !isSigningIn) {
      // Allow GIS-only token session when user signed in via GIS token client
      onAuthSuccess?.(null, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function signOutGoogle(): Promise<void> {
  const tokenToRevoke = cachedAccessToken;
  cachedAccessToken = null;

  const oauth2 = getGisOAuth2();
  if (tokenToRevoke && oauth2?.revoke) {
    try {
      oauth2.revoke(tokenToRevoke);
    } catch {
      // Ignore GIS revoke errors
    }
  }

  if (!cachedAuth) return;
  try {
    await signOut(cachedAuth);
  } catch {
    // Ignore sign-out errors if Firebase Auth was unavailable
  }
}
