# EAS builds and AdMob ads: design

Date: 2026-11-12
Status: **parked** (2026-11-12). The product owner chose to prove the app as a web prototype first, to stay out of native deployment dependencies. Not approved; revisit when going native. Ads are deferred with it (AdMob is native-only).

## Intent

Put the native build pipeline (EAS) in place and wire up AdMob banner ads on iOS and Android, done properly but kept modest. The goal of this release is **working plumbing**, not revenue: ads can run live, but nothing is tuned for yield. Later work (ad-free purchase, more placements, mediation) builds on this.

## Goals

1. The app builds through EAS for iOS and Android with three profiles: `development`, `preview` and `production`.
2. App identity is set: display name **MLLB**, bundle ID / package name **`com.mllb.app`** (placeholder; see "Before first store release").
3. Each EAS profile supplies its own Supabase URL and anon key through environment variables, so a hosted backend can be plugged in later without code changes.
4. AdMob banner ads show at the bottom of three screens on iOS and Android: Home (`(tabs)/home/index`), the Games list (`(tabs)/games/index`) and the Stats index (`(tabs)/stats/index`).
5. Ads can be switched off per build with `EXPO_PUBLIC_ADS_ENABLED`.
6. EU/UK consent is collected with Google's UMP before any ad request.

## Non-goals (this spec)

- Ads on the **web** build. The web build shows no ads and must not import the ads SDK.
- Ad-free purchase or subscription, rewarded ads, interstitials, mediation.
- A remote kill switch (for example a database flag).
- A hosted Supabase project. That is a **separate spec**, which will also compare cheaper alternatives to Supabase Pro (self-hosted Supabase, free tier, other providers and what they would mean for Auth, PostgREST and RLS).
- Store submission (`eas submit`), store listings, screenshots, privacy-label forms.
- Revenue tuning, ad-load analytics.

## Anti-goals (failure even if it works)

- **Any roster or app data reaching the ad SDK.** Ad requests carry no keywords, content URL, custom targeting, location, publisher-provided ID or user ID. The banner component takes no app data as props.
- Ads on or near scoring: nothing on `game/[id]/*`, `new-game/*`, auth, onboarding, rosters or settings screens.
- Real ads served from a development build, or test ads in a production build.
- A banner that shifts layout when it fails to load (offline, no fill) or covers interactive controls.
- Breaking the web build, the web CI job, or the Jest suite.
- Linking AdMob to Firebase or Google Analytics.

## Decisions (made with the product owner)

| Topic | Decision |
|---|---|
| Ad network | Google AdMob via `react-native-google-mobile-ads`. One codebase, per-platform ad unit IDs. |
| Audience | Mostly adults. **Not child-directed.** |
| Personalization | **Non-personalized ads only** (`requestNonPersonalizedAdsOnly: true`) for every request. |
| Tracking / ATT | No tracking, so no App Tracking Transparency prompt and no `NSUserTrackingUsageDescription`. |
| Consent | UMP consent form for regions that need it (EU/UK). The SDK initializes and ads load only after consent resolves (`canRequestAds`). |
| Placement | Bottom banner on Home, Games list, Stats index only. No interstitials. |
| Web | No ads. |
| Off switch | Build-time `EXPO_PUBLIC_ADS_ENABLED` per EAS profile. |
| Display name | MLLB |
| Bundle ID / package | `com.mllb.app` placeholder, to be confirmed before the first store build. |
| Hosted backend | Out of scope; separate spec. Profiles read Supabase config from env. |

## Design

### EAS setup

- Add `eas.json` with three build profiles:
  - `development`: development client (`expo-dev-client`), internal distribution, test ads, local Supabase via the developer's LAN URL.
  - `preview`: internal distribution (installable builds for testers), test ads by default, hosted Supabase values once they exist.
  - `production`: store builds, real ad unit IDs, hosted Supabase values.
- `app.json`: set `name` to MLLB, add `ios.bundleIdentifier` and `android.package` as `com.mllb.app`. Moving to `app.config.ts` is allowed if the builder needs env-driven config (for example the AdMob app IDs); builder's call.
- Install `expo-dev-client`. **Consequence:** once the ads native module is in, native development runs in a development build, not Expo Go. The web build and `npm run web` are unaffected.
- `projectId` / EAS link is created when the product owner runs `eas init` with their Expo account (see "What the product owner provides").

### Environment variables

| Variable | Purpose |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Existing. Now set per EAS profile (EAS environment variables or `eas.json` `env`). |
| `EXPO_PUBLIC_APP_ENV` | `development`, `preview` or `production`, set by each EAS profile. The **only** signal for choosing real vs test ad unit IDs (`__DEV__` is wrong for `preview`, which is a release build). Unset means `development`. *(Builder-check call.)* |
| `EXPO_PUBLIC_ADS_ENABLED` | `"true"` turns banners on. Anything else, or unset, means no ads. |
| `EXPO_PUBLIC_ADMOB_BANNER_IOS`, `EXPO_PUBLIC_ADMOB_BANNER_ANDROID` | Real banner ad unit IDs. Used **only** in production builds; every other build uses Google's official test banner IDs (`TestIds.BANNER` / `TestIds.ADAPTIVE_BANNER`). |
| AdMob **app IDs** (iOS, Android) | Required by the config plugin at build time. Google's published sample app IDs are used until the product owner creates the AdMob apps. |

`.env.example` documents all of these. No real IDs or keys are committed.

