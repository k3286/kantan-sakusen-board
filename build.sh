#!/bin/bash
# かんたん作戦ボード 手動ビルド（Gradle使用不可のため。~/TOOLS.md 参照）
# 外部ライブラリなし：aapt2 compile/link → Kotlin → d8 → APK（デバッグ署名）
#                                      ＋ AAB（proto-format → bundletool → upload署名、Play内部テスト用）
set -euo pipefail

export JAVA_HOME="$HOME/tools/jdk17"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="$HOME/android-sdk"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-36/android.jar"
APKBUILD="$HOME/tools/dl/apkbuild"
BUNDLETOOL="$HOME/tools/dl/bundletool-all-1.17.2.jar"
PROJ="$HOME/workspace/tactics-board-android"
SRC="$PROJ/app/src/main"
WORK="$PROJ/build-work"
VERSION_CODE=1
VERSION_NAME="1.0"
OUT_APK="$PROJ/kantan-sakusen-board-v${VERSION_CODE}.apk"
OUT_AAB="$PROJ/kantan-sakusen-board-v${VERSION_CODE}.aab"
KT_SOURCES=(
  "$SRC/java/jp/k3286/kantansakusenboard/MainActivity.kt"
  "$SRC/java/jp/k3286/kantansakusenboard/VideoExporter.kt"
  "$SRC/java/jp/k3286/kantansakusenboard/ShareFileProvider.kt"
)

# aapt2 link 共通引数（assets は -A。min/target/version を必ず付ける）
LINK_ARGS=(
  --manifest "$SRC/AndroidManifest.xml"
  -I "$ANDROID_JAR"
  -A "$SRC/assets"
  --min-sdk-version 26
  --target-sdk-version 36
  --version-code "$VERSION_CODE"
  --version-name "$VERSION_NAME"
)

rm -rf "$WORK"
mkdir -p "$WORK/gen" "$WORK/dex" "$WORK/classes"

# 1. リソースコンパイル
"$BT/aapt2" compile --dir "$SRC/res" -o "$WORK/res.zip"

# 2. リンク（APK用）
"$BT/aapt2" link "${LINK_ARGS[@]}" --java "$WORK/gen" -o "$WORK/base.apk" "$WORK/res.zip"

# 3. R.java コンパイル
find "$WORK/gen" -name "*.java" -print0 | xargs -0 \
  "$JAVA_HOME/bin/javac" -encoding UTF-8 -cp "$ANDROID_JAR" -d "$WORK/classes"
(cd "$WORK/classes" && jar cf "$WORK/rclasses.jar" .)

# 4. Kotlin コンパイル（実物の stdlib/trove/annotations が必要。TOOLS.md 参照）
java -cp "$HOME/tools/gradle-8.9/lib/kotlin-compiler-embeddable-1.9.23.jar:$APKBUILD/kotlin-stdlib-real.jar:$APKBUILD/trove4j.jar:$APKBUILD/maven/annotations-13.0.jar" \
  org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -cp "$ANDROID_JAR:$APKBUILD/kotlin-stdlib-real.jar:$WORK/rclasses.jar" \
  -d "$WORK/ktclasses.jar" "${KT_SOURCES[@]}"

# 5. d8（--min-api 26 必須）
"$BT/d8" --min-api 26 --lib "$ANDROID_JAR" --output "$WORK/dex" \
  "$WORK/ktclasses.jar" "$WORK/rclasses.jar" "$APKBUILD/kotlin-stdlib-real.jar"

# 6. APKパッケージング：aapt2 の base.apk をコピーし、dex をルートに追加
#    （展開して zip -r し直すと resources.arsc が圧縮されてインストール不可）
cp "$WORK/base.apk" "$WORK/pkg.apk"
(cd "$WORK/dex" && zip -q "$WORK/pkg.apk" classes*.dex)

# 7. zipalign + デバッグ署名
rm -f "$WORK/aligned.apk"
"$BT/zipalign" -f -p 4 "$WORK/pkg.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign \
  --ks "$APKBUILD/debug.keystore" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$OUT_APK" "$WORK/aligned.apk"

# 8. AAB組み立て（既存3アプリと同じ方式：proto-format link → module → bundletool）
#    proto zip には assets/ が正しく入っているので追加コピーはしない（TOOLS.md v62教訓）
"$BT/aapt2" link --proto-format "${LINK_ARGS[@]}" -o "$WORK/proto.zip" "$WORK/res.zip"
rm -rf "$WORK/module"
mkdir -p "$WORK/module/manifest" "$WORK/module/dex"
(cd "$WORK/module" && unzip -q "$WORK/proto.zip" && mv AndroidManifest.xml manifest/)
cp "$WORK"/dex/classes*.dex "$WORK/module/dex/"
rm -f "$WORK/base_module.zip" "$WORK/unsigned.aab"
(cd "$WORK/module" && zip -q -r "$WORK/base_module.zip" .)
java -jar "$BUNDLETOOL" build-bundle \
  --modules="$WORK/base_module.zip" --output="$WORK/unsigned.aab" --overwrite
# upload鍵で署名（パスワードはファイルから読む。画面に出さない）
PW=$(cat "$APKBUILD/upload_keystore_password.txt")
rm -f "$OUT_AAB"
jarsigner -keystore "$APKBUILD/upload-keystore.jks" -storepass "$PW" \
  -signedjar "$OUT_AAB" "$WORK/unsigned.aab" upload >/dev/null
unset PW

# 9. 検証
echo "BUILT APK: $OUT_APK"
echo "BUILT AAB: $OUT_AAB"
"$BT/aapt2" dump badging "$OUT_APK" > "$WORK/badging.txt"; head -n 5 "$WORK/badging.txt"
unzip -l "$OUT_APK"
unzip -lv "$OUT_APK" | grep -E "resources.arsc|classes.*dex"
"$BT/zipalign" -c -v 4 "$OUT_APK" > "$WORK/zipalign.txt"; tail -n 2 "$WORK/zipalign.txt"
"$BT/apksigner" verify --verbose "$OUT_APK" > "$WORK/apksigner.txt"; head -n 5 "$WORK/apksigner.txt"
echo "--- AAB entries ---"
unzip -l "$OUT_AAB"
jarsigner -verify "$OUT_AAB"
java -jar "$BUNDLETOOL" dump manifest --bundle="$OUT_AAB" > "$WORK/aab-manifest.xml"
grep -E "package=|versionCode|versionName|minSdkVersion|targetSdkVersion" "$WORK/aab-manifest.xml" | head -n 10 || true
