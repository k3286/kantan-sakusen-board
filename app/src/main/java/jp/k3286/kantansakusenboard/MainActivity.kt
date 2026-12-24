package jp.k3286.kantansakusenboard

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.util.Base64
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import org.json.JSONObject
import java.io.File

/**
 * かんたん作戦ボード
 *
 * 単一 Activity + WebView の構成です（既存3アプリと同じ方式）。
 * ボード本体は assets/app/ 以下の HTML/CSS/JS で実装し、
 * WebView ではできないことだけをブリッジで Android 側へ委ねます：
 * 動画書き出し（VideoBridge：MediaCodec で MP4 化して共有シートを開く）、
 * 外部リンク（LinkBridge）、更新案内（UpdateBridge：Playページを開く）、
 * メンバー表OCR（OcrBridge：ML Kit日本語・端末内で名前と背番号を読み取る）、
 * 背景写真（BgBridge：写真を選んで縮小しJSへ返す。写真は端末の外へ出ない）。
 * 更新確認は JS 側が GitHub Pages の version.json を取得して行います
 * （他アプリと同じ方式）。
 * 作戦データは WebView の localStorage に保存されます。
 * バナー広告（AdMob）は「作戦一覧」と「設定」の下部にだけ出し、
 * ボード画面には出しません（表示可否は JS 側が通知）。
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var bannerAd: BannerAd? = null
    private var ocrBridge: OcrBridge? = null
    private var bgBridge: BgBridge? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        // targetSdk 35 以降のエッジツーエッジ対策：システムバーと
        // キーボード（IME）のインセットをルートビューのパディングにする。
        val rootView = webView.parent as? View
        if (rootView != null) {
            rootView.setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(
                    android.view.WindowInsets.Type.systemBars()
                )
                val ime = insets.getInsets(android.view.WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
                insets
            }
            rootView.requestApplyInsets()
        }
        webView.webViewClient = WebViewClient()
        // JavaScript の confirm()/alert() を Android のダイアログで表示する。
        webView.webChromeClient = object : WebChromeClient() {
            override fun onJsConfirm(
                view: WebView?, url: String?, message: String?, result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setNegativeButton("キャンセル") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onJsAlert(
                view: WebView?, url: String?, message: String?, result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.confirm() }
                    .show()
                return true
            }
        }
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // localStorage による作戦の保存
            builtInZoomControls = true
            displayZoomControls = false
            loadWithOverviewMode = true
            useWideViewPort = true
        }
        webView.addJavascriptInterface(VideoBridge(this, webView), "AndroidVideo")
        webView.addJavascriptInterface(LinkBridge(this), "AndroidLink")
        webView.addJavascriptInterface(UpdateBridge(this), "AndroidUpdate")
        val ocr = OcrBridge(this, webView)
        ocrBridge = ocr
        webView.addJavascriptInterface(ocr, "AndroidOcr")
        val bg = BgBridge(this, webView)
        bgBridge = bg
        webView.addJavascriptInterface(bg, "AndroidBg")
        // バナー広告（表示切り替えは JS の AndroidAd ブリッジ経由）
        val ad = BannerAd(this, findViewById<FrameLayout>(R.id.adContainer), BANNER_UNIT_ID)
        bannerAd = ad
        webView.addJavascriptInterface(ad.bridge(), "AndroidAd")
        webView.loadUrl("file:///android_asset/app/index.html")
    }

    override fun onPause() {
        bannerAd?.pause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        bannerAd?.resume()
    }

    override fun onDestroy() {
        bannerAd?.destroy()
        bannerAd = null
        super.onDestroy()
    }

    companion object {
        // AdMob バナー広告ユニット
        private const val BANNER_UNIT_ID = "ca-app-pub-9693378212132122/5032158066"
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == OcrBridge.REQUEST_OCR_CAPTURE) {
            ocrBridge?.handleCaptureResult(resultCode)
        }
        if (requestCode == OcrBridge.REQUEST_OCR_PICK) {
            ocrBridge?.handlePickResult(resultCode, data)
        }
        if (requestCode == BgBridge.REQUEST_PICK_BG) {
            bgBridge?.handlePickResult(resultCode, data)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    /**
     * JavaScript 側の window.AndroidVideo.exportVideo(json, name) から呼ばれ、
     * 記録した動き（フレーム列）を MP4 動画に書き出して共有シートを開くブリッジ。
     * 結果は window.onVideoResult(ok, message) で JS へ返す。
     */
    class VideoBridge(
        private val activity: MainActivity,
        private val webView: WebView
    ) {
        @Volatile private var cancelled = false
        @Volatile private var exporting = false

        @JavascriptInterface
        fun cancelExport() {
            cancelled = true
        }

        @JavascriptInterface
        fun exportVideo(json: String, name: String) {
            if (exporting) return
            exporting = true
            cancelled = false
            Thread {
                var error: String? = null
                var outFile: File? = null
                try {
                    val dir = File(activity.cacheDir, "share")
                    if (!dir.exists()) dir.mkdirs()
                    // 前回の動画を残さない（同名上書きで共有先が古い内容を読む事故防止）
                    dir.listFiles()?.forEach { if (it.name.endsWith(".mp4")) it.delete() }
                    val safeName = name.replace(Regex("[/\\\\:*?\"<>|#%]"), "_")
                        .trim().take(40).ifBlank { "作戦" }
                    outFile = File(dir, "$safeName.mp4")
                    VideoExporter.export(
                        json, outFile,
                        onProgress = { percent -> notifyProgress(percent) },
                        isCancelled = { cancelled }
                    )
                    if (!outFile.exists() || outFile.length() == 0L) {
                        error = "動画ファイルが空でした"
                    }
                } catch (e: InterruptedException) {
                    error = e.message ?: "作成をやめました"
                    outFile?.delete()
                } catch (e: Exception) {
                    error = e.message ?: "不明なエラー"
                }
                val file = outFile
                activity.runOnUiThread {
                    exporting = false
                    if (error == null && file != null) {
                        val shareError = shareVideo(file)
                        if (shareError == null) {
                            notifyResult(true, "")
                        } else {
                            notifyResult(false, shareError)
                        }
                    } else {
                        notifyResult(false, error ?: "動画ファイルが空でした")
                    }
                }
            }.start()
        }

        /** 共有シートを開く。失敗したら理由を返す（無言で終わらせない）。 */
        private fun shareVideo(file: File): String? {
            if (!file.exists() || file.length() == 0L) {
                return "動画ファイルがありませんでした"
            }
            return try {
                val uri = Uri.parse(
                    "content://${activity.packageName}.fileprovider/share/" +
                        Uri.encode(file.name)
                )
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "video/mp4"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    // 一部の共有先（LINE等）は ClipData 経由でしか
                    // 読み取り権限を受け取れず、無言で何も起きない。
                    // スコアシートアプリで得た教訓を横展開する。
                    clipData = android.content.ClipData.newUri(
                        activity.contentResolver, file.name, uri
                    )
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                activity.startActivity(Intent.createChooser(intent, "動画で送る"))
                null
            } catch (e: Exception) {
                "共有できるアプリが見つかりませんでした"
            }
        }

        private fun notifyProgress(percent: Int) {
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.onVideoProgress && window.onVideoProgress($percent)", null
                )
            }
        }

        private fun notifyResult(ok: Boolean, message: String) {
            val js = "window.onVideoResult && window.onVideoResult(" +
                ok + "," + JSONObject.quote(message) + ")"
            webView.evaluateJavascript(js, null)
        }
    }

    /**
     * JavaScript 側の window.AndroidLink.open(url) から呼ばれ、
     * 外部リンクを標準のアプリ/ブラウザで開くブリッジ。
     */
    class LinkBridge(private val activity: MainActivity) {
        @JavascriptInterface
        fun open(url: String) {
            activity.openExternal(url, showError = true)
        }
    }

    /**
     * JavaScript 側の window.AndroidUpdate.openStorePage() から呼ばれ、
     * 更新のお知らせバナーの「Playで更新」で Play ストアのページを開くブリッジ。
     */
    class UpdateBridge(private val activity: MainActivity) {
        @JavascriptInterface
        fun openStorePage() {
            activity.openExternal(
                "https://play.google.com/store/apps/details?id=" + activity.packageName,
                showError = false
            )
        }
    }

    /**
     * JavaScript 側の window.AndroidBg.pickImage() から呼ばれ、写真を1枚選ばせて、
     * 背景用に縮小した JPEG を data URL として window.__bgPicked へ返します
     * （スコアシートアプリと同じ方式）。選んだ写真は端末の外へ出ません。
     */
    class BgBridge(
        private val context: Context,
        private val webView: WebView
    ) {
        companion object {
            const val REQUEST_PICK_BG = 1006 // OCR（1003/1004）と衝突しない値
        }

        @JavascriptInterface
        fun pickImage() {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "image/*"
                }
                try {
                    activity.startActivityForResult(intent, REQUEST_PICK_BG)
                } catch (e: Exception) {
                    notifyPicked("")
                }
            }
        }

        fun handlePickResult(resultCode: Int, data: Intent?) {
            val uri = data?.data
            if (resultCode != Activity.RESULT_OK || uri == null) {
                notifyPicked("") // キャンセルも知らせる（JS側の処理中表示を終わらせる）
                return
            }
            Thread {
                var dataUrl: String? = null
                try {
                    val bitmap = decodeImageDownscaled(context, uri, 1280)
                    if (bitmap != null) {
                        try {
                            val baos = java.io.ByteArrayOutputStream()
                            bitmap.compress(Bitmap.CompressFormat.JPEG, 82, baos)
                            dataUrl = "data:image/jpeg;base64," +
                                Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                        } finally {
                            bitmap.recycle() // 使い終わったらすぐ解放する
                        }
                    }
                } catch (e: Exception) {
                    dataUrl = null
                }
                notifyPicked(dataUrl ?: "")
            }.start()
        }

        private fun notifyPicked(dataUrl: String) {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.__bgPicked && window.__bgPicked(" +
                        JSONObject.quote(dataUrl) + ")", null
                )
            }
        }
    }

    private fun openExternal(url: String, showError: Boolean) {
        runOnUiThread {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            } catch (e: Exception) {
                if (showError) {
                    Toast.makeText(this, "リンクを開けませんでした", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }
}
