#!/bin/bash
# かんたん作戦ボード 手動ビルド（Gradle使用不可のため。~/TOOLS.md 参照）
# 外部ライブラリなし：aapt2 compile/link → Kotlin → d8 → zipalign → apksigner
set -euo pipefail

export JAVA_HOME="$HOME/tools/jdk17"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="$HOME/android-sdk"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-36/android.jar"
APKBUILD="$HOME/tools/dl/apkbuild"
PROJ="$HOME/workspace/tactics-board-android"
SRC="$PROJ/app/src/main"
WORK="$PROJ/build-work"
VERSION_CODE=1
VERSION_NAME="1.0"
OUT_APK="$PROJ/kantan-sakusen-board-v${VERSION_CODE}.apk"

rm -rf "$WORK"
mkdir -p "$WORK/gen" "$WORK/dex" "$WORK/classes"

# 1. リソースコンパイル
"$BT/aapt2" compile --dir "$SRC/res" -o "$WORK/res.zip"

# 2. リンク（assets は -A。min/target/version を必ず付ける）
"$BT/aapt2" link \
  --manifest "$SRC/AndroidManifest.xml" \
  -I "$ANDROID_JAR" \
  -A "$SRC/assets" \
  --java "$WORK/gen" \
  --min-sdk-version 26 \
  --target-sdk-version 36 \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  -o "$WORK/base.apk" \
  "$WORK/res.zip"

# 3. R.java コンパイル
find "$WORK/gen" -name "*.java" -print0 | xargs -0 \
  "$JAVA_HOME/bin/javac" -encoding UTF-8 -cp "$ANDROID_JAR" -d "$WORK/classes"
(cd "$WORK/classes" && jar cf "$WORK/rclasses.jar" .)

# 4. Kotlin コンパイル（実物の stdlib/trove/annotations が必要。TOOLS.md 参照）
java -cp "$HOME/tools/gradle-8.9/lib/kotlin-compiler-embeddable-1.9.23.jar:$APKBUILD/kotlin-stdlib-real.jar:$APKBUILD/trove4j.jar:$APKBUILD/maven/annotations-13.0.jar" \
  org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -cp "$ANDROID_JAR:$APKBUILD/kotlin-stdlib-real.jar:$WORK/rclasses.jar" \
  -d "$WORK/ktclasses.jar" \
  "$SRC/java/jp/k3286/kantansakusenboard/MainActivity.kt" \
  "$SRC/java/jp/k3286/kantansakusenboard/VideoExporter.kt" \
  "$SRC/java/jp/k3286/kantansakusenboard/ShareFileProvider.kt"

# 5. d8（--min-api 26 必須）
"$BT/d8" --min-api 26 --lib "$ANDROID_JAR" --output "$WORK/dex" \
  "$WORK/ktclasses.jar" "$WORK/rclasses.jar" "$APKBUILD/kotlin-stdlib-real.jar"

# 6. パッケージング：aapt2 の base.apk をコピーし、dex をルートに追加
#    （展開して zip -r し直すと resources.arsc が圧縮されてインストール不可）
cp "$WORK/base.apk" "$WORK/pkg.apk"
(cd "$WORK/dex" && zip -q "$WORK/pkg.apk" classes*.dex)

# 7. zipalign + 署名（デバッグ署名）
rm -f "$WORK/aligned.apk"
"$BT/zipalign" -f -p 4 "$WORK/pkg.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign \
  --ks "$APKBUILD/debug.keystore" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$OUT_APK" "$WORK/aligned.apk"

echo "BUILT: $OUT_APK"
"$BT/aapt2" dump badging "$OUT_APK" | head -n 5
unzip -l "$OUT_APK"
unzip -lv "$OUT_APK" | grep -E "resources.arsc|classes.*dex"
"$BT/zipalign" -c -v 4 "$OUT_APK" | tail -n 2
"$BT/apksigner" verify --verbose "$OUT_APK" | head -n 5
