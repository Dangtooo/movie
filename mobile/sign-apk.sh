#!/usr/bin/env bash
set -euo pipefail
umask 077
store=$(mktemp -d)
trap 'rm -f "$store/cinevo.p12"; rmdir "$store"' EXIT
key="$store/cinevo.p12"
if [[ -z "${SIGNING_KEY:-}" && -z "${SIGNING_PASSWORD:-}" ]]; then
  echo '::warning::Temporary key. To update without uninstalling, configure both Android secrets and run from main.'
  export SIGNING_PASSWORD="$(openssl rand -hex 24)"
  keytool -genkeypair -keystore "$key" -storetype PKCS12 -alias cinevo \
    -storepass:env SIGNING_PASSWORD -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Cinevo Preview'
else
  : "${SIGNING_KEY:?Missing ANDROID_KEYSTORE_BASE64}" "${SIGNING_PASSWORD:?Missing ANDROID_KEYSTORE_PASSWORD}"
  printf '%s' "$SIGNING_KEY" | base64 --decode > "$key"
  unset SIGNING_KEY
fi
signer="$ANDROID_HOME/build-tools/35.0.0/apksigner"
"$signer" sign --ks "$key" --ks-key-alias cinevo --ks-pass env:SIGNING_PASSWORD \
  --out Cinevo.apk mobile/android/build/outputs/apk/release/*-unsigned.apk
unset SIGNING_PASSWORD
"$signer" verify --verbose Cinevo.apk
