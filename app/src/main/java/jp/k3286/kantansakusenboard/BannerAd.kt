package jp.k3286.kantansakusenboard

import android.app.Activity
import android.content.pm.ApplicationInfo
import android.view.Gravity
import android.view.View
import android.webkit.JavascriptInterface
import android.widget.FrameLayout
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.MobileAds

/**
 * 画面下部に出す AdMob バナー広告（かんたん動画コーチと同じ方式）。
 *
 * 表示する画面の判定は JS 側が行い、window.AndroidAd.setBannerVisible(true/false)
 * で通知します（「作戦一覧」と「設定」のときだけ表示）。
 * デバッグビルドでは Google 公式のテスト広告ユニットを使い、自分の広告を
 * 誤って押す／無効なトラフィックになるのを防ぎます。
 * 広告の初期化や読み込みに失敗しても、アプリ本体はそのまま使えます。
 */
class BannerAd(
    private val activity: Activity,
    private val container: FrameLayout,
    unitId: String
) {
    private var adView: AdView? = null

    init {
        try {
            MobileAds.initialize(activity) { }
            val banner = AdView(activity)
            val debuggable =
                (activity.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
            banner.adUnitId = if (debuggable) TEST_BANNER_UNIT_ID else unitId
            val widthDp = (activity.resources.displayMetrics.widthPixels /
                activity.resources.displayMetrics.density).toInt()
            banner.setAdSize(
                AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, widthDp)
            )
            container.addView(
                banner,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER
                )
            )
            adView = banner
            banner.loadAd(AdRequest.Builder().build())
        } catch (e: Exception) {
            // 広告が出なくても本体は止めない
            adView = null
        }
    }

    /** バナー枠ごと表示・非表示を切り替える（JS の AdBridge から呼ばれる） */
    fun setVisible(visible: Boolean) {
        activity.runOnUiThread {
            container.visibility = if (visible) View.VISIBLE else View.GONE
            if (visible) adView?.resume() else adView?.pause()
        }
    }

    fun pause() = adView?.pause()

    fun resume() = adView?.resume()

    fun destroy() {
        adView?.destroy()
        adView = null
    }

    /** JS 側 window.AndroidAd として登録するブリッジ */
    fun bridge(): AdBridge = AdBridge(this)

    class AdBridge(private val bannerAd: BannerAd) {
        @JavascriptInterface
        fun setBannerVisible(visible: Boolean) {
            bannerAd.setVisible(visible)
        }
    }

    companion object {
        // Google 公式のテスト用バナー広告ユニット（デバッグビルドのみ）
        private const val TEST_BANNER_UNIT_ID = "ca-app-pub-3940256099942544/6300978111"
    }
}
