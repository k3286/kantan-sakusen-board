package jp.k3286.kantansakusenboard

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.google.mlkit.common.MlKitException
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * メンバー表OCRブリッジ（スコアシートアプリの OcrBridge と同じ仕様）。
 *
 * JS 側の window.AndroidOcr.capture() / pick() から呼ばれ、メンバー表（紙）を
 * 撮影または写真から選んで、ML Kit の日本語テキスト認識（モデル同梱版）で
 * 読み取り、行ごとのテキストと bounding box を
 * window.onOcrResult(json) / window.onOcrError(code) で返す。
 * 認識は端末内で完結し、画像やテキストを外部へ送信しない。
 *
 * 流れは2段階:
 * 1. 撮影／選択が終わると画像を縮小して読み込み、プレビューを
 *    window.onOcrImageReady(json) で JS へ渡す（範囲選択画面用）。
 * 2. JS から recognizeFull() / recognizeRegion(...) が呼ばれたら認識する。
 *    キャンセル時は cancelImage() で保持中の画像を破棄する。
 *
 * 撮影は MediaStore の空エントリ Uri を EXTRA_OUTPUT に渡す方式で、
 * FileProvider も CAMERA 権限も不要（カメラアプリへ委譲）。
 */
class OcrBridge(
    private val activity: MainActivity,
    private val webView: WebView
) {
    companion object {
        const val REQUEST_OCR_CAPTURE = 1003
        const val REQUEST_OCR_PICK = 1004
        const val ERROR_CANCELLED = 1
        const val ERROR_OPEN_FAILED = 2
        const val ERROR_RECOGNITION_FAILED = 3
        const val ERROR_NO_APP = 4
        const val OCR_MAX_SIDE = 3000
        const val OCR_MIN_WIDTH = 1500
        const val OCR_MAX_PIXELS = 8_000_000L
        const val PREVIEW_MAX_SIDE = 1200
        const val MIN_REGION_RATIO = 0.05
    }

    private var pendingCaptureUri: Uri? = null
    private val imageLock = Object()
    private var pendingBitmap: Bitmap? = null

    @JavascriptInterface
    fun capture() {
        activity.runOnUiThread {
            val uri = createCaptureUri()
            if (uri == null) {
                notifyError(ERROR_OPEN_FAILED)
                return@runOnUiThread
            }
            pendingCaptureUri = uri
            val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                addFlags(
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            }
            try {
                activity.startActivityForResult(intent, REQUEST_OCR_CAPTURE)
            } catch (e: Exception) {
                deletePendingCapture()
                notifyError(ERROR_NO_APP)
            }
        }
    }

    @JavascriptInterface
    fun pick() {
        activity.runOnUiThread {
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "image/*"
            }
            try {
                activity.startActivityForResult(intent, REQUEST_OCR_PICK)
            } catch (e: Exception) {
                notifyError(ERROR_NO_APP)
            }
        }
    }

    @JavascriptInterface
    fun recognizeFull() {
        val bitmap = takePendingBitmap()
        if (bitmap == null) {
            notifyError(ERROR_OPEN_FAILED)
            return
        }
        startRecognition(bitmap, null)
    }

    @JavascriptInterface
    fun recognizeRegion(left: Double, top: Double, right: Double, bottom: Double) {
        val master = takePendingBitmap()
        if (master == null) {
            notifyError(ERROR_OPEN_FAILED)
            return
        }
        val l = left.coerceIn(0.0, 1.0)
        val t = top.coerceIn(0.0, 1.0)
        val r = right.coerceIn(0.0, 1.0)
        val b = bottom.coerceIn(0.0, 1.0)
        if (r - l < MIN_REGION_RATIO || b - t < MIN_REGION_RATIO) {
            startRecognition(master, null)
            return
        }
        val x = (master.width * l).toInt().coerceIn(0, master.width - 1)
        val y = (master.height * t).toInt().coerceIn(0, master.height - 1)
        val w = (master.width * (r - l)).toInt().coerceIn(1, master.width - x)
        val h = (master.height * (b - t)).toInt().coerceIn(1, master.height - y)
        val cropped = try {
            Bitmap.createBitmap(master, x, y, w, h)
        } catch (e: Throwable) {
            null
        }
        if (cropped == null || cropped === master) {
            startRecognition(master, null)
        } else {
            startRecognition(cropped, master)
        }
    }

    @JavascriptInterface
    fun cancelImage() {
        discardPendingBitmap()
    }

    fun handleCaptureResult(resultCode: Int) {
        val uri = pendingCaptureUri
        pendingCaptureUri = null
        if (resultCode != Activity.RESULT_OK || uri == null) {
            if (uri != null) {
                try {
                    activity.contentResolver.delete(uri, null, null)
                } catch (e: Exception) {
                    // 掃除に失敗しても無視する
                }
            }
            notifyError(ERROR_CANCELLED)
            return
        }
        prepareImage(uri)
    }

    fun handlePickResult(resultCode: Int, data: Intent?) {
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            notifyError(ERROR_CANCELLED)
            return
        }
        prepareImage(uri)
    }

    private fun createCaptureUri(): Uri? {
        val values = ContentValues().apply {
            put(
                MediaStore.Images.Media.DISPLAY_NAME,
                "member_" + System.currentTimeMillis() + ".jpg"
            )
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            if (Build.VERSION.SDK_INT >= 29) {
                put(
                    MediaStore.Images.Media.RELATIVE_PATH,
                    Environment.DIRECTORY_PICTURES + "/KantanSakusenBoard"
                )
            }
        }
        return try {
            activity.contentResolver.insert(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values
            )
        } catch (e: Exception) {
            null
        }
    }

    private fun deletePendingCapture() {
        val uri = pendingCaptureUri
        pendingCaptureUri = null
        if (uri != null) {
            try {
                activity.contentResolver.delete(uri, null, null)
            } catch (e: Exception) {
                // 掃除に失敗しても無視する
            }
        }
    }

    private fun prepareImage(uri: Uri) {
        Thread {
            val bitmap = decodeImageDownscaled(activity, uri, OCR_MAX_SIDE)
            if (bitmap == null) {
                notifyError(ERROR_OPEN_FAILED)
                return@Thread
            }
            val preview = makePreviewDataUrl(bitmap)
            if (preview == null) {
                startRecognition(bitmap, null)
                return@Thread
            }
            setPendingBitmap(bitmap)
            notifyImageReady(preview, bitmap.width, bitmap.height)
        }.start()
    }

    private fun setPendingBitmap(bitmap: Bitmap) {
        synchronized(imageLock) {
            pendingBitmap?.let { recycleQuietly(it) }
            pendingBitmap = bitmap
        }
    }

    private fun takePendingBitmap(): Bitmap? {
        synchronized(imageLock) {
            val bitmap = pendingBitmap
            pendingBitmap = null
            return bitmap
        }
    }

    private fun discardPendingBitmap() {
        takePendingBitmap()?.let { recycleQuietly(it) }
    }

    private fun recycleQuietly(bitmap: Bitmap) {
        try {
            if (!bitmap.isRecycled) bitmap.recycle()
        } catch (t: Throwable) {
            // 解放時の例外は無視する
        }
    }

    private fun makePreviewDataUrl(bitmap: Bitmap): String? {
        var scaled: Bitmap? = null
        return try {
            val longest = max(bitmap.width, bitmap.height)
            val previewBitmap = if (longest > PREVIEW_MAX_SIDE) {
                val scale = PREVIEW_MAX_SIDE.toFloat() / longest
                val created = Bitmap.createScaledBitmap(
                    bitmap,
                    (bitmap.width * scale).toInt().coerceAtLeast(1),
                    (bitmap.height * scale).toInt().coerceAtLeast(1),
                    true
                )
                scaled = created
                created
            } else {
                bitmap
            }
            val baos = ByteArrayOutputStream()
            previewBitmap.compress(Bitmap.CompressFormat.JPEG, 80, baos)
            "data:image/jpeg;base64," +
                Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        } catch (t: Throwable) {
            null
        } finally {
            val s = scaled
            if (s != null && s !== bitmap) recycleQuietly(s)
        }
    }

    /**
     * OCR前処理: 幅が小さい画像の拡大（上限つき）と
     * グレースケール化＋コントラスト強調。失敗したら元画像を返す。
     */
    private fun preprocessForOcr(src: Bitmap): Bitmap {
        return try {
            val longSide = max(src.width, src.height)
            var scale = if (src.width >= OCR_MIN_WIDTH) 1f else min(
                2f,
                OCR_MIN_WIDTH.toFloat() / src.width
            )
            scale = min(scale, OCR_MAX_SIDE.toFloat() / longSide)
            val pixels = src.width.toLong() * src.height.toLong()
            val pixelScale = sqrt(
                OCR_MAX_PIXELS.toDouble() / pixels.toDouble()
            ).toFloat()
            scale = min(scale, pixelScale)
            val w = (src.width * scale).toInt().coerceAtLeast(1)
            val h = (src.height * scale).toInt().coerceAtLeast(1)
            val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val cm = ColorMatrix()
            cm.setSaturation(0f)
            val contrast = 1.4f
            val translate = (-0.5f * contrast + 0.5f) * 255f
            cm.postConcat(
                ColorMatrix(
                    floatArrayOf(
                        contrast, 0f, 0f, 0f, translate,
                        0f, contrast, 0f, 0f, translate,
                        0f, 0f, contrast, 0f, translate,
                        0f, 0f, 0f, 1f, 0f
                    )
                )
            )
            val paint = Paint(Paint.FILTER_BITMAP_FLAG)
            paint.colorFilter = ColorMatrixColorFilter(cm)
            Canvas(out).drawBitmap(src, null, Rect(0, 0, w, h), paint)
            out
        } catch (t: Throwable) {
            src
        }
    }

    /**
     * 前処理あり／なしの両方で認識し、読み取れた行が多い方を採用する
     * （スコアシートアプリと同じ）。画像の解放もここで引き受ける。
     */
    private fun startRecognition(target: Bitmap, extra: Bitmap?) {
        val prepared = preprocessForOcr(target)
        if (prepared === target) {
            recognizeOnce(target) { ok, json, detail ->
                finishRecognition(target, extra, prepared, if (ok) json else null, detail)
            }
            return
        }
        recognizeOnce(prepared) { preparedOk, preparedJson, preparedDetail ->
            recognizeOnce(target) { originalOk, originalJson, originalDetail ->
                val best = when {
                    preparedOk && originalOk ->
                        if (lineCount(originalJson) > lineCount(preparedJson)) {
                            originalJson
                        } else {
                            preparedJson
                        }
                    preparedOk -> preparedJson
                    originalOk -> originalJson
                    else -> null
                }
                finishRecognition(
                    target, extra, prepared, best, originalDetail ?: preparedDetail
                )
            }
        }
    }

    private fun lineCount(json: String?): Int {
        if (json == null) return 0
        return try {
            JSONObject(json).optJSONArray("lines")?.length() ?: 0
        } catch (t: Throwable) {
            0
        }
    }

    private fun recognizeOnce(
        bitmap: Bitmap,
        done: (Boolean, String?, String?) -> Unit
    ) {
        var recognizer: TextRecognizer? = null
        val finished = AtomicBoolean(false)
        fun finish(ok: Boolean, json: String?, detail: String? = null) {
            if (!finished.compareAndSet(false, true)) return
            try {
                recognizer?.close()
            } catch (e: Throwable) {
                // クローズ時の例外は無視する
            }
            done(ok, json, detail)
        }
        try {
            val image = InputImage.fromBitmap(bitmap, 0)
            val r = TextRecognition.getClient(
                JapaneseTextRecognizerOptions.Builder().build()
            )
            recognizer = r
            r.process(image)
                .addOnSuccessListener { visionText ->
                    finish(true, buildLinesJson(visionText))
                }
                .addOnFailureListener { e -> finish(false, null, errorTag(e)) }
        } catch (t: Throwable) {
            finish(false, null, errorTag(t))
        }
    }

    private fun errorTag(t: Throwable): String {
        val name = t.javaClass.simpleName
        val code = (t as? MlKitException)?.errorCode
        return if (code != null) "$name/$code" else name
    }

    private fun finishRecognition(
        target: Bitmap,
        extra: Bitmap?,
        prepared: Bitmap,
        json: String?,
        detail: String? = null
    ) {
        if (prepared !== target) recycleQuietly(prepared)
        recycleQuietly(target)
        if (extra != null && extra !== target) recycleQuietly(extra)
        if (json != null) notifyResult(json)
        else notifyError(ERROR_RECOGNITION_FAILED, detail)
    }

    private fun buildLinesJson(visionText: Text): String {
        val lines = JSONArray()
        for (block in visionText.textBlocks) {
            for (line in block.lines) {
                val box = line.boundingBox
                val obj = JSONObject()
                obj.put("text", line.text)
                obj.put("left", box?.left ?: 0)
                obj.put("top", box?.top ?: 0)
                obj.put("right", box?.right ?: 0)
                obj.put("bottom", box?.bottom ?: 0)
                lines.put(obj)
            }
        }
        val root = JSONObject()
        root.put("lines", lines)
        return root.toString()
    }

    private fun notifyImageReady(previewDataUrl: String, width: Int, height: Int) {
        val root = JSONObject()
        root.put("preview", previewDataUrl)
        root.put("width", width)
        root.put("height", height)
        notifyJs("onOcrImageReady", JSONObject.quote(root.toString()))
    }

    private fun notifyResult(json: String) {
        notifyJs("onOcrResult", JSONObject.quote(json))
    }

    private fun notifyError(code: Int, detail: String? = null) {
        val arg = if (detail == null) "" else ", " + JSONObject.quote(detail)
        notifyJs("onOcrError", code.toString() + arg)
    }

    private fun notifyJs(name: String, argsJs: String) {
        activity.runOnUiThread {
            webView.evaluateJavascript("window.$name && window.$name($argsJs)", null)
        }
    }
}

/** 画像を長い辺 maxSide 以下に縮小して読み込む（EXIFの向きも反映）。失敗時は null。 */
private fun decodeImageDownscaled(context: Context, uri: Uri, maxSide: Int): Bitmap? {
    return try {
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        val longest = max(bounds.outWidth, bounds.outHeight)
        while (longest / sample > maxSide) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = resolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, opts)
        } ?: return null
        applyExifOrientation(context, uri, decoded)
    } catch (t: Throwable) {
        null
    }
}

private fun applyExifOrientation(context: Context, uri: Uri, bitmap: Bitmap): Bitmap {
    return try {
        var result = bitmap
        context.contentResolver.openInputStream(uri)?.use { input ->
            val exif = ExifInterface(input)
            val orientation = exif.getAttributeInt(
                ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL
            )
            val degrees = when (orientation) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
            if (degrees != 0f) {
                val matrix = Matrix().apply { postRotate(degrees) }
                val rotated = Bitmap.createBitmap(
                    bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true
                )
                if (rotated !== bitmap) result = rotated
            }
        }
        result
    } catch (t: Throwable) {
        bitmap
    }
}
