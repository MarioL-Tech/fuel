#!/usr/bin/env bash
# Optional, independent build. No downloads, signing or device operations.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:?Set ANDROID_HOME to an Android SDK with platform 35}
tools=${BUILD_TOOLS:-"$sdk/build-tools/35.0.0"}
platform="$sdk/platforms/android-35/android.jar"
out=$(mktemp -d)
mkdir "$out/classes" "$out/test" "$out/dex"
javac --release 11 -cp "$platform" -d "$out/test" src/Day.java src/SleepStages.java test/DayTest.java
java -ea -cp "$out/test" org.fueltracker.bridge.DayTest
javac --release 11 -cp "$platform" -d "$out/classes" src/*.java
"$tools/d8" --min-api 34 --lib "$platform" --output "$out/dex" "$out/classes/org/fueltracker/bridge/"*.class
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -o "$out/base.apk"
jar uf "$out/base.apk" -C "$out/dex" classes.dex
apk="$out/fuel-bridge-unsigned.apk"
"$tools/zipalign" 4 "$out/base.apk" "$apk"
"$tools/zipalign" -c 4 "$apk"
bash check-apk.sh "$apk"
"$tools/aapt2" dump badging "$apk"
echo "Unsigned build: $apk"
