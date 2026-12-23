# かんたん作戦ボード

<p align="center"><img src="docs/images/icon.png" width="128" alt="かんたん作戦ボードのアイコン"></p>

バスケットボールの作戦ボードアプリです。選手とボールを指で動かして動きを記録し、
その場で再生して確認したり、MP4動画にしてLINEなどへ送ったりできます。
紙の作戦ボードでは伝えにくい「誰が・どこへ・どの順番で動くか」を、
動きそのもので見せられます。

- Google Play: https://play.google.com/store/apps/details?id=jp.k3286.kantansakusenboard
- 使い方: https://k3286.github.io/kantan-sakusen-board/help.html
- プライバシーポリシー: https://k3286.github.io/kantan-sakusen-board/privacy-policy.html

## 画面

| ハーフコート | フルコート | メンバー入力 |
|---|---|---|
| <img src="docs/images/screenshot-half.png" width="240" alt="ハーフコート画面"> | <img src="docs/images/screenshot-full.png" width="240" alt="フルコート画面"> | <img src="docs/images/screenshot-member.png" width="240" alt="メンバー入力画面"> |
| 縦向き・上がゴール。選手とボールをドラッグして動かします | 左右にゴール。上下を少し広げ、選手も少し大きく表示します | 名前・背番号・表示／非表示をまとめて設定。人数に上限はありません |

| メンバーを増やした画面 | 設定（テーマ・背景） |
|---|---|
| <img src="docs/images/screenshot-member-many.png" width="240" alt="人数を増やしたメンバー入力の画面"> | <img src="docs/images/screenshot-settings.png" width="240" alt="設定画面"> |
| 人数に上限はなく、表示する選手を選べます | テーマカラー（画面の外枠の柄）や背景（枠の中の色・写真）を、両方同時に選べます |

## 基本の流れ

1. **選手を動かす** — 味方（青）・相手（赤）・ボールをドラッグで移動
2. **記録する** — 「記録」を押して動かし、もう一度押して止める（最大60秒）
3. **再生で確認する** — 「再生」で記録した動きを確認
4. **動画で送る** — 「動画で送る」でMP4動画になり、LINEなどへ送信
5. **作戦を保存する** — 名前を付けて保存し、「作戦一覧」からいつでも開く

- パッケージ名: `jp.k3286.kantansakusenboard`
- 現在のバージョン: 1.20（versionCode 21、内部テスト用。本番公開中は 1.18 / versionCode 19、1.19 / versionCode 20 は審査中）
- アイコン: 余白を取りコート全体が見える木目フルコート＋中央の再生ボタン＋右下に質感のあるボール（案A。人・破線なし。
  `tools/make_icon.py` で原画から全サイズを生成）
- 構成: 単一Activity + WebView（既存3アプリと同じ方式）。広告用に AdMob 依存AAR/JAR、メンバー表OCR用に ML Kit（日本語・モデル同梱版）依存AAR/JAR＋モデル＋ネイティブライブラリを手動組み込み（`tools/prepare_ads.py` でマニフェスト統合）
- 動画書き出し: Android側で再描画し MediaCodec + MediaMuxer でMP4化
  （WebViewのCanvas録画はWebMしか作れないため）。
  20fps・1.2Mbps・ハーフ640px/フル854px幅で、60秒でも約9MB。
  作成中は進捗％表示＋タップで中止。共有は ClipData 経由で
  読み取り権限を渡す（LINE等で無言失敗しないため）
- 広告: Google AdMob のバナー広告を「作戦一覧」と「設定」の画面の下部に表示（ボード画面には表示しません）。デバッグビルドではテスト広告ユニットを使用

## できること

- ハーフコート（縦向き・上がゴール）／フルコート切替。コート座標は実寸比
  （FIBA 28m×15m）で、木目・白線・ゴールは小さい円と線の記号・
  破線のフリースローアークなど、アイコンと同じ描き方。フルコートは
  横長で小さく見えるため、表示（ボード・動画）だけ上下を1.25倍に広げます
  （座標・保存形式は変えません）。フルコートのときだけ選手を
  ハーフコートより15%大きく表示します（動画でも同じ。ハーフコートは従来どおり）。
  初期背番号は
  味方・相手とも4からです
- 味方（青）・相手（赤）・ボールをドラッグ移動。メンバー人数に上限はなく、
  初期状態では各チーム5人を表示します（6人目以降はコート下の余白）。
  選手は丸ではなく、
  タンクトップ型ユニフォームの形（深いU字の首元、脇の白ライン、
  脇から裾までまっすぐ）で、背番号は中央に大きく、名前は下に表示
  （ボード・保存した作戦・動画すべて同じ見た目。名前ラベルは小さめ）。
  「メンバーを手入力」の「選手名を表示する」
  で名前ラベルだけを出す／隠す切替ができ（既定は表示、端末内に保存）、
  ボード・再生・動画に反映されます（背番号と名前データはそのまま残ります）
- 「メンバーを手入力」で味方（青）・相手（赤）の名前・背番号を
  一覧でまとめて入力・編集（空欄可、「全部消す」あり）。人数に上限はなく、
  「＋メンバーを足す」で追加、×で削除できます。追加した人はまず非表示で、
  各選手の「表示／非表示」でコートに出す選手を選べます。非表示の選手は
  コート下の余白へ格子状に出て、人数が多いときは少し小さく表示します
  （余白とコートの間はドラッグでも出し入れ可）
- 選手をタップして名前・背番号を編集し、コート上に表示
  （保存した作戦と動画にも入ります。旧版の作戦は座標を変換して開けます）