*(Builder-check calls:)*
- **Where values live.** `development` reads the developer's local `.env.development` (LAN Supabase URL is machine-specific and never goes in `eas.json`). `preview` and `production` take Supabase values from **EAS environment variables** (Expo dashboard / `eas env`), not `eas.json`; until a hosted backend exists they are unset, and the app fails at start-up with a clear "Supabase URL not configured" message rather than a silent bad request.
- **Production guard.** A `production` build with `EXPO_PUBLIC_ADS_ENABLED=true` must have real AdMob app IDs and real banner unit IDs. If any is missing or is a Google sample/test ID, the config step fails the build with a clear message. `production` with ads disabled builds with sample app IDs.

### Ad module

- One banner component (for example `src/components/ad-banner.tsx`) with a `.web.tsx` sibling that renders `null`, so the web bundle never imports `react-native-google-mobile-ads`.
- The component's only input is which placement it is (for logging/ad-unit selection if ever needed). It must not accept roster, game, team, league or user data.
- Renders nothing when ads are disabled, when consent has not resolved to `canRequestAds`, or on load failure. Reserve no space when nothing renders; **hide until loaded**, so a banner appearing after load (a one-time shift) is acceptable, but a failure never leaves a gap *(builder-check call)*. When an ad does load, it sits above the tab bar without covering content (the builder chooses the exact layout so list content stays scrollable to the end).
- An adaptive anchored banner is suggested; the exact size is the builder's call.
- A small `src/lib` module owns ads config: reading the env switch, choosing test vs real unit IDs by platform and build, and the request options (`requestNonPersonalizedAdsOnly: true`, nothing else).

### Consent and SDK start-up

- At app start (native only, ads enabled only): request consent info via UMP, show the form if required, then initialize the Mobile Ads SDK.
- Gate banner rendering on the consent result.
- Set the ad request configuration to "not child-directed" and leave under-age-of-consent unset, consistent with the audience decision.
- Settings: a "Privacy choices" entry to reopen the UMP form is required by Google for EEA users when the form applies. **Builder's call** where it sits in Settings; it is a plain row (Settings itself still shows no banner), and it shows only when UMP says privacy options are required.

### Testing

- Jest: mock `react-native-google-mobile-ads`. Unit-test the ads config module (switch off → no ads; non-production → test IDs; production → env IDs; request options contain only `requestNonPersonalizedAdsOnly`).
- Render tests: the three screens render a banner slot when enabled and none when disabled; the web variant renders nothing.
- A test that the banner component's props type carries no app data (or a review checklist item, builder's call).
- Manual checks (add to `docs/handbook/testing.md`): install a development build on a device, see test banners on the three screens, see none elsewhere, see the consent form with a EEA debug geography, and confirm the web build shows no ads.
- CI: existing app, types and web jobs keep passing. EAS builds are not run in CI in this spec.

### Handbook updates (same change)

- `tech-stack.md`: EAS, `expo-dev-client`, `react-native-google-mobile-ads`, env variables, Expo Go no longer used for native.
- `architecture.md`: the ad component, the ads config module, the consent start-up flow.
- `decisions.md`: new entries for AdMob with non-personalized ads and no app data passed; placement limits; no ads on web; the env off switch; dev builds replacing Expo Go; bundle ID placeholder.
- `testing.md`: running a development build, and the manual ad checks.
- Root `README.md` if its run commands change.

## Sequencing

**Android first** (product owner, 2026-11-12: Apple enrollment and an iOS device are not in place yet). Build, consent and ads are verified end to end on Android. iOS config (bundle ID, AdMob iOS app ID, `SKAdNetworkItems` from the config plugin, iOS unit IDs) is written in the same change but marked **built, not device-verified** in the plan and in `docs/handbook/testing.md` until an iOS development build has been run on a device. The iOS check is then a follow-up task, not a blocker for this work.

## What the product owner provides

Needed before the builder can produce a device build:

1. **Expo account** (free), and run `eas login` / `eas init` (links the project and writes the `projectId`).
2. **Apple Developer Program** membership ($99/yr) for any iOS device build. Enrollment can take days.
3. An **Android device or emulator** and an **iOS device** for testing.

Needed before real ads (not before building):

4. **AdMob account**, with an iOS app and an Android app registered (can be "not yet published"), each with one banner ad unit. Gives the real app IDs and banner unit IDs.
5. **AdMob payment and tax details** before any payout.

Needed before the first store release (not part of this spec's work, listed so nothing is missed):

6. **Confirm the bundle ID.** `com.mllb.app` is a placeholder. It cannot change after publishing.
7. **A public website** for the privacy policy URL (both stores require one) and `app-ads.txt`. A custom domain (~$10–15/yr) is recommended; whether a free subdomain satisfies AdMob's crawler must be checked against current AdMob docs.
8. **Google Play Console** ($25 one-time).
9. **Hosted backend** (separate spec).
10. Privacy policy text that discloses the ad SDK's device data collection, and the matching App Store privacy labels and Play Data Safety form.

## Left to the builder

- `app.json` vs `app.config.ts`.
- Banner size and exact layout above the tab bar.
- File names and where the consent start-up hook lives.
- Where "Privacy choices" sits in Settings.
- Versions: use what Expo SDK 57 supports. **Read https://docs.expo.dev/versions/v57.0.0/ first** (required by `AGENTS.md`), and check `react-native-google-mobile-ads`'s current Expo config-plugin setup before writing code.
