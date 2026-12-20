# かんたん作戦ボード

バスケットボールの作戦ボードアプリ。選手を指で動かして動きを記録し、
再生したり、MP4動画にしてLINEなどへ送ったりできます。

- パッケージ名: `jp.k3286.kantansakusenboard`
- 現在のバージョン: 1.0（versionCode 1）
- 構成: 単一Activity + WebView（既存3アプリと同じ方式）。外部ライブラリなし
- 動画書き出し: Android側で再描画し MediaCodec + MediaMuxer でMP4化
  （WebViewのCanvas録画はWebMしか作れないため）
- 広告: 初版ではなし

## できること

- ハーフコート／フルコート切替
- 味方5人・相手5人・ボールをドラッグ移動
- 記録（最大60秒）→ 再生
- 「動画で送る」でMP4動画を作成し、共有シートから送信
- 作戦の保存・一覧（名前付け、日付は yyyy/mm/dd）
- 初回案内、使い方、フィードバック

## ビルド

Gradleは使わず手動ビルド（`~/TOOLS.md` 参照）。

```sh
./build.sh
```

`kantan-sakusen-board-v1.apk`（デバッグ署名）と、Play提出用の
`kantan-sakusen-board-v1.aab`（upload鍵署名）ができます。
配布はPlayトラック（内部テスト等）経由が原則で、ファイルサーバーへは上げません。

## テスト

```sh
cd ~/workspace/.render-tools && node tactics-board/test_tactics_board.mjs
```

スマホ幅360pxとタブレット幅820pxの両方で確認します。
