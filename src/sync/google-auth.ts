import { invoke, isTauri } from '@tauri-apps/api/core';
import { CloudError } from './cloud.ts';

/** The app only ever sees the files it made itself. */
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const { VITE_GOOGLE_WEB_ID: WEB_ID, VITE_GOOGLE_DESKTOP_ID: DESKTOP_ID, VITE_GOOGLE_DESKTOP_SECRET: DESKTOP_SECRET, VITE_FAKE_DRIVE: FAKE } =
  import.meta.env as Record<string, string | undefined>;

/** Lets the user sign in with Google, and gives tokens for Google Drive afterwards. */
export interface Auth {
  /** False in a build that has not been registered with Google. See the README. */
  ready: boolean;
  /** Signing in happens in the user's browser, outside the app, so it can be left half-way. */
  inBrowser?: boolean;
  /** Ask the user to sign in, with this address if there is one. False when they decide not to. */
  signIn(address?: string): Promise<boolean>;
  /** A token for this address. `spoilt` is one that was just refused. */
  token(spoilt?: string, address?: string): Promise<string>;
  forget(): Promise<void>;
}

const again = () => new CloudError('sign-in', 'Google asks you to sign in again.');
const offline = () => new CloudError('offline', 'Google could not be reached.');
/** Tokens are replaced a little before they run out. */
const usable = (seconds: number) => Date.now() + (seconds - 120) * 1000;

// ------------------------------------------------------------------------ Windows

/** The user signs in with their own browser, which then calls back to this computer. */
const desktop = (): Auth => {
  let current = { token: '', until: 0 };
  let asking: Promise<string> | null = null;

  const exchange = async (values: Record<string, string>) => {
    const body = new URLSearchParams({ client_id: DESKTOP_ID!, ...(DESKTOP_SECRET && { client_secret: DESKTOP_SECRET }), ...values });
    const answer = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body, signal: AbortSignal.timeout(30_000) }).catch(() => { throw offline(); });
    const got = await answer.json().catch(() => ({}));
    if (answer.ok) {
      current = { token: got.access_token, until: usable(got.expires_in) };
      return got as { refresh_token?: string; scope: string };
    }
    if (answer.status >= 500) throw offline();
    if (got.error === 'invalid_grant') throw again();
    throw new CloudError('other', `Google refused the sign-in: ${got.error_description ?? got.error ?? answer.status}`);
  };

  return {
    ready: !!DESKTOP_ID,
    inBrowser: true,
    async signIn(address) {
      const port = await invoke<number>('start_sign_in');
      const redirect_uri = `http://127.0.0.1:${port}`;
      const verifier = random();
      const state = random();
      const query = new URLSearchParams({
        client_id: DESKTOP_ID!, redirect_uri, response_type: 'code', scope: SCOPE, state, access_type: 'offline', prompt: address ? 'consent' : 'consent select_account',
        code_challenge: base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))),
        code_challenge_method: 'S256', ...(address && { login_hint: address }),
      });
      const back = await invoke<string | null>('finish_sign_in', { query: String(query), state });
      const answer = new URLSearchParams(back ?? 'error=access_denied');
      if (answer.get('error') === 'access_denied') return false;
      const code = answer.get('code');
      if (!code) throw new CloudError('other', `Google refused the sign-in: ${answer.get('error')}`);
      const { refresh_token, scope } = await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri });
      needsDrive(scope);
      await invoke('keep_secret', { value: refresh_token });
      return true;
    },
    async token(spoilt) {
      if (current.token !== spoilt && current.until > Date.now()) return current.token;
      asking ??= (async () => {
        const refresh_token = await invoke<string | null>('read_secret');
        if (!refresh_token) throw again();
        await exchange({ grant_type: 'refresh_token', refresh_token });
        return current.token;
      })().finally(() => { asking = null; });
      return asking;
    },
    async forget() {
      current = { token: '', until: 0 };
      await invoke('keep_secret', { value: null });
    },
  };
};

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const random = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

/** Google lets people sign in and still leave the box for Drive empty. */
function needsDrive(scope: string): void {
  if (!scope.split(' ').includes(SCOPE)) {
    throw new CloudError('sign-in', 'NoteSparrow needs permission to keep its files in your Google Drive. Sign in again and tick that box.');
  }
}

// ------------------------------------------------------------------------ Android

/** Android keeps the sign-in itself. See GooglePlugin.kt. */
const android = (): Auth => {
  const ask = async (values: { ask: boolean; address?: string; choose?: boolean; spoilt?: string }) => {
    const { token, offline: gone } = await invoke<{ token?: string; offline?: boolean }>('google_token', { choose: false, ...values });
    if (gone) throw offline();
    return token;
  };
  return {
    ready: true,
    signIn: async (address) => !!await ask({ ask: true, address, choose: !address }),
    async token(spoilt, address) {
      const token = await ask({ ask: false, address, spoilt });
      if (!token) throw again();
      return token;
    },
    async forget() {},
  };
};

// ---------------------------------------------------------------------------- web

interface TokenAnswer { access_token?: string; expires_in: number; scope: string; error?: string; error_description?: string }

/** Without a server, Google gives a web page one hour at a time, and only right after a click. */
const web = (): Auth => {
  const KEY = 'notesparrow.google-token';
  let current: { token: string; until: number } = JSON.parse(sessionStorage.getItem(KEY) ?? '{"token":"","until":0}');
  let script: Promise<void> | null = null;
  const load = () => (script ??= new Promise<void>((done, failed) => {
    const tag = document.createElement('script');
    Object.assign(tag, { src: 'https://accounts.google.com/gsi/client', async: true, onload: () => done(), onerror: () => {
      script = null;
      failed(offline());
    } });
    document.head.append(tag);
  }));
  return {
    ready: !!WEB_ID,
    async signIn(address) {
      await load();
      const answer = await new Promise<TokenAnswer | null>((done, failed) => {
        (window as any).google.accounts.oauth2.initTokenClient({
          client_id: WEB_ID, scope: SCOPE, prompt: address ? '' : 'select_account', login_hint: address, callback: done,
          error_callback: (error: { type: string }) => (error.type === 'popup_failed_to_open'
            ? failed(new CloudError('sign-in', 'Your browser blocked Google’s sign-in window. Allow it, then try again.')) : done(null)),
        }).requestAccessToken();
      });
      if (!answer || answer.error === 'access_denied') return false;
      if (!answer.access_token) throw new CloudError('other', `Google refused the sign-in: ${answer.error_description ?? answer.error}`);
      needsDrive(answer.scope);
      current = { token: answer.access_token, until: usable(answer.expires_in) };
      sessionStorage.setItem(KEY, JSON.stringify(current));
      return true;
    },
    async token(spoilt) {
      if (current.until < Date.now() || current.token === spoilt) throw again();
      return current.token;
    },
    async forget() {
      current = { token: '', until: 0 };
      sessionStorage.removeItem(KEY);
    },
  };
};

/** For tests with `npm run fake-drive`. */
const fake = (): Auth => ({ ready: true, signIn: async () => true, token: async () => 'test-ann', forget: async () => {} });

/** Another address for Google Drive. Never in a build that people use. */
export const fakeDrive = import.meta.env.DEV || import.meta.env.TAURI_ENV_DEBUG === 'true' ? FAKE : undefined;
export const createAuth = (): Auth => (fakeDrive ? fake() : !isTauri() ? web() : /android/i.test(navigator.userAgent) ? android() : desktop());
