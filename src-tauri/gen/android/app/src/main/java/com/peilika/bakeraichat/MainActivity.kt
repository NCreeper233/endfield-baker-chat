package com.peilika.bakeraichat

import android.os.Bundle
import android.os.Build
import android.Manifest
import android.provider.Settings
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.util.Base64
import android.view.RoundedCorner
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject
import java.io.File

class MainActivity : TauriActivity() {
    override val handleBackNavigation = false
    private var appWebView: WebView? = null
    private var backPending = false
    private var pending: File? = null
    private var reply: JavaScriptReplyProxy? = null
    private val replyPrefs by lazy { getSharedPreferences("chat_notifications", MODE_PRIVATE) }
    private val replyInterval get() = replyPrefs.getLong("interval", 3000L).coerceIn(1500L, 10000L)
    private val notifications = Executors.newSingleThreadExecutor()
    private var replyChannel: JavaScriptReplyProxy? = null
    private var resumed = false
    private var waiting = 0
    private var serviceStarted = false
    private var currentRoom = ""
    private var receiving = 0
    private val bubbles = android.os.Handler(android.os.Looper.getMainLooper())
    private val queues = mutableMapOf<String, ArrayDeque<JSONObject>>()
    private var nextAlert = 0L
    @Volatile private var notificationSession = 0
    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        updateReplies()
    }

    private fun updateReplies() {
        val channel = replyChannel ?: return
        val status = JSONObject().put("enabled", replyPrefs.getBoolean("enabled", true))
            .put("interval", replyInterval)
            .put("allowed", repliesAllowed())
        if (intent.action == OPEN_REPLY && intent.data?.scheme == "baker-reply") {
            status.put("room", intent.data?.lastPathSegment)
            intent.action = null
            intent.data = null
        }
        channel.postMessage(status.toString())
    }

    private fun clearBubbles() {
        notificationSession++
        bubbles.removeCallbacksAndMessages(null)
        nextAlert = 0L
        queues.clear()
        setWaiting(receiving)
    }

    private fun enqueueBubble(input: JSONObject) {
        val room = input.getString("room")
        val queue = queues.getOrPut(room) { ArrayDeque() }
        queue.addLast(input)
        if (queue.size > 1) return
        val session = notificationSession
        fun dispatch(scheduled: Boolean = false) {
            if (queues[room] !== queue) return
            if (!scheduled) {
                val now = android.os.SystemClock.uptimeMillis()
                val slot = maxOf(now, nextAlert)
                nextAlert = slot + 1100L
                if (slot > now) {
                    bubbles.postAtTime({ dispatch(true) }, slot)
                    return
                }
            }
            val item = queue.first()
            notifications.execute {
                if (session == notificationSession && replyPrefs.getBoolean("enabled", true) && repliesAllowed())
                    runCatching { postReply(item) }
                        .onFailure { android.util.Log.w("BakerAI", "Reply notification failed", it) }
            }
            bubbles.postDelayed({
                if (queues[room] === queue) {
                    queue.removeFirst()
                    if (queue.isEmpty() || (resumed && room == currentRoom)) {
                        queues.remove(room)
                        setWaiting(receiving)
                    } else dispatch()
                }
            }, replyInterval)
        }
        dispatch()
    }

    private fun setWaiting(requests: Int) {
        receiving = requests
        val count = maxOf(requests, queues.size)
        if (count == waiting && (count == 0 || serviceStarted)) return
        waiting = count
        val service = Intent(this, ReplyService::class.java).putExtra("count", count)
        if (count > 0) {
            if (!resumed) appWebView?.onResume()
            if (!serviceStarted || resumed) {
                runCatching { ContextCompat.startForegroundService(this, service) }
                    .onSuccess { serviceStarted = true }
                    .onFailure { android.util.Log.w("BakerAI", "Reply service start failed", it) }
            }
        } else {
            stopService(service)
            serviceStarted = false
            if (!resumed) appWebView?.onPause()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        updateReplies()
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        queues.remove(currentRoom)
        setWaiting(receiving)
        updateReplies()
    }

    override fun onPause() {
        resumed = false
        super.onPause()
        if (waiting > 0) appWebView?.onResume()
    }

    override fun onDestroy() {
        replyChannel = null
        receiving = 0
        clearBubbles()
        notifications.shutdownNow()
        super.onDestroy()
    }

    private fun openQqGroup(code: String, fallbackUrl: String): String {
        if (!code.matches(Regex("^\\d{5,12}$"))) return "failed"
        val deepLink = "mqqapi://card/show_pslcard?src_type=internal&version=1&card_type=group&uin=$code&source=qrcode"
        val qqIntent = Intent(Intent.ACTION_VIEW, Uri.parse(deepLink)).apply {
            setPackage("com.tencent.mobileqq")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (runCatching { startActivity(qqIntent) }.isSuccess) return "qq"
        // Keep the official invite link usable when QQ is not installed.
        if (!fallbackUrl.startsWith("https://") && !fallbackUrl.startsWith("http://")) return "failed"
        val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return if (runCatching { startActivity(browserIntent) }.isSuccess) "browser" else "failed"
    }
    private fun createExport(name: String) {
        val mime = when (name.substringAfterLast('.').lowercase()) {
            "json" -> "application/json"
            "zip" -> "application/zip"
            "png" -> "image/png"
            else -> error("Unsupported export format")
        }
        save.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, name)
        })
    }

    private val save = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { selection ->
        val file = pending ?: return@registerForActivityResult
        val uri = if (selection.resultCode == RESULT_OK) selection.data?.data else null
        Thread {
            val result = runCatching {
                if (uri == null) "cancelled" else {
                    requireNotNull(contentResolver.openOutputStream(uri)).use { out ->
                        file.inputStream().use { input -> input.copyTo(out) }
                    }
                    "saved"
                }
            }.getOrDefault("failed")
            file.delete()
            runOnUiThread {
                reply?.postMessage(result)
                pending = null
                reply = null
            }
        }.start()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)
        prepareChannels()
        if (Build.VERSION.SDK_INT >= 33 && !replyPrefs.getBoolean("asked", false) && !repliesAllowed()) {
            replyPrefs.edit().putBoolean("asked", true).apply()
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (backPending) return
                val container = findViewById<View>(android.R.id.content)
                if (ViewCompat.getRootWindowInsets(container)?.isVisible(WindowInsetsCompat.Type.ime()) == true) {
                    WindowCompat.getInsetsController(window, container).hide(WindowInsetsCompat.Type.ime())
                    return
                }
                val webView = appWebView ?: return
                backPending = true
                webView.evaluateJavascript(
                    "!document.querySelector('main') || !window.dispatchEvent(new Event('baker:android-back', {cancelable:true}))"
                ) { handled ->
                    backPending = false
                    if (handled == "false" && !isFinishing && !isDestroyed) {
                        moveTaskToBack(true)
                    }
                }
            }
        })
    }

    private fun bottomRadii(view: WebView): Pair<Int, Int> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            val keyboard = ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime())
            val radius = if (keyboard == true) 0 else (16 * resources.displayMetrics.density).toInt()
            return radius to radius
        }
        val insets = window.decorView.rootWindowInsets ?: return 0 to 0
        val offset = IntArray(2)
        view.getLocationInWindow(offset)
        val bottom = offset[1] + view.height
        fun radius(position: Int): Int {
            val corner = insets.getRoundedCorner(position) ?: return 0
            val center = corner.center
            // Only the part of the hardware arc inside the fitted WebView
            // reaches the chat frame. A raised keyboard removes it entirely.
            val horizontal = if (position == RoundedCorner.POSITION_BOTTOM_LEFT)
                center.x - offset[0] else offset[0] + view.width - center.x
            return minOf(corner.radius, horizontal, bottom - center.y).coerceAtLeast(0)
        }
        return radius(RoundedCorner.POSITION_BOTTOM_LEFT) to radius(RoundedCorner.POSITION_BOTTOM_RIGHT)
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        appWebView = webView
        val container = findViewById<View>(android.R.id.content)
        container.setBackgroundColor(Color.rgb(20, 22, 22))
        val ime = WindowInsetsCompat.Type.ime()
        val bars = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
        val handled = bars or ime
        var targetInsets: WindowInsetsCompat? = null
        var imeAnimation: WindowInsetsAnimationCompat? = null
        var composer: JavaScriptReplyProxy? = null
        var lastLift = 0
        var cornerChannel: JavaScriptReplyProxy? = null
        var lastRadii: Pair<Int, Int>? = null
        fun publishCorners() {
            val channel = cornerChannel ?: return
            if (!webView.isLaidOut) return
            val radii = bottomRadii(webView)
            if (radii == lastRadii) return
            lastRadii = radii
            channel.postMessage("${radii.first},${radii.second}")
        }
        webView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> publishCorners() }
        fun fit(insets: WindowInsetsCompat, animation: WindowInsetsAnimationCompat? = null) {
            // During chat input keep Chromium's surface and layout viewport
            // stable. Only the part above the navigation bar moves the composer.
            val safe = insets.getInsets(if (composer == null) handled else bars)
            container.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            val lift = (insets.getInsets(ime).bottom - safe.bottom).coerceAtLeast(0)
            if (lift != lastLift) {
                lastLift = lift
                // Sample the device's easing once, without a JS round trip per frame.
                val curve = animation?.interpolator?.let { easing ->
                    (1..15).joinToString("") { ",${easing.getInterpolation(it / 16f)}" }
                }.orEmpty()
                composer?.postMessage("$lift,${animation?.durationMillis ?: 0}$curve")
            }
        }
        ViewCompat.setOnApplyWindowInsetsListener(container) { _, insets ->
            targetInsets = insets
            fit(insets, imeAnimation)
            // Rotation can change the two radii without changing the view size.
            webView.post { publishCorners() }
            // Keep the WebView's viewport inside the visible area. Forward
            // zero for insets already handled here so CSS cannot add them again.
            WindowInsetsCompat.Builder(insets)
                .setInsets(handled, Insets.NONE)
                .build()
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ViewCompat.setWindowInsetsAnimationCallback(container, object :
                WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_STOP) {
                override fun onPrepare(animation: WindowInsetsAnimationCompat) {
                    if (animation.typeMask and ime != 0) imeAnimation = animation
                }

                override fun onProgress(
                    insets: WindowInsetsCompat,
                    runningAnimations: MutableList<WindowInsetsAnimationCompat>
                ): WindowInsetsCompat {
                    // onApplyWindowInsets already supplied the destination.
                    // Resizing the WebView here leaves exposed frames behind the IME.
                    return insets
                }

                override fun onEnd(animation: WindowInsetsAnimationCompat) {
                    if (imeAnimation === animation) {
                        imeAnimation = null
                        ViewCompat.getRootWindowInsets(container)?.let {
                            targetInsets = it
                            fit(it)
                        }
                    }
                }
            })
        }
        ViewCompat.requestApplyInsets(container)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        val appOrigins = setOf("https://tauri.localhost", "http://tauri.localhost")
        WebViewCompat.addWebMessageListener(webView, "BakerReplies", appOrigins) { _, message, _, mainFrame, channel ->
            if (!mainFrame) return@addWebMessageListener
            runCatching {
                val input = JSONObject(message.data ?: return@addWebMessageListener)
                when (input.getString("action")) {
                    "ready" -> {
                        replyChannel = channel
                        receiving = 0
                        clearBubbles()
                        updateReplies()
                    }
                    "view" -> {
                        currentRoom = input.optString("room")
                        if (resumed && queues.remove(currentRoom) != null) setWaiting(receiving)
                    }
                    "waiting" -> setWaiting(input.getInt("count"))
                    "reset" -> {
                        receiving = 0
                        clearBubbles()
                        notifications.execute {
                            getSystemService(android.app.NotificationManager::class.java).cancelAll()
                        }
                    }
                    "interval" -> replyPrefs.edit()
                        .putLong("interval", input.getLong("interval").coerceIn(1500L, 10000L))
                        .apply()
                    "configure" -> {
                        val enabled = input.getBoolean("enabled")
                        replyPrefs.edit().putBoolean("enabled", enabled).apply()
                        if (!enabled) clearBubbles()
                        updateReplies()
                        if (enabled && !repliesAllowed()) {
                            val settings = if (Build.VERSION.SDK_INT >= 26) {
                                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                            } else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                            startActivity(settings)
                        }
                    }
                    "reply" -> if ((!resumed || !input.optBoolean("visible")) &&
                        replyPrefs.getBoolean("enabled", true) && repliesAllowed()) enqueueBubble(input)
                    else -> Unit
                }
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WebViewCompat.addWebMessageListener(webView, "BakerIme", appOrigins) { _, message, _, mainFrame, channel ->
                if (!mainFrame) return@addWebMessageListener
                when (message.data) {
                    "composer" -> composer = channel
                    "system" -> composer = null
                    else -> return@addWebMessageListener
                }
                lastLift = -1
                targetInsets?.let { fit(it) }
            }
        }
        WebViewCompat.addWebMessageListener(webView, "BakerCorners", appOrigins) { _, message, _, mainFrame, channel ->
            if (!mainFrame || message.data != "subscribe") return@addWebMessageListener
            cornerChannel = channel
            lastRadii = null
            publishCorners()
        }
        WebViewCompat.addWebMessageListener(webView, "BakerFiles", appOrigins) { _, message, _, mainFrame, channel ->
            if (!mainFrame) return@addWebMessageListener
            runCatching {
                val input = JSONObject(message.data ?: error("empty"))
                when (input.getString("action")) {
                    "begin" -> {
                        check(pending == null)
                        pending = File.createTempFile("archive", ".part", cacheDir)
                        reply = channel
                        channel.postMessage("ready")
                    }
                    "write" -> {
                        val bytes = Base64.decode(input.getString("chunk"), Base64.DEFAULT)
                        requireNotNull(pending).appendBytes(bytes)
                        channel.postMessage("ready")
                    }
                    "finish" -> createExport(input.getString("name"))
                    "abort" -> {
                        pending?.delete()
                        pending = null
                        reply = null
                    }
                    else -> error("invalid")
                }
            }.onFailure {
                pending?.delete()
                pending = null
                reply = null
                channel.postMessage("failed")
            }
        }
        WebViewCompat.addWebMessageListener(webView, "BakerQQ", appOrigins) { _, message, _, mainFrame, channel ->
            if (!mainFrame) return@addWebMessageListener
            channel.postMessage(runCatching {
                val input = JSONObject(message.data ?: error("empty"))
                check(input.getString("action") == "openGroup")
                openQqGroup(input.getString("code"), input.getString("url"))
            }.getOrDefault("failed"))
        }
    }
}
