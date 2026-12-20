# かんたん作戦ボード

バスケットボールの作戦ボードアプリ。選手を指で動かして動きを記録し、
再生したり、MP4動画にしてLINEなどへ送ったりできます。

- パッケージ名: `jp.k3286.kantansakusenboard`
- 現在のバージョン: 1.4（versionCode 5）
- 構成: 単一Activity + WebView（既存3アプリと同じ方式）。広告用に AdMob 依存AAR/JARを手動組み込み（`tools/prepare_ads.py` でマニフェスト統合）
- 動画書き出し: Android側で再描画し MediaCodec + MediaMuxer でMP4化
  （WebViewのCanvas録画はWebMしか作れないため）
- 広告: Google AdMob のバナー広告を「作戦一覧」と「設定」の画面の下部に表示（ボード画面には表示しません）。デバッグビルドではテスト広告ユニットを使用

## できること

- ハーフコート／フルコート切替
- 味方5人・相手5人・ボールをドラッグ移動
- 記録（最大60秒）→ 再生
- 「動画で送る」でMP4動画を作成し、共有シートから送信
- 作戦の保存・一覧（名前付け、日付は yyyy/mm/dd）
- 初回案内、使い方、フィードバック（設定の「フィードバックを送る」から、他アプリと共通のフィードバックフォームを開きます）
- 起動時の更新お知らせ（新しい版があるときだけ画面上部に表示）

## ビルド

Gradleは使わず手動ビルド（`~/TOOLS.md` 参照）。

```sh
./build.sh
```

`kantan-sakusen-board-v5.apk`（デバッグ署名）と、Play提出用の
`kantan-sakusen-board-v5.aab`（upload鍵署名）ができます。
配布はPlayトラック（内部テスト等）経由が原則で、ファイルサーバーへは上げません。

## テスト

```sh
cd ~/workspace/.render-tools && node tactics-board/test_tactics_board.mjs
node tactics-board/test_tactics_ads.mjs  # 広告配置テスト
node tactics-board/test_tactics_update.mjs  # 更新お知らせテスト
node tactics-board/test_tactics_feedback.mjs  # フィードバックリンク先テスト
```

スマホ幅360pxとタブレット幅820pxの両方で確認します。

## 更新のお知らせ（version.json）

他アプリと同じ方式です。アプリは起動時に
`https://k3286.github.io/kantan-sakusen-board/version.json`
（このリポジトリの `docs/version.json`、GitHub Pagesで公開）を取得し、
自分の versionCode より新しい版があれば知らせます。
取得はこの確認だけに使い、個人情報は送りません。

- `docs/version.json` は **Playで公開されてから** 上げます（先に上げない）。
  例：v1.4（versionCode 5）を内部テスト／本番に公開したら、
  `{"versionCode":5,"versionName":"1.4"}` に書き換えてpushします。
  （いまの `docs/version.json` は内部テスト公開中の v1.4 / versionCode 5 です）
- GitHub Pages はリポジトリの Settings → Pages で
  「Deploy from a branch / main / /docs」を選びます。
