#!/usr/bin/env bash
# Regression check for a trusted local Bridge build, not a signature check.
set -euo pipefail
export LC_ALL=C
apk=${1:?Usage: bash android/check-apk.sh /path/to/bridge.apk}
tools=${BUILD_TOOLS:-"${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/35.0.0"}
root=$(dirname "$0")

# Check the permission summary independently of the manifest fixture.
permissions=$("$tools/aapt2" dump permissions "$apk")
expected=$(cat <<'EXPECTED'
package: org.fueltracker.bridge
uses-permission: name='android.permission.health.READ_WEIGHT'
uses-permission: name='android.permission.health.READ_STEPS'
uses-permission: name='android.permission.health.READ_SLEEP'
EXPECTED
)
if [[ "$permissions" != "$expected" ]]; then
    echo "Unexpected Bridge package or permissions:" >&2
    echo "$permissions" >&2
    exit 1
fi

# Ignore source line numbers only. Includes application flags, SDK levels,
# exported components, permission on the privacy alias and intent filters.
"$tools/aapt2" dump xmltree "$apk" --file AndroidManifest.xml |
    sed -E 's/ \(line=[0-9]+\)$//' |
    diff -u "$root/test/manifest.aapt2" -
echo "Bridge compiled manifest and permissions match the reviewed build."
