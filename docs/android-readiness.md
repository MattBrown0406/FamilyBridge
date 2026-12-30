# Android verification for FamilyBridge

Use the existing Play listing for `com.familybridgeapp.app`. Check the transfer status, upload certificate and highest used version code across all tracks in Play Console. Supply a verified unused higher `ANDROID_VERSION_CODE` for production. Keep upload keys and service credentials outside the repository. A successful JavaScript export or a passing CI run does not establish Play readiness.

## Build and links

- Run `npm run export:android` for a Metro bundle check. A real native build must also verify the merged manifest, microphone and notification permissions, blocked background permissions and the release version check. Test an upgrade of the existing Play app through internal testing.
- Use the SHA-256 fingerprint from **App signing key certificate** in Play Console. A locally signed APK can have a different fingerprint. Run `npm run --silent android:links -- "$PLAY_SIGNING_SHA256"` with the public colon-separated fingerprint. Additional public fingerprints are supported during a signing key rotation.
- Review the output and merge the statement with any existing ones at `https://familybridgeapp.com/.well-known/assetlinks.json`. Serve JSON over HTTPS without redirects. Verify the installed Play build handles /join/ and /connect/ with synthetic invitations, warm and cold launches, expired links and a signed-out user. Confirm unrelated URLs remain in the browser. A generated file alone cannot establish domain ownership.

## Notifications

- Register the existing package in the intended Firebase project. Supply its Android **client** file as a path in the EAS file variable `GOOGLE_SERVICES_JSON`. Keep the FCM v1 service account on the trusted sending side only. Confirm Expo's project and FCM sender are associated with that Firebase project. Rebuild after native config changes.
- Without that file, local reminders can still work. The device screen reports OS notification permission and build configuration only. On Android 13+ test grant, deny, revoke, channel blocking and return from Settings. Confirm private previews, language changes, alert taps, local dose and appointment reminders, sign-out and switching users. Test foreground, background and cold launch with synthetic accounts. Confirm server receipt handling separately.
- On a physical phone test interrupted microphone permission, missing speech service, a covered screen, foreground return and explicit restart. Live Coaching stays visual, with urgent haptic feedback where supported. Phone coaching requires hearing a separate device with consent. Keep private spoken cues disabled until a native mechanism guarantees no speaker fallback, including disconnects during playback. A headphone check alone is insufficient.

## Billing and acceptance

- Confirm existing family and organization access, paid SOS credits, emergency calling and support resources remain usable independently. Android new purchases and SDK restores stay unavailable. Validate subscription management separately.
- Before enabling billing, verify Play products, plans and RevenueCat mappings. Require a confirmed current identity, isolation across accounts and devices, and durable server correlation of each SOS purchase to its authorized family intent. Client attributes cannot authorize credit. Preserve outstanding settlements across account changes. Reconcile unknown outcomes before allowing another charge. Verify pending approval, decline, restart, account churn, duplicate or reordered events, refunds and consumption with controlled license testers.
- Compare the same version on iOS and Android using synthetic families and providers. Include sign-in and recovery, chat, privacy and consent, aftercare and reports, appointment/calendar handoff, file selection, subscription access, emergency resources and coaching in both languages. Track platform exceptions separately until verified.

## Automated checks

The CI job generates a fresh Android project in a disposable runner using the installed Expo template. It checks the generated source manifest and Gradle script. The Android export job uses source maps to verify the selected JavaScript adapters, then discards the workspace. No signing, upload or native build is performed by these two checks. The merged manifest after dependency processing still needs verification.

An optional `npm run android:compile` command is available only for a separately prepared offline Linux runner. Start with disposable synthetic inputs, an isolated HOME, dedicated caches, network denied by the runner and no credentials or device access. Gradle offline mode alone cannot isolate third-party plugins. Provide JAVA_HOME, GRADLE_HOME matching the generated wrapper version, GRADLE_USER_HOME and ANDROID_HOME, preinstalled Android platforms, build tools, NDK and CMake plus cached dependencies. Keep the generated app build directory absent. Run the same Expo prebuild step as CI, then the compile command. It checks the debug ARM64 task graph and requests Kotlin, Java and CMake targets only. A missing cache, changed task graph or missing tool must be resolved separately. No signing or store operations are requested.

See [Play preparation](play/README.md) for the offline catalog check, drafts and unresolved evidence.
