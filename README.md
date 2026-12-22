# かんたん作戦ボード

バスケットボールの作戦ボードアプリ。選手を指で動かして動きを記録し、
再生したり、MP4動画にしてLINEなどへ送ったりできます。

- パッケージ名: `jp.k3286.kantansakusenboard`
- 現在のバージョン: 1.15（versionCode 16）
- アイコン: 余白を取りコート全体が見える木目フルコート＋中央の再生ボタン（案16。人・破線・ボールなし。
  `tools/make_icon.py` で原画から全サイズを生成）
- 構成: 単一Activity + WebView（既存3アプリと同じ方式）。広告用に AdMob 依存AAR/JAR、メンバー表OCR用に ML Kit（日本語・モデル同梱版）依存AAR/JAR＋モデル＋ネイティブライブラリを手動組み込み（`tools/prepare_ads.py` でマニフェスト統合）
- 動画書き出し: Android側で再描画し MediaCodec + MediaMuxer でMP4化
  （WebViewのCanvas録画はWebMしか作れないため）
- 広告: Google AdMob のバナー広告を「作戦一覧」と「設定」の画面の下部に表示（ボード画面には表示しません）。デバッグビルドではテスト広告ユニットを使用

## できること

- ハーフコート（縦向き・上がゴール）／フルコート切替。コートは実寸比
  （FIBA 28m×15m）で、木目・白線・ゴールは小さい円と線の記号・
  破線のフリースローアークなど、アイコンと同じ描き方
- 味方5人（青）・相手5人（赤）・ボールをドラッグ移動。選手は丸ではなく、
  タンクトップ型ユニフォームの形（深いU字の首元、脇の白ライン、
  脇から裾までまっすぐ）で、背番号は中央に大きく、名前は下に表示
  （ボード・保存した作戦・動画すべて同じ見た目。名前ラベルは小さめ）。
  「メンバーを手入力」の「選手名を表示する」
  で名前ラベルだけを出す／隠す切替ができ（既定は表示、端末内に保存）、
  ボード・再生・動画に反映されます（背番号と名前データはそのまま残ります）
- 「メンバーを手入力」で味方（青）5人・相手（赤）5人の名前・背番号を
  一覧でまとめて入力・編集（空欄可、「全部消す」あり）。各選手の
  「表示／非表示」で人数を減らせ、非表示の選手はコート下の余白へ出る
  （余白とコートの間はドラッグでも出し入れ可）
- 選手をタップして名前・背番号を編集し、コート上に表示
  （保存した作戦と動画にも入ります。旧版の作戦は座標を変換して開けます）
- 「メンバー表を取り込む」: 紙のメンバー表を撮影／写真選択し、読み取る
  範囲を選んでから ML Kit（日本語・端末内で完結）で名前・背番号を
  読み取り、確認画面で直してから味方（青）／相手（赤）へ登録
  （スコアシートアプリと同じ仕様。読み取れた分だけ取り込み、
  読めなかった行は参考表示）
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
- 設定の「アプリ情報」はスコアシートアプリと同じ表形式で、バージョンを表示します。
- 初回案内（選手とボールが自動で動く動画風アニメーションで、動かす→記録→再生→動画で送るまでを見せます。操作不要、スキップ・もう一度見る可、設定から再表示可）、使い方、フィードバック（設定の「フィードバックを送る」から、他アプリと共通のフィードバックフォームを開きます）
- 起動時の更新お知らせ（新しい版があるときだけ画面上部に表示）

## ビルド

Gradleは使わず手動ビルド（`~/TOOLS.md` 参照）。

```sh
./build.sh
```

`kantan-sakusen-board-v16.apk`（デバッグ署名）と、Play提出用の
`kantan-sakusen-board-v16.aab`（upload鍵署名）ができます。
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
node tactics-board/test_tactics_guide.mjs  # 初回案内ガイドテスト
node tactics-board/test_tactics_icon.mjs  # アイコン一式テスト
node tactics-board/test_tactics_ball_follow.mjs  # ボール追従テスト
node tactics-board/test_tactics_bench_visibility.mjs  # ベンチ・表示/非表示・2回タップテスト
node tactics-board/test_tactics_version_table.mjs  # バージョン表示（表形式）テスト
```

スマホ幅360pxとタブレット幅820pxの両方で確認します。

## 更新のお知らせ（version.json）

他アプリと同じ方式です。アプリは起動時に
`https://k3286.github.io/kantan-sakusen-board/version.json`
（このリポジトリの `docs/version.json`、GitHub Pagesで公開）を取得し、
自分の versionCode より新しい版があれば知らせます。
取得はこの確認だけに使い、個人情報は送りません。

- `docs/version.json` は **Playで公開されてから** 上げます（先に上げない）。
  現在は v1.14（versionCode 15）内部テスト公開後の
  `{"versionCode":15,"versionName":"1.14"}` です（内部公開に合わせて更新）。
- GitHub Pages はリポジトリの Settings → Pages で
  「Deploy from a branch / main / /docs」を選びます。
