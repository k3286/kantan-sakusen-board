package jp.k3286.kantansakusenboard

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.provider.OpenableColumns
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException

/**
 * 共有用の一時ファイル（cacheDir/share/）だけを公開する最小のプロバイダ。
 * androidx の FileProvider に依存せず自前で実装している
 * （広告依存で androidx は入っているが、共有経路はこのまま維持する）。
 * URI 形式: content://<package>.fileprovider/share/<ファイル名>
 */
class ShareFileProvider : ContentProvider() {

    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String = "video/mp4"

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val ctx = context ?: throw FileNotFoundException("context がありません")
        val segments = uri.pathSegments
        if (segments.size != 2 || segments[0] != "share") {
            throw FileNotFoundException("不正な URI: $uri")
        }
        val name = segments[1]
        if (name.contains("/") || name.contains("..")) {
            throw FileNotFoundException("不正なファイル名: $name")
        }
        val file = File(File(ctx.cacheDir, "share"), name)
        if (!file.exists()) throw FileNotFoundException("ファイルがありません: $name")
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(
        uri: Uri, projection: Array<out String>?, selection: String?,
        selectionArgs: Array<out String>?, sortOrder: String?
    ): Cursor {
        // 共有先（LINE等）がファイル名・サイズを問い合わせることがある。
        // null を返すと無言で失敗する共有先があるため、実値を返す。
        val name = uri.pathSegments.getOrNull(1) ?: ""
        val ctx = context
        val file = if (ctx != null) File(File(ctx.cacheDir, "share"), name) else null
        val cursor = MatrixCursor(
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        )
        cursor.addRow(arrayOf(name, file?.length() ?: 0L))
        return cursor
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun update(
        uri: Uri, values: ContentValues?, selection: String?,
        selectionArgs: Array<out String>?
    ): Int = 0
}
