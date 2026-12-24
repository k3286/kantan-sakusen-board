package jp.k3286.kantansakusenboard

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.DashPathEffect
import android.graphics.Path
import android.graphics.RectF
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import org.json.JSONObject
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * 記録した動き（フレーム列 JSON）を MP4 動画に書き出す。
 *
 * WebView の Canvas 録画（captureStream + MediaRecorder）は WebM しか
 * 作れず LINE 送信が端末依存になるため、Android 側でコートと選手を
 * 再描画し、MediaCodec（H.264）+ MediaMuxer で MP4 化する。
 * 描画は JS 側（app.js の draw）と見た目をそろえる。
 *
 * JSON 形式: {"court":"half"|"full","coordVersion":2,
 *   "frames":[{"t":ms,"pos":{"b0":[x,y],...}}],
 *   "players":[{"id":"b0","name":"...","number":"7","hidden":false,
 *   "benchScale":0.72},...],"showName":true}
 * コート座標（実寸比×5）: フル 140x75（左右にゴール）、
 * ハーフ 75x70 の縦向き（上がゴール）。背番号は常に描き、選手名は
 * showName（メンバー手入力「選手名を表示する」、既定 true）が true のときだけ描く。
 * コート下の余白も描く。メンバー人数に上限はなく、余白の選手は
 * JS側で決めた benchScale（人数が多いほど小さい）で描く。
 */
object VideoExporter {

    // LINE等へ送りやすい軽さ優先: 20fps・1.2Mbps（60秒でも約9MB、10秒で約1.5MB）。
    // 以前は30fps・4Mbpsで60秒約30MBあり、生成も送信も重かった。
    private const val FPS = 20
    private const val BIT_RATE = 1_200_000
    private const val MAX_DURATION_MS = 60_000L
    // 選手は丸ではなく、タンクトップ型ユニフォーム
    // （深いU字の首元、脇の白ライン、脇から裾までまっすぐ）
    // （半幅・半高さ、コート座標単位。JS側 app.js と同じ寸法・形）
    private const val PLAYER_SCALE = 0.8 // ハーフコートは今のまま（JS側と同じ）
    private const val FULL_PLAYER_SCALE = 0.92 // フルコートだけ15%拡大（JS側と同じ）
    private const val BENCH_SCALE_MAX = 0.72 // 余白の最大縮小率（JS側と同じ）
    private fun playerScale(full: Boolean) = if (full) FULL_PLAYER_SCALE else PLAYER_SCALE
    private fun playerHH(full: Boolean) = 4.7 * playerScale(full)
    private const val BENCH_H = 15.0 // コート下の余白（JS側と同じ）
    private const val FULL_VIEW_SCALE_Y = 1.25 // フル表示の縦伸ばし（JS側と同じ）
    private const val DEFAULT_NUMBER_START = 4 // 初期背番号は4から（JS側と同じ）

    // 色は定数化（毎フレーム Color.parseColor で文字列解析しない）
    private val COLOR_BALL = Color.rgb(249, 115, 22)
    private val COLOR_BALL_LINE = Color.rgb(124, 45, 18)
    private val COLOR_BLUE = Color.rgb(37, 99, 235)
    private val COLOR_RED = Color.rgb(220, 38, 38)
    private val COLOR_BENCH = Color.rgb(26, 28, 83)
    private val COLOR_WOOD = Color.rgb(208, 163, 108)
    // 毎フレーム使う描画オブジェクトは再利用する（割り当て削減）
    private val piecePaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val piecePath = Path()
    private val trimPath = Path()
    private val nameRect = RectF()

    private data class Frame(val t: Long, val pos: Map<String, Pair<Double, Double>>)
    private data class PlayerInfo(val name: String, val number: String, val benchScale: Double)

