package com.peilika.bakeraichat

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import org.json.JSONObject

private const val WAIT = "chat_waiting"
private const val REPLY = "chat_replies"
private const val WORK_ID = 100
private const val REPLY_ID = 101
const val OPEN_REPLY = "com.peilika.bakeraichat.OPEN_REPLY"

fun Context.prepareChannels() {
    if (Build.VERSION.SDK_INT >= 26) {
        getSystemService(NotificationManager::class.java).createNotificationChannels(listOf(
            NotificationChannel(WAIT, "后台接收状态", NotificationManager.IMPORTANCE_LOW),
            NotificationChannel(REPLY, "角色回复", NotificationManager.IMPORTANCE_HIGH)
        ))
    }
}

fun Context.repliesAllowed(): Boolean {
    val manager = getSystemService(NotificationManager::class.java)
    return manager.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 ||
        manager.getNotificationChannel(REPLY)?.importance != NotificationManager.IMPORTANCE_NONE)
}

private fun Context.openChat(room: String? = null): PendingIntent {
    val intent = Intent(this, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        if (room != null) {
            action = OPEN_REPLY
            data = android.net.Uri.Builder().scheme("baker-reply").authority("chat").appendPath(room).build()
        }
    }
    return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
}

private fun Context.portrait(name: String): Bitmap? = runCatching {
    require(name.length in 1..64 && '/' !in name && '\\' !in name)
    val image = assets.open("$name.webp").use { requireNotNull(BitmapFactory.decodeStream(it)) }
    val side = minOf(image.width, image.height)
    val x = (image.width - side) / 2
    val y = (image.height - side) / 4
    val result = Bitmap.createBitmap(144, 144, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(result)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    canvas.drawCircle(72f, 72f, 72f, paint)
    paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
    canvas.drawBitmap(image, Rect(x, y, x + side, y + side), RectF(0f, 0f, 144f, 144f), paint)
    image.recycle()
    result
}.getOrNull()

fun Context.postReply(input: JSONObject) {
    val room = input.getString("room")
    val text = input.getString("text")
    val notification = NotificationCompat.Builder(this, REPLY)
        .setSmallIcon(R.drawable.ic_reply)
        .setContentTitle(input.getString("title"))
        .setContentText(text)
        .setLargeIcon(portrait(input.getString("avatar")))
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setDefaults(NotificationCompat.DEFAULT_ALL)
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setContentIntent(openChat(room))
        .setAutoCancel(true)
        .build()
    val manager = getSystemService(NotificationManager::class.java)
    val prefix = "$room:"
    val tag = prefix + input.getString("tag")
    val active = manager.activeNotifications
        .filter { it.id == REPLY_ID && it.tag != null && it.tag != tag }
        .sortedByDescending { it.postTime }
    var inRoom = 0
    var total = 0
    for (old in active) {
        val sameRoom = old.tag?.startsWith(prefix) == true
        if (total >= 11 || (sameRoom && inRoom >= 2)) {
            manager.cancel(old.tag, REPLY_ID)
        } else {
            total++
            if (sameRoom) inRoom++
        }
    }
    manager.notify(tag, REPLY_ID, notification)
}

class ReplyService : Service() {
    private var wake: PowerManager.WakeLock? = null
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    private val renew = object : Runnable {
        override fun run() {
            wake?.acquire(15 * 60 * 1000L)
            handler.postDelayed(this, 12 * 60 * 1000L)
        }
    }

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        prepareChannels()
        val count = intent?.getIntExtra("count", 1) ?: 1
        val notification = NotificationCompat.Builder(this, WAIT)
            .setSmallIcon(R.drawable.ic_reply)
            .setContentTitle("正在等待角色回复")
            .setContentText("正在接收 $count 个对话的消息")
            .setContentIntent(openChat())
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .build()
        startForeground(WORK_ID, notification)
        if (wake == null) {
            wake = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BakerAI:reply")
                .apply { setReferenceCounted(false) }
            renew.run()
        }
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    override fun onDestroy() {
        handler.removeCallbacks(renew)
        wake?.let { if (it.isHeld) it.release() }
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}
