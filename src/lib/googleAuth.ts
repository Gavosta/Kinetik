import { Capacitor } from '@capacitor/core';
import { SocialLogin } from '@capgo/capacitor-social-login';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Single least-privilege scope: access ONLY files created/used by Kinetik in Google Drive
export const SCOPES = ['https://www.googleapis.com/auth/drive.file'];

export interface GoogleDriveUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

let auth: Auth;
try {
  auth = Capacitor.isNativePlatform()
    ? initializeAuth(app, { persistence: indexedDBLocalPersistence })
    : getAuth(app);
} catch {
  auth = getAuth(app);
}

const TOKEN_SESSION_KEY = 'kinetik_drive_token_session_v1';
const STAY_CONNECTED_KEY = 'kinetik_drive_stay_connected_v1';
const TOKEN_DEFAULT_TTL_MS = 55 * 60_000; // 55 min (Google OAuth access tokens last ~60 min)

// In-memory access token cache (restored from sessionStorage during the same tab session if unexpired)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;
let cachedNativeUser: GoogleDriveUser | null = null;
let nativeInitPromise: Promise<void> | null = null;
let silentReconnectPromise: Promise<{ user: GoogleDriveUser; accessToken: string } | null> | null = null;

function persistSessionToken(token: string, ttlMs = TOKEN_DEFAULT_TTL_MS): void {
  cachedAccessToken = token;
  cachedTokenExpiresAt = Date.now() + ttlMs;
  try {
    window.sessionStorage.setItem(
      TOKEN_SESSION_KEY,
      JSON.stringify({ token, expiresAt: cachedTokenExpiresAt })
    );
  } catch {
    // ignore storage errors
  }
}