    fun export(
        json: String, outFile: File,
        onProgress: (Int) -> Unit = {},
        isCancelled: () -> Boolean = { false }
    ) {
        val root = JSONObject(json)
        val full = root.optString("court") == "full"
        val courtW = if (full) 140.0 else 75.0
        val courtH = if (full) 75.0 else 70.0
        val showName = root.optBoolean("showName", true)
        val players = HashMap<String, PlayerInfo>()
        val playersJson = root.optJSONArray("players")
        if (playersJson != null) {
            for (i in 0 until playersJson.length()) {
                val o = playersJson.getJSONObject(i)
                players[o.optString("id")] = PlayerInfo(
                    o.optString("name"), o.optString("number"),
                    o.optDouble("benchScale", BENCH_SCALE_MAX).coerceIn(0.18, BENCH_SCALE_MAX)
                )
            }
        }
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
        val width = if (full) 854 else 640
        val viewScaleY = if (full) FULL_VIEW_SCALE_Y else 1.0
        val height = (width * (courtH + BENCH_H) * viewScaleY / courtW).toInt() / 2 * 2

        val format = MediaFormat.createVideoFormat(
            MediaFormat.MIMETYPE_VIDEO_AVC, width, height
        ).apply {
            setInteger(
                MediaFormat.KEY_COLOR_FORMAT,
                MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible
            )
            setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
            setInteger(MediaFormat.KEY_FRAME_RATE, FPS)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
        val muxer = MediaMuxer(
            outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4
        )
        var trackIndex = -1
        var muxerStarted = false
        val bufferInfo = MediaCodec.BufferInfo()

        fun drain(endOfStream: Boolean): Boolean {
            while (true) {
                val index = codec.dequeueOutputBuffer(bufferInfo, 10_000)
                when {
                    index == MediaCodec.INFO_TRY_AGAIN_LATER -> return false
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
                            return true
                        }
                    }
                }
            }
        }

