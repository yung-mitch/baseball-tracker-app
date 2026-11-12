import 'react-native-url-polyfill/auto'
import 'react-native-get-random-values'

import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import * as aesjs from 'aes-js'
import { AppState, Platform } from 'react-native'

// expo-secure-store caps each value at ~2 KB — too small for a full Supabase
// JWT session. LargeSecureStore stores only a random AES-256 key in SecureStore
// and keeps the encrypted (unbounded) session blob in AsyncStorage.
class LargeSecureStore {
  private async _encrypt(key: string, value: string) {
    const encryptionKey = crypto.getRandomValues(new Uint8Array(256 / 8))

    const cipher = new aesjs.ModeOfOperation.ctr(encryptionKey, new aesjs.Counter(1))
    const encryptedBytes = cipher.encrypt(aesjs.utils.utf8.toBytes(value))

    await SecureStore.setItemAsync(key, aesjs.utils.hex.fromBytes(encryptionKey))

    return aesjs.utils.hex.fromBytes(encryptedBytes)
  }

  private async _decrypt(key: string, value: string) {
    const encryptionKeyHex = await SecureStore.getItemAsync(key)
    if (!encryptionKeyHex) {
      return encryptionKeyHex
    }

    const cipher = new aesjs.ModeOfOperation.ctr(
      aesjs.utils.hex.toBytes(encryptionKeyHex),
      new aesjs.Counter(1)
    )
    const decryptedBytes = cipher.decrypt(aesjs.utils.hex.toBytes(value))

    return aesjs.utils.utf8.fromBytes(decryptedBytes)
  }

  async getItem(key: string) {
    const encrypted = await AsyncStorage.getItem(key)
    if (!encrypted) {
      return encrypted
    }
    return await this._decrypt(key, encrypted)
  }

  async removeItem(key: string) {
    await AsyncStorage.removeItem(key)
    await SecureStore.deleteItemAsync(key)
  }

  async setItem(key: string, value: string) {
    const encrypted = await this._encrypt(key, value)
    await AsyncStorage.setItem(key, encrypted)
  }
}

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!

// LargeSecureStore is built on expo-secure-store + AsyncStorage, both native
// APIs. Expo Router statically renders the web build on the server (no
// `window`), and AsyncStorage's web shim isn't SSR-safe — so on web we defer
// to supabase-js's own SSR-safe default storage instead of our native store.
//
// PKCE on every platform: resetPasswordForEmail stores a one-time code
// verifier in this storage (so it survives an app restart while the user is
// in their mail app), and the email link carries only a `?code=` that just
// this device can exchange. No tokens ever travel in a URL. The app reads
// links itself on web too (detectSessionInUrl off), so there is one code
// path: src/lib/auth-redirect.ts and src/lib/recovery-links.ts.
//
// Sign-up: when email confirmations are on (production), the confirmation
// link also arrives with `?code=`. src/lib/confirmation-links.ts reads it and
// the confirm-email screen exchanges it; they are off in supabase/config.toml
// locally.
export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: Platform.OS === 'web' ? undefined : new LargeSecureStore(),
    flowType: 'pkce',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
})

// Auto-refresh the session only while the app is foregrounded. Native only —
// on web this has no meaningful foreground/background state during SSR.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh()
    } else {
      supabase.auth.stopAutoRefresh()
    }
  })
}
