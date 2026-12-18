#!/usr/bin/env bash
# Prépare JDK 17 + SDK Android DANS le workspace (persistant), pas dans $HOME (éphémère).
# Usage : bash tools/setup_toolchain.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TC="$ROOT/../.toolchain"          # /workspace/.toolchain
JDK_DIR="$TC/jdk17"; SDK_DIR="$TC/android-sdk"
mkdir -p "$TC"

if [ ! -x "$JDK_DIR/bin/java" ]; then
  echo "[1/4] JDK 17"
  curl -sL -o "$TC/jdk.tar.gz" "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse"
  tar xzf "$TC/jdk.tar.gz" -C "$TC"
  rm -rf "$JDK_DIR"; mv "$TC"/jdk-17* "$JDK_DIR"
fi

if [ ! -x "$SDK_DIR/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "[2/4] cmdline-tools"
  curl -sL -o "$TC/ct.zip" "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
  mkdir -p "$SDK_DIR/cmdline-tools"
  python3 -c "import zipfile,sys; zipfile.ZipFile('$TC/ct.zip').extractall('$SDK_DIR/cmdline-tools')"
  mv "$SDK_DIR/cmdline-tools/cmdline-tools" "$SDK_DIR/cmdline-tools/latest"
  chmod -R +x "$SDK_DIR/cmdline-tools/latest/bin"
fi

export JAVA_HOME="$JDK_DIR" PATH="$JDK_DIR/bin:$PATH"
if [ ! -d "$SDK_DIR/platforms/android-35" ] || [ ! -d "$SDK_DIR/build-tools/34.0.0" ]; then
  echo "[3/4] SDK packages"
  yes 2>/dev/null | "$SDK_DIR/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK_DIR" --licenses >/dev/null 2>&1 || true
  "$SDK_DIR/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK_DIR" "platform-tools" "platforms;android-35" "build-tools;34.0.0" >/dev/null
fi

echo "[4/4] local.properties"
echo "sdk.dir=$SDK_DIR" > "$ROOT/local.properties"
echo "JAVA_HOME=$JDK_DIR"
echo "sdk.dir=$SDK_DIR"
echo "TOOLCHAIN_OK"