        // 静止したコート背景は1回だけ描き、各フレームは背景コピー＋選手だけ描く
        // （以前は木目・ラインまで毎フレーム全面再描画していた）。
        val background = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        drawBackground(Canvas(background), width, height, courtW, courtH, full)
        val frameBitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val frameCanvas = Canvas(frameBitmap)
        // 描画順（ボール最後）は1回だけ決め、位置は再利用配列へ補間する
        val sortedIds = frames.first().pos.keys
            .sortedWith(compareBy({ it == "ball" }, { it }))
        val posArray = DoubleArray(sortedIds.size * 2)
        try {
            val frameCount = max(2, (durationMs * FPS / 1000).toInt())
            var lastPercent = -1
            for (i in 0 until frameCount) {
                if (isCancelled()) throw InterruptedException("作成をやめました")
                val tMs = i * 1000L / FPS
                posAt(frames, sortedIds, tMs, posArray)
                frameCanvas.drawBitmap(background, 0f, 0f, null)
                drawPieces(frameCanvas, width, height, courtW, courtH, full,
                    sortedIds, posArray, players, showName)
                // 入力バッファ待ちの間も出力を回収する（詰まり防止）
                var inIndex = codec.dequeueInputBuffer(10_000)
                while (inIndex < 0) {
                    drain(false)
                    if (isCancelled()) throw InterruptedException("作成をやめました")
                    inIndex = codec.dequeueInputBuffer(10_000)
                }
                val image = codec.getInputImage(inIndex)
                    ?: throw IllegalStateException("入力画像がありません")
                fillYuv420(image, frameBitmap, width, height)
                // 提示時刻を明示するので、実時間に合わせた sleep は不要
                // （以前はSurface入力のため1フレームごとにsleepし、生成が長引いていた）。
                codec.queueInputBuffer(inIndex, 0, width * height * 3 / 2, i * 1_000_000L / FPS, 0)
                drain(false)
                val percent = (i + 1) * 100 / frameCount
                if (percent != lastPercent) {
                    lastPercent = percent
                    onProgress(percent)
                }
            }
            var inIndex = codec.dequeueInputBuffer(10_000)
            while (inIndex < 0) {
                drain(false)
                inIndex = codec.dequeueInputBuffer(10_000)
            }
            codec.queueInputBuffer(
                inIndex, 0, 0, frameCount * 1_000_000L / FPS,
                MediaCodec.BUFFER_FLAG_END_OF_STREAM
            )
            while (!drain(true)) {
                // EOS まで回収
            }
        } finally {
            background.recycle()
            frameBitmap.recycle()
            try { codec.stop() } catch (_: Exception) {}
            codec.release()
            if (muxerStarted) {
                try { muxer.stop() } catch (_: Exception) {}
            }
            muxer.release()
        }
    }

    /**
     * フレーム画像を MediaCodec の YUV420 入力画像へ書き込む（BT.601・限定レンジ）。
     * 64行ずつのブロックで画素を読み、Y/UV を ByteArray に詰めて一括書き込みする
     * （以前は全面の IntArray を保持し、画素ごとに ByteBuffer.put していた）。
     */
    private val yuvBlockRows = 64
    private var yuvPixels: IntArray? = null
    private var yuvY: ByteArray? = null
    private var yuvU: ByteArray? = null
    private var yuvV: ByteArray? = null
    private fun fillYuv420(
        image: android.media.Image, bitmap: Bitmap, width: Int, height: Int
    ) {
        val planes = image.planes
        val yPlane = planes[0]
        val uPlane = planes[1]
        val vPlane = planes[2]
        val yBuf = yPlane.buffer
        val uBuf = uPlane.buffer
        val vBuf = vPlane.buffer
        val yRow = yPlane.rowStride
        val uRow = uPlane.rowStride
        val vRow = vPlane.rowStride
        val uPix = uPlane.pixelStride
        val vPix = vPlane.pixelStride
        val pixels = yuvPixels?.takeIf { it.size >= width * yuvBlockRows }
            ?: IntArray(width * yuvBlockRows).also { yuvPixels = it }
        val yBytes = yuvY?.takeIf { it.size >= width * yuvBlockRows }
            ?: ByteArray(width * yuvBlockRows).also { yuvY = it }
        val uvW = width / 2
        val uBytes = yuvU?.takeIf { it.size >= uvW * yuvBlockRows / 2 }
            ?: ByteArray(uvW * yuvBlockRows / 2).also { yuvU = it }
        val vBytes = yuvV?.takeIf { it.size >= uvW * yuvBlockRows / 2 }
            ?: ByteArray(uvW * yuvBlockRows / 2).also { yuvV = it }
        var y0 = 0
        while (y0 < height) {
            val rows = min(yuvBlockRows, height - y0)
            bitmap.getPixels(pixels, 0, width, 0, y0, width, rows)
            for (y in 0 until rows) {
                val rowOff = y * width
                val evenRow = ((y0 + y) and 1) == 0
                for (x in 0 until width) {
                    val c = pixels[rowOff + x]
                    val r = (c shr 16) and 0xFF
                    val g = (c shr 8) and 0xFF
                    val b = c and 0xFF
                    yBytes[rowOff + x] =
                        (((66 * r + 129 * g + 25 * b + 128) shr 8) + 16).toByte()
                    if (evenRow && (x and 1) == 0) {
                        val uvIdx = (y / 2) * uvW + x / 2
                        uBytes[uvIdx] =
                            (((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128).toByte()
                        vBytes[uvIdx] =
                            (((112 * r - 94 * g - 18 * b + 128) shr 8) + 128).toByte()
                    }
                }
            }
            // Y平面へ一括書き込み（行ストライドが幅と違う場合は行ごと）
            if (yRow == width) {
                yBuf.position(y0 * yRow)
                yBuf.put(yBytes, 0, width * rows)
            } else {
                for (y in 0 until rows) {
                    yBuf.position((y0 + y) * yRow)
                    yBuf.put(yBytes, y * width, width)
                }
            }
            val uvRows = rows / 2
            if (uPix == 1 && vPix == 1) {
                if (uRow == uvW) {
                    uBuf.position((y0 / 2) * uRow)
                    uBuf.put(uBytes, 0, uvW * uvRows)
                } else {
                    for (y in 0 until uvRows) {
                        uBuf.position((y0 / 2 + y) * uRow)
                        uBuf.put(uBytes, y * uvW, uvW)
                    }
                }
                if (vRow == uvW) {
                    vBuf.position((y0 / 2) * vRow)
                    vBuf.put(vBytes, 0, uvW * uvRows)
                } else {
                    for (y in 0 until uvRows) {
                        vBuf.position((y0 / 2 + y) * vRow)
                        vBuf.put(vBytes, y * uvW, uvW)
                    }
                }
            } else {
                // UVが交互配置（pixelStride=2）の端末向けフォールバック
                for (y in 0 until uvRows) {
                    for (x in 0 until uvW) {
                        val idx = y * uvW + x
                        uBuf.put((y0 / 2 + y) * uRow + x * uPix, uBytes[idx])
                        vBuf.put((y0 / 2 + y) * vRow + x * vPix, vBytes[idx])
                    }
                }
            }
            y0 += rows
        }
    }

    /** 補間した位置を ids 順の再利用配列（x,y,x,y…）へ書き込む。 */
    private fun posAt(
        frames: List<Frame>, ids: List<String>, t: Long, out: DoubleArray
    ) {
        fun fill(pos: Map<String, Pair<Double, Double>>) {
            ids.forEachIndexed { i, id ->
                val v = pos[id]
                out[i * 2] = v?.first ?: 0.0
                out[i * 2 + 1] = v?.second ?: 0.0
            }
        }
        if (t <= frames.first().t) { fill(frames.first().pos); return }
        if (t >= frames.last().t) { fill(frames.last().pos); return }
        var lo = 1
        var hi = frames.size - 1
        while (lo < hi) {
            val mid = (lo + hi) / 2
            if (frames[mid].t >= t) hi = mid else lo = mid + 1
        }
        val a = frames[lo - 1]
        val b = frames[lo]
        val k = (t - a.t).toDouble() / max(1L, b.t - a.t)
        ids.forEachIndexed { i, id ->
            val av = a.pos[id]
            val bv = b.pos[id] ?: av
            out[i * 2] = if (av != null && bv != null)
                av.first + (bv.first - av.first) * k else av?.first ?: 0.0
            out[i * 2 + 1] = if (av != null && bv != null)
                av.second + (bv.second - av.second) * k else av?.second ?: 0.0
        }
    }

    private fun drawBackground(
        canvas: Canvas, width: Int, height: Int,
        courtW: Double, courtH: Double, full: Boolean
    ) {
        fun sx(x: Double) = (x / courtW * width).toFloat()
        fun sy(y: Double) = (y / (courtH + BENCH_H) * height).toFloat()
        fun sr(r: Double) = (r / courtW * width).toFloat()
        fun srY(r: Double) = sr(r) * (if (full) FULL_VIEW_SCALE_Y else 1.0).toFloat()
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        // コートの円は表示の縦伸ばしに合わせて楕円に（選手・ボールは円のまま）
        fun courtEllipse(x: Double, y: Double, r: Double) {
            canvas.drawOval(RectF(sx(x) - sr(r), sy(y) - srY(r),
                sx(x) + sr(r), sy(y) + srY(r)), paint)
        }

        drawWood(canvas, paint, width, (height * courtH / (courtH + BENCH_H)).toInt(), full)
        drawBench(canvas, paint, width, height, courtW, courtH, ::sx, ::sy, ::sr)
        // ライン（アイコン仕様: 白線・実寸比・破線FTアーク・小さいセンターサークル）
        paint.style = Paint.Style.STROKE
        paint.color = Color.WHITE
        paint.strokeWidth = max(2f, sr(0.85))
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeJoin = Paint.Join.ROUND
        canvas.drawRect(RectF(sx(0.7), sy(0.7), sx(courtW - 0.7), sy(courtH - 0.7)), paint)
        canvas.drawRect(RectF(sx(3.0), sy(3.0), sx(courtW - 3.0), sy(courtH - 3.0)), paint)
        if (full) {
            canvas.drawLine(sx(courtW / 2), sy(3.0), sx(courtW / 2), sy(courtH - 3), paint)
            courtEllipse(courtW / 2, courtH / 2, 9.0)
            drawBasket(canvas, paint, ::sx, ::sy, ::sr, ::srY, "left")
            drawBasket(canvas, paint, ::sx, ::sy, ::sr, ::srY, "right")
        } else {
            // 下辺がセンターライン。センターサークルは半円だけ
            val path = Path()
            for (i in 0..40) {
                val a = Math.PI + Math.PI * i / 40
                val x = sx(courtW / 2 + 9 * cos(a))
                val y = sy(courtH - 3 + 9 * sin(a))
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            canvas.drawPath(path, paint)
            drawBasket(canvas, paint, ::sx, ::sy, ::sr, ::srY, "top")
        }

    }

    private fun drawPieces(
        canvas: Canvas, width: Int, height: Int,
        courtW: Double, courtH: Double, full: Boolean,
        ids: List<String>, pos: DoubleArray,
        players: Map<String, PlayerInfo>,
        showName: Boolean
    ) {
        fun sx(x: Double) = (x / courtW * width).toFloat()
        fun sy(y: Double) = (y / (courtH + BENCH_H) * height).toFloat()
        fun sr(r: Double) = (r / courtW * width).toFloat()
        val paint = piecePaint
        // 選手とボール（ボールは最後に描いて上に見せる。順序は呼び出し側で確定済み）
        for ((index, id) in ids.withIndex()) {
            val px = pos[index * 2]
            val py = pos[index * 2 + 1]
            val x = sx(px)
            val y = sy(py)
            if (id == "ball") {
                val br = sr(2.4)
                paint.style = Paint.Style.FILL
                paint.color = COLOR_BALL
                canvas.drawCircle(x, y, br, paint)
                paint.style = Paint.Style.STROKE
                paint.color = COLOR_BALL_LINE
                paint.strokeWidth = max(1.5f, width / 350f)
                canvas.drawCircle(x, y, br, paint)
                canvas.drawLine(x - br, y, x + br, y, paint)
                canvas.drawLine(x, y - br, x, y + br, paint)
            } else {
                val onBench = py > courtH
                drawPlayer(canvas, paint, id, x, y, width, players[id], ::sr,
                    playerScale(full) *
                        (if (onBench) players[id]?.benchScale ?: BENCH_SCALE_MAX else 1.0))
                val name = players[id]?.name.orEmpty()
                if (showName && name.isNotEmpty() && !onBench) {
                    drawName(canvas, paint, name, x, y + sr(playerHH(full)), width, height, ::sr)
                }
                paint.isFakeBoldText = false
            }
        }
    }

    /** タンクトップ型ユニフォームの輪郭（肩は平ら、首元は深いU字、脇〜裾はまっすぐ） */
    private var uniformScale = PLAYER_SCALE
    private fun uniformPath(
        x: Float, y: Float, sr: (Double) -> Float, path: Path = piecePath
    ): Path {
        val u = sr(uniformScale)
        fun px(v: Double) = x + (v * u).toFloat()
        fun py(v: Double) = y + (v * u).toFloat()
        path.rewind()
        return path.apply {
            moveTo(px(-1.3), py(-4.7))
            lineTo(px(-2.62), py(-4.7))
            quadTo(px(-2.82), py(-4.7), px(-2.84), py(-4.42))
            cubicTo(px(-2.92), py(-3.1), px(-3.3), py(-1.6), px(-3.35), py(-0.25))
            lineTo(px(-3.35), py(4.35))
            quadTo(px(-3.35), py(4.7), px(-3.0), py(4.7))
            lineTo(px(3.0), py(4.7))
            quadTo(px(3.35), py(4.7), px(3.35), py(4.35))
            lineTo(px(3.35), py(-0.25))
            cubicTo(px(3.3), py(-1.6), px(2.92), py(-3.1), px(2.84), py(-4.42))
            quadTo(px(2.82), py(-4.7), px(2.62), py(-4.7))
            lineTo(px(1.3), py(-4.7))
            cubicTo(px(1.3), py(-3.82), px(0.72), py(-3.3), px(0.0), py(-3.3))
            cubicTo(px(-0.72), py(-3.3), px(-1.3), py(-3.82), px(-1.3), py(-4.7))
            close()
        }
    }

    /** ユニフォームの縁取りは脇ぐりの白ラインだけ（首元・裾には付けない） */
    private fun drawUniformTrim(
        canvas: Canvas, paint: Paint, x: Float, y: Float, sr: (Double) -> Float
    ) {
        val u = sr(uniformScale)
        canvas.save()
        canvas.clipPath(uniformPath(x, y, sr, trimPath))
        paint.style = Paint.Style.STROKE
        paint.color = Color.argb(242, 255, 255, 255)
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeWidth = max(1.6f, sr(0.55 * uniformScale))
        for (sign in floatArrayOf(-1f, 1f)) {
            trimPath.rewind()
            canvas.drawPath(trimPath.apply {
                moveTo(x + sign * 2.02f * u, y - (4.85 * u).toFloat())
                cubicTo(
                    x + sign * 2.12f * u, y - 3.05f * u,
                    x + sign * 2.82f * u, y - 1.35f * u,
                    x + sign * 3.42f * u, y - 0.32f * u
                )
            }, paint)
        }
        canvas.restore()
    }

    private fun drawPlayer(
        canvas: Canvas, paint: Paint, id: String, x: Float, y: Float,
        width: Int, info: PlayerInfo?, sr: (Double) -> Float, scale: Double = 1.0
    ) {
        uniformScale = scale
        val u = sr(uniformScale)
        val path = uniformPath(x, y, sr)
        paint.style = Paint.Style.FILL
        paint.color = if (id.startsWith("b")) COLOR_BLUE else COLOR_RED
        canvas.drawPath(path, paint)
        paint.style = Paint.Style.STROKE
        paint.color = Color.WHITE
        paint.strokeWidth = max(2f, width / 260f)
        paint.strokeJoin = Paint.Join.ROUND
        canvas.drawPath(path, paint)
        drawUniformTrim(canvas, paint, x, y, sr)
        // 背番号はユニフォーム中央に大きく
        val label = info?.number?.ifBlank { null }
            ?: ((id.drop(1).toIntOrNull() ?: 0) + DEFAULT_NUMBER_START).toString()
        paint.style = Paint.Style.FILL
        paint.color = Color.WHITE
        paint.textAlign = Paint.Align.CENTER
        paint.textSize = sr((when { label.length >= 3 -> 3.2; label.length == 2 -> 4.0; else -> 4.6 }) * uniformScale)
        paint.isFakeBoldText = true
        val baseline = y + 1.15f * u - (paint.descent() + paint.ascent()) / 2
        canvas.drawText(label, x, baseline, paint)
        uniformScale = PLAYER_SCALE
    }

    /** コート下の余白（JS側 drawBench と同じ） */
    private fun drawBench(
        canvas: Canvas, paint: Paint, width: Int, height: Int,
        courtW: Double, courtH: Double,
        sx: (Double) -> Float, sy: (Double) -> Float, sr: (Double) -> Float
    ) {
        val top = sy(courtH)
        paint.style = Paint.Style.FILL
        paint.color = COLOR_BENCH
        canvas.drawRect(0f, top, width.toFloat(), height.toFloat(), paint)
        paint.style = Paint.Style.STROKE
        paint.color = Color.argb(140, 255, 255, 255)
        paint.strokeWidth = max(1.5f, sr(0.5))
        canvas.drawLine(0f, top, width.toFloat(), top, paint)
        canvas.drawLine(width / 2f, top, width / 2f, height.toFloat(), paint)
    }

    private fun drawName(
        canvas: Canvas, paint: Paint, rawName: String,
        x: Float, yTop: Float, width: Int, height: Int, sr: (Double) -> Float
    ) {
        val name = if (rawName.length > 8) rawName.substring(0, 8) else rawName
        val fs = max(9f, sr(2.3))
        paint.textSize = fs
        paint.isFakeBoldText = true
        val tw = paint.measureText(name)
        val pad = fs * 0.35f
        val bw = tw + pad * 2
        val bh = fs * 1.35f
        val bx = (x - bw / 2).coerceIn(2f, max(2f, width - bw - 2))
        val by = min(yTop + fs * 0.18f, height - bh - 2)
        paint.style = Paint.Style.FILL
        paint.color = Color.argb(209, 26, 28, 83)
        nameRect.set(bx, by, bx + bw, by + bh)
        canvas.drawRoundRect(nameRect, bh / 2, bh / 2, paint)
        paint.color = Color.WHITE
        paint.textAlign = Paint.Align.CENTER
        val baseline = by + bh / 2 - (paint.descent() + paint.ascent()) / 2
        canvas.drawText(name, bx + bw / 2, baseline, paint)
    }

    /** アイコンの木目: 明るい板に板ごとの濃淡と木目線（板は長手方向） */
    private fun drawWood(canvas: Canvas, paint: Paint, width: Int, height: Int, full: Boolean) {
        paint.style = Paint.Style.FILL
        paint.color = COLOR_WOOD
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
        val vertical = !full
        val band = (if (vertical) width else height) / 13f
        val tints = intArrayOf(0, -10, 6, -6, 10, -12, 4, -4, 8, -8, 2, -10, 6)
        for (i in 0 until 13) {
            val t = tints[i % tints.size]
            paint.color = Color.rgb(208 + t, 163 + t, 108 + t)
            if (vertical) {
                canvas.drawRect(band * i, 0f, band * i + band + 1, height.toFloat(), paint)
            } else {
                canvas.drawRect(0f, band * i, width.toFloat(), band * i + band + 1, paint)
            }
        }
        paint.style = Paint.Style.STROKE
        paint.color = Color.argb(204, 172, 127, 77)
        paint.strokeWidth = max(1f, width / 500f)
        for (i in 1 until 13) {
            if (vertical) {
                canvas.drawLine(band * i, 0f, band * i, height.toFloat(), paint)
            } else {
                canvas.drawLine(0f, band * i, width.toFloat(), band * i, paint)
            }
        }
        var seed = 7L
        fun rnd(): Double {
            seed = (seed * 1103515245 + 12345) % 2147483648
            return seed / 2147483648.0
        }
        paint.color = Color.argb(140, 188, 141, 88)
        for (j in 0 until 110) {
            val a = rnd(); val b = rnd()
            val len = 0.05 + rnd() * 0.22
            val drift = (rnd() - 0.5) * 0.01
            if (vertical) {
                canvas.drawLine(
                    (a * width).toFloat(), (b * height).toFloat(),
                    ((a + drift) * width).toFloat(), ((b + len) * height).toFloat(), paint
                )
            } else {
                canvas.drawLine(
                    (b * width).toFloat(), (a * height).toFloat(),
                    ((b + len) * width).toFloat(), ((a + drift) * height).toFloat(), paint
                )
            }
        }
    }

    /**
     * ゴールまわりを描く。局所座標 (u,v): u=エンドラインから内側への距離、
     * v=中心からの横距離（実寸比×5）。side: left/right（フル）・top（ハーフ縦向き）。
     */
    private fun drawBasket(
        canvas: Canvas, paint: Paint,
        sx: (Double) -> Float, sy: (Double) -> Float, sr: (Double) -> Float,
        srY: (Double) -> Float, side: String
    ) {
        fun map(u: Double, v: Double): Pair<Double, Double> = when (side) {
            "left" -> (3 + u) to (37.5 + v)
            "right" -> (137 - u) to (37.5 + v)
            else -> (37.5 + v) to (3 + u) // top
        }
        fun pathOf(pts: List<Pair<Double, Double>>, dashed: Boolean = false) {
            val path = Path()
            pts.forEachIndexed { i, p ->
                val x = sx(p.first); val y = sy(p.second)
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            paint.pathEffect = if (dashed) {
                DashPathEffect(floatArrayOf(sr(1.6), sr(1.2)), 0f)
            } else null
            canvas.drawPath(path, paint)
            paint.pathEffect = null
        }
        fun arc(cu: Double, cv: Double, r: Double, a0: Double, a1: Double) =
            (0..40).map { i ->
                val a = a0 + (a1 - a0) * i / 40
                map(cu + r * cos(a), cv + r * sin(a))
            }

        paint.style = Paint.Style.STROKE
        paint.color = Color.WHITE
        // ペイント（長さ5.8m=29、幅4.9m=24.5）
        pathOf(listOf(
            map(0.0, -12.25), map(29.0, -12.25), map(29.0, 12.25),
            map(0.0, 12.25), map(0.0, -12.25)
        ))
        // フリースローサークル r=1.8m=9: 外側は実線、ペイント内は破線
        pathOf(arc(29.0, 0.0, 9.0, -Math.PI / 2, Math.PI / 2))
        pathOf(arc(29.0, 0.0, 9.0, Math.PI / 2, Math.PI * 1.5), dashed = true)
        // 3ポイント（リング中心から6.75m=33.75、コーナーはサイドから0.9m）
        val hoopU = 7.875
        val r3 = 33.75
        val cornerV = 30.0 // サイドラインから0.9m=4.5内側
        val cornerU = hoopU + sqrt(r3 * r3 - cornerV * cornerV)
        pathOf(listOf(map(0.0, -cornerV), map(cornerU, -cornerV)))
        pathOf(listOf(map(0.0, cornerV), map(cornerU, cornerV)))
        val pts = ArrayList<Pair<Double, Double>>()
        var v = -cornerV
        while (v <= cornerV) {
            pts.add(map(hoopU + sqrt(r3 * r3 - v * v), v))
            v += 1.5
        }
        pathOf(pts)
        // ノーチャージセミサークル: リング中心から1.25m=6.25
        pathOf(arc(hoopU, 0.0, 6.25, -Math.PI / 2, Math.PI / 2))
        // バックボードとリング（アイコンと同じ線の記号）
        pathOf(listOf(map(6.0, -4.5), map(6.0, 4.5)))
        pathOf(listOf(map(6.0, 0.0), map(hoopU, 0.0)))
        val c = map(hoopU, 0.0)
        canvas.drawOval(RectF(sx(c.first) - sr(2.25), sy(c.second) - srY(2.25),
            sx(c.first) + sr(2.25), sy(c.second) + srY(2.25)), paint)
    }
}
