package jp.k3286.kantansakusenboard

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import org.json.JSONObject
import java.io.File
import kotlin.math.max
import kotlin.math.min

/**
 * 記録した動き（フレーム列 JSON）を MP4 動画に書き出す。
 *
 * WebView の Canvas 録画（captureStream + MediaRecorder）は WebM しか
 * 作れず LINE 送信が端末依存になるため、Android 側でコートと選手を
 * 再描画し、MediaCodec（H.264）+ MediaMuxer で MP4 化する。
 * 描画は JS 側（app.js の draw）と見た目をそろえる。
 *
 * JSON 形式: {"court":"half"|"full","frames":[{"t":ms,"pos":{"b0":[x,y],...}}]}
 * コート座標: ハーフ 100x70（右にリング）、フル 140x70（左右にリング）。
 */
object VideoExporter {

    private const val FPS = 30
    private const val BIT_RATE = 4_000_000
    private const val MAX_DURATION_MS = 60_000L
    private const val COURT_H = 70.0
    private const val PLAYER_R = 4.2

    private data class Frame(val t: Long, val pos: Map<String, Pair<Double, Double>>)

    fun export(json: String, outFile: File) {
        val root = JSONObject(json)
        val full = root.optString("court") == "full"
        val courtW = if (full) 140.0 else 100.0
        val framesJson = root.getJSONArray("frames")
        require(framesJson.length() >= 2) { "記録がありません" }
        val frames = ArrayList<Frame>(framesJson.length())
        for (i in 0 until framesJson.length()) {
            val f = framesJson.getJSONObject(i)
            val posJson = f.getJSONObject("pos")
            val pos = HashMap<String, Pair<Double, Double>>()
            val keys = posJson.keys()
            while (keys.hasNext()) {
                val id = keys.next()
                val arr = posJson.getJSONArray(id)
                pos[id] = arr.getDouble(0) to arr.getDouble(1)
            }
            frames.add(Frame(f.getLong("t"), pos))
        }
        val durationMs = min(frames.last().t, MAX_DURATION_MS)
        require(durationMs > 0) { "記録が短すぎます" }

        // 動画サイズ（偶数ピクセル必須）
        val width = if (full) 1120 else 960
        val height = (width * COURT_H / courtW).toInt() / 2 * 2

        val format = MediaFormat.createVideoFormat(
            MediaFormat.MIMETYPE_VIDEO_AVC, width, height
        ).apply {
            setInteger(
                MediaFormat.KEY_COLOR_FORMAT,
                MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface
            )
            setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
            setInteger(MediaFormat.KEY_FRAME_RATE, FPS)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        val surface = codec.createInputSurface()
        codec.start()
        val muxer = MediaMuxer(
            outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4
        )
        var trackIndex = -1
        var muxerStarted = false
        val bufferInfo = MediaCodec.BufferInfo()

        fun drain(endOfStream: Boolean) {
            if (endOfStream) codec.signalEndOfInputStream()
            while (true) {
                val index = codec.dequeueOutputBuffer(bufferInfo, 10_000)
                when {
                    index == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                        if (!endOfStream) return
                    }
                    index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        check(!muxerStarted) { "フォーマットが二重に変わりました" }
                        trackIndex = muxer.addTrack(codec.outputFormat)
                        muxer.start()
                        muxerStarted = true
                    }
                    index >= 0 -> {
                        val buffer = codec.getOutputBuffer(index)
                            ?: throw IllegalStateException("出力バッファがありません")
                        if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            bufferInfo.size = 0
                        }
                        if (bufferInfo.size > 0) {
                            check(muxerStarted) { "Muxer が開始していません" }
                            buffer.position(bufferInfo.offset)
                            buffer.limit(bufferInfo.offset + bufferInfo.size)
                            muxer.writeSampleData(trackIndex, buffer, bufferInfo)
                        }
                        codec.releaseOutputBuffer(index, false)
                        if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
                            return
                        }
                    }
                }
            }
        }

        try {
            val frameCount = max(2, (durationMs * FPS / 1000).toInt())
            for (i in 0 until frameCount) {
                val tMs = i * 1000L / FPS
                val pos = posAt(frames, tMs)
                val canvas = surface.lockCanvas(null)
                try {
                    drawFrame(canvas, width, height, courtW, full, pos)
                } finally {
                    surface.unlockCanvasAndPost(canvas)
                }
                drain(false)
                // フレームの提示時刻を実時間に合わせる（早すぎる投入を避ける）
                Thread.sleep(1000L / FPS / 2)
            }
            drain(true)
        } finally {
            try { codec.stop() } catch (_: Exception) {}
            codec.release()
            surface.release()
            if (muxerStarted) {
                try { muxer.stop() } catch (_: Exception) {}
            }
            muxer.release()
        }
    }

    private fun posAt(
        frames: List<Frame>, t: Long
    ): Map<String, Pair<Double, Double>> {
        if (t <= frames.first().t) return frames.first().pos
        if (t >= frames.last().t) return frames.last().pos
        for (i in 1 until frames.size) {
            if (frames[i].t >= t) {
                val a = frames[i - 1]
                val b = frames[i]
                val k = (t - a.t).toDouble() / max(1L, b.t - a.t)
                val pos = HashMap<String, Pair<Double, Double>>()
                for ((id, av) in a.pos) {
                    val bv = b.pos[id] ?: av
                    pos[id] = (av.first + (bv.first - av.first) * k) to
                        (av.second + (bv.second - av.second) * k)
                }
                return pos
            }
        }
        return frames.last().pos
    }

    private fun drawFrame(
        canvas: Canvas, width: Int, height: Int, courtW: Double, full: Boolean,
        pos: Map<String, Pair<Double, Double>>
    ) {
        fun sx(x: Double) = (x / courtW * width).toFloat()
        fun sy(y: Double) = (y / COURT_H * height).toFloat()
        fun sr(r: Double) = (r / courtW * width).toFloat()

        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        // 床
        paint.style = Paint.Style.FILL
        paint.color = Color.parseColor("#d9a05b")
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
        // 板目
        paint.color = Color.argb(90, 160, 105, 45)
        paint.strokeWidth = max(1f, width / 500f)
        for (i in 1 until 14) {
            val y = height * i / 14f
            canvas.drawLine(0f, y, width.toFloat(), y, paint)
        }
        // ライン
        paint.style = Paint.Style.STROKE
        paint.color = Color.argb(230, 255, 255, 255)
        paint.strokeWidth = max(2f, width / 220f)
        canvas.drawRect(
            RectF(sx(1.5), sy(1.5), sx(courtW - 1.5), sy(68.5)), paint
        )
        if (full) {
            canvas.drawLine(sx(courtW / 2), sy(1.5), sx(courtW / 2), sy(68.5), paint)
            canvas.drawCircle(sx(courtW / 2), sy(35.0), sr(12.0), paint)
            drawBasket(canvas, paint, ::sx, ::sy, ::sr, courtW, left = true)
        } else {
            canvas.drawArc(
                RectF(sx(1.5 - 12), sy(23.0), sx(1.5 + 12), sy(47.0)),
                -90f, 180f, false, paint
            )
        }
        drawBasket(canvas, paint, ::sx, ::sy, ::sr, courtW, left = false)

        // 選手とボール（ボールは最後に描いて上に見せる）
        val ids = pos.keys.sortedWith(compareBy({ it == "ball" }, { it }))
        for (id in ids) {
            val (px, py) = pos[id] ?: continue
            val x = sx(px)
            val y = sy(py)
            if (id == "ball") {
                val br = sr(2.4)
                paint.style = Paint.Style.FILL
                paint.color = Color.parseColor("#f97316")
                canvas.drawCircle(x, y, br, paint)
                paint.style = Paint.Style.STROKE
                paint.color = Color.parseColor("#7c2d12")
                paint.strokeWidth = max(1.5f, width / 350f)
                canvas.drawCircle(x, y, br, paint)
                canvas.drawLine(x - br, y, x + br, y, paint)
                canvas.drawLine(x, y - br, x, y + br, paint)
            } else {
                val pr = sr(PLAYER_R)
                paint.style = Paint.Style.FILL
                paint.color = Color.parseColor(
                    if (id.startsWith("b")) "#2563eb" else "#dc2626"
                )
                canvas.drawCircle(x, y, pr, paint)
                paint.style = Paint.Style.STROKE
                paint.color = Color.WHITE
                paint.strokeWidth = max(2f, width / 260f)
                canvas.drawCircle(x, y, pr, paint)
                paint.style = Paint.Style.FILL
                paint.textAlign = Paint.Align.CENTER
                paint.textSize = pr * 1.05f
                paint.isFakeBoldText = true
                val label = if (id.startsWith("b")) {
                    (id.removePrefix("b").toIntOrNull()?.plus(1) ?: 0).toString()
                } else "D"
                val baseline = y - (paint.descent() + paint.ascent()) / 2
                canvas.drawText(label, x, baseline, paint)
                paint.isFakeBoldText = false
            }
        }
    }

    private fun drawBasket(
        canvas: Canvas, paint: Paint,
        sx: (Double) -> Float, sy: (Double) -> Float, sr: (Double) -> Float,
        courtW: Double, left: Boolean
    ) {
        val edge = if (left) 1.5 else courtW - 1.5
        val dir = if (left) 1.0 else -1.0
        paint.style = Paint.Style.STROKE
        paint.color = Color.argb(230, 255, 255, 255)
        // ペイント
        val paintLeft = if (left) 1.5 else courtW - 22
        canvas.drawRect(
            RectF(sx(paintLeft), sy(23.0), sx(paintLeft + 20.5), sy(47.0)), paint
        )
        // フリースローサークル（半円）
        val ftCx = if (left) 22.0 else courtW - 22
        canvas.drawArc(
            RectF(sx(ftCx - 9), sy(26.0), sx(ftCx + 9), sy(44.0)),
            if (left) -90f else 90f, 180f, false, paint
        )
        // 3ポイントライン（簡略：コーナー直線＋円弧）
        canvas.drawLine(sx(edge), sy(6.0), sx(edge + dir * 10.5), sy(6.0), paint)
        canvas.drawLine(sx(edge), sy(64.0), sx(edge + dir * 10.5), sy(64.0), paint)
        val arcCx = edge + dir * 5.5
        canvas.drawArc(
            RectF(sx(arcCx - 29.5), sy(35 - 29.5), sx(arcCx + 29.5), sy(35 + 29.5)),
            if (left) -80f else 100f, 160f, false, paint
        )
        // バックボードとリング
        paint.color = Color.WHITE
        canvas.drawLine(
            sx(edge + dir * 2), sy(29.0), sx(edge + dir * 2), sy(41.0), paint
        )
        paint.color = Color.parseColor("#c2410c")
        canvas.drawCircle(sx(edge + dir * 5), sy(35.0), sr(2.6), paint)
    }
}
