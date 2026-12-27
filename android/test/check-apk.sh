#!/usr/bin/env bash
# Compile disposable manifest variants with the same SDK as the app.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
sdk=${ANDROID_HOME:?Set ANDROID_HOME}
tools=${BUILD_TOOLS:-"$sdk/build-tools/35.0.0"}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

check() {
    local expected=$1 edit=$2
    sed "$edit" AndroidManifest.xml > "$work/AndroidManifest.xml"
    "$tools/aapt2" link -I "$sdk/platforms/android-35/android.jar" \
        --manifest "$work/AndroidManifest.xml" -o "$work/test.apk"
    if bash check-apk.sh "$work/test.apk" >"$work/log" 2>&1; then
        [[ "$expected" == match ]] || { echo "Accepted: $edit" >&2; exit 1; }
    else
        # A broken tool invocation is not evidence that the policy worked.
        [[ "$expected" != match ]] && grep -Fq "$expected" "$work/log" ||
            { cat "$work/log" >&2; exit 1; }
    fi
}

check match '1i\ '
check INTERNET '/<application/i\    <uses-permission android:name="android.permission.INTERNET"/>'
check WRITE_SLEEP 's/READ_SLEEP/WRITE_SLEEP/'
check 'Unexpected Bridge package or permissions' '/READ_WEIGHT/d'
check allowBackup 's/allowBackup="false"/allowBackup="true"/'
check usesCleartextTraffic 's/usesCleartextTraffic="false"/usesCleartextTraffic="true"/'
check START_VIEW_PERMISSION_USAGE 's/android:permission="android.permission.START_VIEW_PERMISSION_USAGE"//'
check targetSdkVersion 's/targetSdkVersion="35"/targetSdkVersion="34"/'
echo 'Bridge manifest control passed and seven changed manifests were refused.'