- 「メンバー表を取り込む」: 紙のメンバー表を撮影／写真選択し、読み取る
  範囲を選んでから ML Kit（日本語・端末内で完結）で名前・背番号を
  読み取り、確認画面で直してから味方（青）／相手（赤）へ登録
  （スコアシートアプリと同じ仕様。範囲選択はピンチで相対的に拡大でき、
  拡大中は枠の外側ドラッグでパン、外側ダブルタップでリセット／拡大、
  ＋／−ボタン、四隅と辺のつまみも同じ操作感。読み取れた分だけ取り込み、
  読めなかった行は参考表示。人数に上限はなく、登録後は最初の5人を表示し、
  残りはコート下の余白へ入れます）
- 画面全体の見た目を統一（色・余白・ボタンの高さ・タブ／切替の形を
  共通デザインにそろえ、メンバー手入力はチームごとのカード＋列見出しで整列）
- ボールの近くにいる選手を動かすとボールも一緒についてくる（ボールを直接
  ドラッグすればボールだけ移動。ボールを持っている選手を2回タップして
  そのままドラッグしても、選手は動かさずボールだけ移動）。
  記録・再生・動画でも同じ動き
- コートの線は公式コートの実寸比（3ポイントはリング中心から6.75m、
  コーナー直線はサイドラインから0.9m、ノーチャージセミサークル1.25m）。
  フルコートのゴールは左右、コート下に余白
- 記録（最大60秒）→ 再生
- 「動画で送る」でMP4動画を作成し、共有シートから送信
- 作戦の保存・一覧（名前付け、日付は yyyy/mm/dd）
- 設定は、テーマカラー（画面全体の外枠の柄つき8種類：
  麻の葉・市松・七宝・亀甲・ストライプ・ドット・アーガイル・シェブロン）、
  背景（外枠の内側の色・写真＋黒かぶせ。写真は AndroidBg ブリッジで選び端末内保存）。
  テーマと背景は両方同時に効き、同時に保存されます。外枠の分は余白を詰めて
  吸収するので、コートの表示サイズは従来と同じです。
  アプリ情報（バージョン表・使い方（ヘルプ）外ページリンク・プライバシーポリシー・
  フィードバック・更新を確認する）の順です。使い方は GitHub Pages の
  `docs/help.html`（https://k3286.github.io/kantan-sakusen-board/help.html）です
- 使い方、フィードバック（設定の「フィードバックを送る」から、他アプリと共通のフィードバックフォームを開きます）
- 起動時の更新お知らせ（新しい版があるときだけ画面上部に表示）

## ビルド

Gradleは使わず手動ビルド（`~/TOOLS.md` 参照）。

```sh
./build.sh
```

`kantan-sakusen-board-v20.apk`（デバッグ署名）と、Play提出用の
`kantan-sakusen-board-v20.aab`（upload鍵署名）ができます。
配布はPlayトラック（内部テスト等）経由が原則で、ファイルサーバーへは上げません。

## テスト

```sh
cd ~/workspace/.render-tools && node tactics-board/test_tactics_board.mjs
node tactics-board/test_tactics_ads.mjs  # 広告配置テスト
node tactics-board/test_tactics_update.mjs  # 更新お知らせテスト
node tactics-board/test_tactics_feedback.mjs  # フィードバックリンク先テスト
node tactics-board/test_tactics_court_roster.mjs  # 縦向き・選手名・OCR取り込みテスト
node tactics-board/test_tactics_member_input.mjs  # メンバー手入力テスト
node tactics-board/test_tactics_ui.mjs  # UI統一（整列・余白・ボタン）テスト
node tactics-board/test_tactics_uniform.mjs  # ユニフォーム型選手表示テスト
node tactics-board/test_tactics_show_name.mjs  # 選手名表示切替テスト
node tactics-board/test_tactics_no_guide_v118.mjs  # 初回案内なし（v1.18）テスト
node tactics-board/test_tactics_icon.mjs  # アイコン一式テスト
node tactics-board/test_tactics_ball_follow.mjs  # ボール追従テスト
node tactics-board/test_tactics_bench_visibility.mjs  # ベンチ・表示/非表示・2回タップテスト
node tactics-board/test_tactics_version_table.mjs  # バージョン表示（表形式）テスト
node tactics-board/test_tactics_full_court_bigger.mjs  # フルコート拡大・初期背番号4からテスト
node tactics-board/test_tactics_unlimited_members.mjs  # メンバー人数上限なし・初期表示5人テスト
node tactics-board/test_tactics_player_bigger15.mjs  # フルコート時だけ選手15%拡大テスト
node tactics-board/test_tactics_frame_bg_v119.mjs  # 外枠テーマ＋枠の中背景（同時適用・移行・コート実寸）テスト
```

スマホ幅360pxとタブレット幅820pxの両方で確認します。

## 更新のお知らせ（version.json）

他アプリと同じ方式です。アプリは起動時に
`https://k3286.github.io/kantan-sakusen-board/version.json`
（このリポジトリの `docs/version.json`、GitHub Pagesで公開）を取得し、
自分の versionCode より新しい版があれば知らせます。
取得はこの確認だけに使い、個人情報は送りません。

- `docs/version.json` は **Playで公開されてから** 上げます（先に上げない）。
  現在は v1.18（versionCode 19、初回案内削除）本番公開
  （2026-12-23 08:34 JST）後の
  `{"versionCode":19,"versionName":"1.18"}` です。
  v1.19（versionCode 20、外枠テーマ＋枠の中背景＋新アイコン案A）は
  2026-12-23 08:41 JSTに審査提出済みで、本番公開後に
  `{"versionCode":20,"versionName":"1.19"}` へ上げて読み戻し確認します。
- GitHub Pages はリポジトリの Settings → Pages で
  「Deploy from a branch / main / /docs」を選びます。