function restoreSessionToken(): string | null {
  if (cachedAccessToken && Date.now() < cachedTokenExpiresAt) {
    return cachedAccessToken;
  }
  try {
    const raw = window.sessionStorage.getItem(TOKEN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
    if (
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      typeof parsed.expiresAt === 'number' &&
      Date.now() < parsed.expiresAt
    ) {
      cachedAccessToken = parsed.token;
      cachedTokenExpiresAt = parsed.expiresAt;
      return parsed.token;
    }
    window.sessionStorage.removeItem(TOKEN_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
  return null;
}

function clearPersistedSessionToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
  try {
    window.sessionStorage.removeItem(TOKEN_SESSION_KEY);
  } catch {
    // ignore
  }
}

function saveStayConnectedHint(user: GoogleDriveUser): void {
  try {
    window.localStorage.setItem(STAY_CONNECTED_KEY, JSON.stringify(user));
  } catch {
    // ignore
  }
}

export function loadStayConnectedHint(): GoogleDriveUser | null {
  try {
    const raw = window.localStorage.getItem(STAY_CONNECTED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleDriveUser>;
    if (typeof parsed.uid === 'string' && parsed.uid.length > 0) {
      return {
        uid: parsed.uid,
        displayName: parsed.displayName ?? null,
        email: parsed.email ?? null,
        photoURL: parsed.photoURL ?? null,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function clearStayConnectedHint(): void {
  try {
    window.localStorage.removeItem(STAY_CONNECTED_KEY);
  } catch {
    // ignore
  }
}

function toDriveUser(user: User): GoogleDriveUser {
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    photoURL: user.photoURL,
  };
}

async function ensureNativeGoogleAuthReady(): Promise<void> {
  if (!nativeInitPromise) {
    const webClientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId;
    if (!webClientId) {
      throw new Error(
        `Identifiant OAuth Web manquant dans la configuration Firebase (${firebaseConfig.projectId}).`
      );
    }
    nativeInitPromise = SocialLogin.initialize({
      google: {
        webClientId,
        mode: 'online',
      },
    }).catch((err) => {
      nativeInitPromise = null;
      throw err;
    });
  }
  await nativeInitPromise;
}

function formatNativeGoogleError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('cancel') || lower.includes('dismiss')) {
    return new Error('Connexion Google annulée.');
  }
  if (
    lower.includes('10') &&
    (lower.includes('developer') || lower.includes('apiexception') || lower.includes('status'))
  ) {
    return new Error(
      `Configuration Android OAuth incomplète pour com.kinetik.app (projet ${firebaseConfig.projectId}). Ajoutez l'empreinte SHA-1 de l'APK dans Google Cloud / Firebase Console (ID client OAuth Android).`
    );
  }
  if (lower.includes('developer_error') || lower.includes('cannot find a matching credential')) {
    return new Error(
      `Aucun compte Google compatible ou empreinte SHA-1 non enregistrée pour com.kinetik.app (projet ${firebaseConfig.projectId}).`
    );
  }
  if (
    lower.includes('account reauth failed') ||
    lower.includes('[16]')
  ) {
    return new Error(
      `Connexion Google refusée ([16]). Vérifiez que l’empreinte SHA-1 exacte de cet APK (indiquée dans les notes de release GitHub) est bien enregistrée dans le projet ${firebaseConfig.projectId} pour com.kinetik.app (et non dans un autre projet), et que votre compte Gmail est bien autorisé.${raw ? ` (${raw})` : ''}`
    );
  }
  if (lower.includes('modifiedmainactivity')) {
    return new Error(
      'MainActivity Android doit être reconstruite avec la dernière version du workflow GitHub pour autoriser Google Drive.'
    );
  }
  return new Error(
    raw ? `Connexion Google impossible : ${raw}` : 'Impossible de se connecter à Google Drive.'
  );
}

export function initGoogleAuth(
  onAuthSuccess?: (user: GoogleDriveUser, token: string) => void,
  onAuthSignedOut?: (user: GoogleDriveUser | null) => void
) {
  const rememberedHint = loadStayConnectedHint();
  const restoredToken = restoreSessionToken();

  // Immediately restore active same-tab session before waiting on Firebase listener
  if (restoredToken && rememberedHint) {
    cachedNativeUser = rememberedHint;
    onAuthSuccess?.(rememberedHint, restoredToken);
  }

  return onAuthStateChanged(auth, (user) => {
    const token = restoreSessionToken();
    if (user) {
      const mapped = toDriveUser(user);
      if (token) {
        saveStayConnectedHint(mapped);
        onAuthSuccess?.(mapped, token);
      } else if (!isSigningIn) {
        clearPersistedSessionToken();
        onAuthSignedOut?.(mapped);
      }
    } else if (cachedNativeUser && token) {
      onAuthSuccess?.(cachedNativeUser, token);
    } else if (!isSigningIn) {
      const hint = loadStayConnectedHint();
      if (hint && token) {
        cachedNativeUser = hint;
        onAuthSuccess?.(hint, token);
      } else {
        clearPersistedSessionToken();
        cachedNativeUser = null;
        onAuthSignedOut?.(hint);
      }
    }
  });
}

async function signInNativeGoogleDrive(): Promise<{ user: GoogleDriveUser; accessToken: string }> {
  await ensureNativeGoogleAuthReady();

  const standardOptions = {
    scopes: SCOPES,
    style: 'standard' as const,
    filterByAuthorizedAccounts: false,
    forceRefreshToken: true,
  };

  const bottomFallbackOptions = {
    scopes: SCOPES,
    style: 'bottom' as const,
    filterByAuthorizedAccounts: false,
    autoSelectEnabled: false,
    forcePrompt: true,
    forceRefreshToken: true,
  };

  let loginResult;
  try {
    loginResult = await SocialLogin.login({
      provider: 'google',
      options: standardOptions,
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    // Retry with Credential Manager bottom-sheet flow (GetGoogleIdOption) after clearing stale state on [16]
    if (lower.includes('account reauth failed') || lower.includes('[16]')) {
      try {
        await SocialLogin.logout({ provider: 'google' });
      } catch {
        // ignore clear error before retry
      }
      try {
        loginResult = await SocialLogin.login({
          provider: 'google',
          options: bottomFallbackOptions,
        });
      } catch (retryErr) {
        throw formatNativeGoogleError(retryErr);
      }
    } else {
      throw formatNativeGoogleError(err);
    }
  }

  if (loginResult.result.responseType !== 'online') {
    throw new Error("Réponse OAuth inattendue lors de la connexion Google Drive.");
  }

  const accessToken = loginResult.result.accessToken?.token;
  if (!accessToken) {
    throw new Error(
      "Impossible d'obtenir l'autorisation Google Drive. Vérifiez que votre compte est autorisé et réessayez."
    );
  }

  const profile = loginResult.result.profile;
  const fallbackUser: GoogleDriveUser = {
    uid: profile.id || profile.email || 'google-user',
    displayName:
      profile.name || [profile.givenName, profile.familyName].filter(Boolean).join(' ') || null,
    email: profile.email || null,
    photoURL: profile.imageUrl || null,
  };

  let resolvedUser = fallbackUser;
  if (loginResult.result.idToken) {
    try {
      const cred = GoogleAuthProvider.credential(loginResult.result.idToken, accessToken);
      const fbRes = await signInWithCredential(auth, cred);
      resolvedUser = toDriveUser(fbRes.user);
    } catch {
      // Keep native profile + valid Drive OAuth accessToken even if Firebase Auth rejects WebView origin
    }
  }

  cachedNativeUser = resolvedUser;
  persistSessionToken(accessToken);
  saveStayConnectedHint(resolvedUser);
  return { user: resolvedUser, accessToken };
}

/**
 * Attempts a silent Google Drive token refresh without showing UI when possible.
 * On native Android (Capacitor), Credential Manager auto-selects the already-authorized account.
 * On Web, returns an unexpired session token if still valid.
 */
export async function trySilentReconnectGoogleDrive(): Promise<{
  user: GoogleDriveUser;
  accessToken: string;
} | null> {
  const hint = getCurrentGoogleUser() ?? loadStayConnectedHint();
  if (!hint) return null;

  const existingToken = restoreSessionToken();
  if (existingToken) {
    return { user: hint, accessToken: existingToken };
  }

  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  if (silentReconnectPromise) return silentReconnectPromise;

  silentReconnectPromise = (async () => {
    isSigningIn = true;
    try {
      await ensureNativeGoogleAuthReady();
      const loginResult = await SocialLogin.login({
        provider: 'google',
        options: {
          scopes: SCOPES,
          style: 'bottom' as const,
          filterByAuthorizedAccounts: true,
          autoSelectEnabled: true,
          forcePrompt: false,
          forceRefreshToken: true,
        },
      });
      if (loginResult.result.responseType !== 'online') return null;
      const accessToken = loginResult.result.accessToken?.token;
      if (!accessToken) return null;
      const profile = loginResult.result.profile;
      const resolvedUser: GoogleDriveUser = {
        uid: profile.id || hint.uid,
        displayName:
          profile.name ||
          [profile.givenName, profile.familyName].filter(Boolean).join(' ') ||
          hint.displayName,
        email: profile.email || hint.email,
        photoURL: profile.imageUrl || hint.photoURL,
      };
      cachedNativeUser = resolvedUser;
      persistSessionToken(accessToken);
      saveStayConnectedHint(resolvedUser);
      return { user: resolvedUser, accessToken };
    } catch {
      return null;
    } finally {
      isSigningIn = false;
      silentReconnectPromise = null;
    }
  })();

  return silentReconnectPromise;
}

export async function signInWithGoogleDrive(opts?: {
  hintEmail?: string | null;
}): Promise<{
  user: GoogleDriveUser;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    if (Capacitor.isNativePlatform()) {
      return await signInNativeGoogleDrive();
    }

    const webProvider = new GoogleAuthProvider();
    for (const scope of SCOPES) {
      webProvider.addScope(scope);
    }
    if (opts?.hintEmail) {
      webProvider.setCustomParameters({ login_hint: opts.hintEmail });
    } else {
      webProvider.setCustomParameters({ prompt: 'select_account' });
    }

    const result = await signInWithPopup(auth, webProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("Impossible d'obtenir l'autorisation Google Drive.");
    }
    const driveUser = toDriveUser(result.user);
    persistSessionToken(credential.accessToken);
    saveStayConnectedHint(driveUser);
    return { user: driveUser, accessToken: credential.accessToken };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        `Le domaine « ${host} » n'est pas autorisé dans Firebase Authentication (projet ${firebaseConfig.projectId}). Ajoutez-le dans la console Firebase → Authentication → Settings → Authorized domains.`
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'La fenêtre de connexion Google a été bloquée par le navigateur. Autorisez les pop-ups puis réessayez.'
      );
    }
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Connexion Google annulée.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        `La connexion Google n'est pas activée dans Firebase Authentication (projet ${firebaseConfig.projectId}).`
      );
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleAccessToken(): string | null {
  return restoreSessionToken();
}

export function clearGoogleAccessToken(): void {
  clearPersistedSessionToken();
}

export function getCurrentGoogleUser(): GoogleDriveUser | null {
  return auth.currentUser ? toDriveUser(auth.currentUser) : cachedNativeUser ?? loadStayConnectedHint();
}

export async function signOutGoogleDrive(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await ensureNativeGoogleAuthReady();
      await SocialLogin.logout({ provider: 'google' });
    } catch {
      // ignore native logout error
    }
  }
  try {
    await auth.signOut();
  } catch {
    // ignore if not signed in to Firebase
  }
  clearPersistedSessionToken();
  clearStayConnectedHint();
  cachedNativeUser = null;
}
