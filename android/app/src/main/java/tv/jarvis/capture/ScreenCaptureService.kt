package tv.jarvis.capture

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import java.io.ByteArrayOutputStream
import kotlin.math.max

sealed class FrameCaptureResult {
    data class Captured(val jpegBytes: ByteArray, val width: Int, val height: Int) : FrameCaptureResult() {
        override fun equals(other: Any?): Boolean {
            if (this === other) return true
            if (other !is Captured) return false
            return jpegBytes.contentEquals(other.jpegBytes) && width == other.width && height == other.height
        }

        override fun hashCode(): Int {
            var result = jpegBytes.contentHashCode()
            result = 31 * result + width
            result = 31 * result + height
            return result
        }
    }

    data object ProtectedScreen : FrameCaptureResult()
}

class ScreenCaptureService : Service() {

    private var mediaProjection: MediaProjection? = null
    private var projectionCallback: MediaProjection.Callback? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startAsForeground()

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val data = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_DATA)
        }

        if (data != null && resultCode == Activity.RESULT_OK) {
            try {
                val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                mediaProjection = mgr.getMediaProjection(resultCode, data)
                if (mediaProjection == null) {
                    CaptureEventBus.emit(FrameCaptureResult.ProtectedScreen)
                    stopSelf()
                } else {
                    captureSingleFrame { result ->
                        CaptureEventBus.emit(result)
                        stopSelf()
                    }
                }
            } catch (_: Throwable) {
                CaptureEventBus.emit(FrameCaptureResult.ProtectedScreen)
                stopSelf()
            }
        } else {
            CaptureEventBus.emit(FrameCaptureResult.ProtectedScreen)
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun startAsForeground() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun captureSingleFrame(onResult: (FrameCaptureResult) -> Unit) {
        val metrics = resources.displayMetrics
        val captureW = 1024
        val captureH = (metrics.heightPixels * (captureW.toFloat() / max(1, metrics.widthPixels)))
            .toInt()
            .coerceAtLeast(576)

        val handler = Handler(Looper.getMainLooper())
        var handled = false

        val callback = object : MediaProjection.Callback() {
            override fun onStop() {
                if (!handled) {
                    handled = true
                    releaseProjection()
                    onResult(FrameCaptureResult.ProtectedScreen)
                }
            }
        }
        projectionCallback = callback
        mediaProjection?.registerCallback(callback, handler)

        imageReader = ImageReader.newInstance(captureW, captureH, PixelFormat.RGBA_8888, 2)
        imageReader?.setOnImageAvailableListener({ reader ->
            if (handled) return@setOnImageAvailableListener
            val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
            handled = true

            try {
                val plane = image.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * captureW

                val rawBitmap = Bitmap.createBitmap(
                    captureW + rowPadding / pixelStride,
                    captureH,
                    Bitmap.Config.ARGB_8888
                )
                rawBitmap.copyPixelsFromBuffer(buffer)
                val cropped = Bitmap.createBitmap(rawBitmap, 0, 0, captureW, captureH)

                if (isProtectedBlackFrame(cropped)) {
                    onResult(FrameCaptureResult.ProtectedScreen)
                } else {
                    val out = ByteArrayOutputStream()
                    cropped.compress(Bitmap.CompressFormat.JPEG, 78, out)
                    onResult(FrameCaptureResult.Captured(out.toByteArray(), captureW, captureH))
                }
                cropped.recycle()
                rawBitmap.recycle()
            } catch (_: Throwable) {
                onResult(FrameCaptureResult.ProtectedScreen)
            } finally {
                image.close()
                releaseProjection()
            }
        }, handler)

        virtualDisplay = mediaProjection?.createVirtualDisplay(
            "JarvisSingleFrame",
            captureW,
            captureH,
            metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader?.surface,
            null,
            handler
        )

        handler.postDelayed({
            if (!handled) {
                handled = true
                releaseProjection()
                onResult(FrameCaptureResult.ProtectedScreen)
            }
        }, 1800)
    }

    private fun isProtectedBlackFrame(bitmap: Bitmap): Boolean {
        val stepX = max(1, bitmap.width / 30)
        val stepY = max(1, bitmap.height / 30)
        var sum = 0.0
        var sumSq = 0.0
        var count = 0

        for (y in 0 until bitmap.height step stepY) {
            for (x in 0 until bitmap.width step stepX) {
                val p = bitmap.getPixel(x, y)
                val lum = 0.2126 * Color.red(p) + 0.7152 * Color.green(p) + 0.0722 * Color.blue(p)
                sum += lum
                sumSq += lum * lum
                count++
            }
        }
        if (count == 0) return true
        val mean = sum / count
        val variance = (sumSq / count) - (mean * mean)
        return mean < 4.5 && variance < 10.0
    }

    private fun releaseProjection() {
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
        projectionCallback?.let { cb ->
            runCatching { mediaProjection?.unregisterCallback(cb) }
        }
        projectionCallback = null
        mediaProjection?.stop()
        mediaProjection = null
    }

    override fun onDestroy() {
        releaseProjection()
        super.onDestroy()
    }

    private fun buildNotification(): Notification {
        val channelId = "jarvis_capture"
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(
                channelId,
                "Screen Frame Capture",
                NotificationManager.IMPORTANCE_LOW
            )
        )
        return NotificationCompat.Builder(this, channelId)
            .setContentTitle("Jarvis")
            .setContentText("Capturing current screen frame")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .build()
    }

    companion object {
        const val NOTIFICATION_ID = 1042
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_DATA = "projection_data"
    }
}
